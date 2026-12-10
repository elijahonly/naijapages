/**
 * Distributed D1-backed per-source rate limiter and concurrency guard.
 *
 * Unlike in-memory Worker isolate counters, D1 state persists across isolates
 * and cron/queue invocations so external APIs (OSM Overpass, registry feeds,
 * business websites) are never flooded beyond their approved `rate_limit_per_minute`.
 *
 * Gracefully falls back if called against a pre-0006 schema lacking
 * `discovery_source_rate_limits`.
 */

export interface SourceRateLimitAcquisition {
  allowed: boolean;
  sourceId: string;
  limitPerMinute: number;
  requestsInWindow: number;
  remainingInWindow: number;
  activeInFlight: number;
  retryAfterSeconds: number;
  windowResetAt: number;
  reason?: 'rate_limit_exceeded' | 'concurrency_limit_exceeded';
}

export interface SourceRateLimitSnapshot {
  sourceId: string;
  limitPerMinute: number;
  requestsInWindow: number;
  remainingInWindow: number;
  activeInFlight: number;
  windowStartMs: number;
  windowResetAt: number;
  lastRequestAt: number | null;
}

const WINDOW_MS = 60_000;

function isMissingRateLimitTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /no such table|no such column/i.test(msg);
}

interface RateLimitRow {
  source_id: string;
  window_start_ms: number;
  request_count: number;
  active_in_flight: number;
  last_request_at: number | null;
  updated_at: number;
}

/**
 * Attempts to acquire a per-source rate-limit + concurrency slot atomically in D1.
 * Returns `{ allowed: true }` when a request may proceed, or `{ allowed: false, retryAfterSeconds }`
 * when the caller should defer/retry cleanly without hitting the external API.
 */
export async function acquireSourceRateLimitSlot(
  db: D1Database,
  params: {
    sourceId: string;
    rateLimitPerMinute: number;
    maxConcurrent?: number;
    now?: number;
  },
): Promise<SourceRateLimitAcquisition> {
  const now = params.now ?? Date.now();
  const limitPerMinute = Math.max(1, Math.min(10_000, Math.trunc(params.rateLimitPerMinute || 30)));
  const maxConcurrent = Math.max(1, Math.min(20, Math.trunc(params.maxConcurrent ?? 2)));
  const windowStart = now - (now % WINDOW_MS);
  const windowResetAt = windowStart + WINDOW_MS;

  try {
    // Ensure a row exists for this source.
    await db
      .prepare(
        `INSERT OR IGNORE INTO discovery_source_rate_limits (
          source_id, window_start_ms, request_count, active_in_flight, last_request_at, updated_at
        ) VALUES (?, ?, 0, 0, NULL, ?)`,
      )
      .bind(params.sourceId, windowStart, now)
      .run();

    // Reset expired 60-second windows and decay stale in-flight locks (> 2 minutes old).
    await db
      .prepare(
        `UPDATE discovery_source_rate_limits
         SET window_start_ms = CASE WHEN window_start_ms < ? THEN ? ELSE window_start_ms END,
             request_count = CASE WHEN window_start_ms < ? THEN 0 ELSE request_count END,
             active_in_flight = CASE WHEN updated_at < ? THEN 0 ELSE active_in_flight END,
             updated_at = ?
         WHERE source_id = ?`,
      )
      .bind(windowStart, windowStart, windowStart, now - 120_000, now, params.sourceId)
      .run();

    // Atomic conditional increment: succeeds only if BOTH request_count < limit AND active_in_flight < maxConcurrent.
    const updateRes = await db
      .prepare(
        `UPDATE discovery_source_rate_limits
         SET request_count = request_count + 1,
             active_in_flight = active_in_flight + 1,
             last_request_at = ?,
             updated_at = ?
         WHERE source_id = ?
           AND request_count < ?
           AND active_in_flight < ?`,
      )
      .bind(now, now, params.sourceId, limitPerMinute, maxConcurrent)
      .run();

    const row = await db
      .prepare(
        `SELECT source_id, window_start_ms, request_count, active_in_flight, last_request_at, updated_at
         FROM discovery_source_rate_limits
         WHERE source_id = ?`,
      )
      .bind(params.sourceId)
      .first<RateLimitRow>();

    const reqCount = Number(row?.request_count ?? 0);
    const inFlight = Number(row?.active_in_flight ?? 0);
    const effectiveWindowStart = Number(row?.window_start_ms ?? windowStart);
    const effectiveResetAt = effectiveWindowStart + WINDOW_MS;
    const changed = Number(updateRes.meta?.changes ?? 0) > 0;

    if (changed) {
      return {
        allowed: true,
        sourceId: params.sourceId,
        limitPerMinute,
        requestsInWindow: reqCount,
        remainingInWindow: Math.max(0, limitPerMinute - reqCount),
        activeInFlight: inFlight,
        retryAfterSeconds: 0,
        windowResetAt: effectiveResetAt,
      };
    }

    const rateExceeded = reqCount >= limitPerMinute;
    const retryAfterSeconds = rateExceeded
      ? Math.max(5, Math.ceil((effectiveResetAt - now) / 1000))
      : 15;

    return {
      allowed: false,
      sourceId: params.sourceId,
      limitPerMinute,
      requestsInWindow: reqCount,
      remainingInWindow: Math.max(0, limitPerMinute - reqCount),
      activeInFlight: inFlight,
      retryAfterSeconds,
      windowResetAt: effectiveResetAt,
      reason: rateExceeded ? 'rate_limit_exceeded' : 'concurrency_limit_exceeded',
    };
  } catch (err) {
    if (isMissingRateLimitTableError(err)) {
      return {
        allowed: true,
        sourceId: params.sourceId,
        limitPerMinute,
        requestsInWindow: 0,
        remainingInWindow: limitPerMinute,
        activeInFlight: 0,
        retryAfterSeconds: 0,
        windowResetAt,
      };
    }
    throw err;
  }
}

/**
 * Releases the in-flight concurrency counter once an external request completes.
 */
export async function releaseSourceRateLimitSlot(
  db: D1Database,
  sourceId: string,
  now: number = Date.now(),
): Promise<void> {
  try {
    await db
      .prepare(
        `UPDATE discovery_source_rate_limits
         SET active_in_flight = CASE WHEN active_in_flight > 0 THEN active_in_flight - 1 ELSE 0 END,
             updated_at = ?
         WHERE source_id = ?`,
      )
      .bind(now, sourceId)
      .run();
  } catch (err) {
    if (isMissingRateLimitTableError(err)) return;
    throw err;
  }
}

/**
 * Reads current rate-limit window snapshots for admin observability.
 */
export async function getSourceRateLimitSnapshots(
  db: D1Database,
  sources: Array<{ id: string; rateLimitPerMinute: number }>,
  now: number = Date.now(),
): Promise<Map<string, SourceRateLimitSnapshot>> {
  const result = new Map<string, SourceRateLimitSnapshot>();
  const currentWindowStart = now - (now % WINDOW_MS);

  let rows: RateLimitRow[] = [];
  try {
    const res = await db
      .prepare(
        `SELECT source_id, window_start_ms, request_count, active_in_flight, last_request_at, updated_at
         FROM discovery_source_rate_limits`,
      )
      .all<RateLimitRow>();
    rows = res.results ?? [];
  } catch (err) {
    if (!isMissingRateLimitTableError(err)) throw err;
  }

  const byId = new Map(rows.map((r) => [r.source_id, r]));
  for (const s of sources) {
    const limit = Math.max(1, s.rateLimitPerMinute || 30);
    const row = byId.get(s.id);
    const sameWindow = row && row.window_start_ms >= currentWindowStart;
    const reqs = sameWindow ? Number(row.request_count) : 0;
    const inFlight = row && row.updated_at >= now - 120_000 ? Number(row.active_in_flight) : 0;
    result.set(s.id, {
      sourceId: s.id,
      limitPerMinute: limit,
      requestsInWindow: reqs,
      remainingInWindow: Math.max(0, limit - reqs),
      activeInFlight: inFlight,
      windowStartMs: currentWindowStart,
      windowResetAt: currentWindowStart + WINDOW_MS,
      lastRequestAt: row?.last_request_at ?? null,
    });
  }

  return result;
}
