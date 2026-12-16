/**
 * Progressive Continuous Monitoring Engine for NaijaPages businesses.
 *
 * Strict anti-false-closure guarantees:
 * - A single website outage, timeout, or missing directory entry NEVER marks a business closed.
 * - Uses a progressive state machine:
 *     healthy -> watch (1st signal) -> potentially_outdated -> under_investigation
 *     -> confirmed_closed + archived (only when corroborated closure signals >= threshold or admin confirms).
 * - Relocation signals update/flag location cleanly instead of treating the business as closed.
 * - Archived records are hidden from public search while permanently preserving audit & evidence history.
 */
import {
  extractStructuredFieldsFromText,
  normalizeNigerianPhone,
  safeExternalFetch,
  sanitizeUntrustedSourceText,
  validateSafeExternalFetchUrl,
} from './normalization';
import type { ReviewAssist } from './gemini';
import { recordBusinessChangeHistory } from './botSettingsService';

export type MonitoringHealthStatus =
  | 'healthy'
  | 'watch'
  | 'potentially_outdated'
  | 'under_investigation'
  | 'relocated'
  | 'confirmed_closed'
  | 'archived';

export interface MonitoringSignalInput {
  kind:
    | 'check_passed'
    | 'insufficient_evidence'
    | 'website_unreachable'
    | 'website_closure_notice'
    | 'website_relocation_notice'
    | 'source_removed'
    | 'phone_changed'
    | 'address_changed'
    | 'name_changed'
    | 'corroborated_closure';
  detail: string;
  observedValue?: string | null;
  sourceUrl?: string | null;
  now?: number;
}

export interface MonitoringStateSnapshot {
  healthStatus: MonitoringHealthStatus;
  checkIntervalDays: number;
  verificationAttempts: number;
  failedChecks: number;
  consecutiveFailures: number;
  closureSignalCount: number;
  closureSignals: Array<{ kind: string; detail: string; observedAt: number }>;
}

export interface MonitoringTransitionResult {
  nextHealthStatus: MonitoringHealthStatus;
  nextLifecycleStatus:
    | 'published'
    | 'potentially_outdated'
    | 'under_investigation'
    | 'confirmed_closed'
    | 'archived';
  nextCheckDelayDays: number;
  shouldCreateReviewTask: boolean;
  reviewReason: 'suspected_closure' | 'suspected_relocation' | 'conflicting_data' | 'manual_escalation' | null;
  suggestedAction: 'archive_closed' | 'update_location' | 'request_verification' | null;
  closureConfirmed: boolean;
  explanation: string;
}

/**
 * Pure progressive monitoring transition function (unit-tested independently of D1/HTTP).
 */
export function evaluateMonitoringTransition(
  current: MonitoringStateSnapshot,
  signal: MonitoringSignalInput,
  options: { closureConfirmThreshold?: number } = {},
): MonitoringTransitionResult {
  const threshold = Math.max(2, options.closureConfirmThreshold ?? 3);

  // 1. Healthy check resets transient failure streaks — NEVER auto-revives archived/confirmed_closed records!
  if (signal.kind === 'check_passed') {
    if (current.healthStatus === 'archived' || current.healthStatus === 'confirmed_closed') {
      return {
        nextHealthStatus: current.healthStatus,
        nextLifecycleStatus: current.healthStatus === 'archived' ? 'archived' : 'confirmed_closed',
        nextCheckDelayDays: 90,
        shouldCreateReviewTask: false,
        reviewReason: null,
        suggestedAction: null,
        closureConfirmed: false,
        explanation:
          'Archived/confirmed-closed listing cannot be silently restored by automated checks; explicit admin restoration is required.',
      };
    }
    return {
      nextHealthStatus: 'healthy',
      nextLifecycleStatus: 'published',
      nextCheckDelayDays: current.checkIntervalDays,
      shouldCreateReviewTask: false,
      reviewReason: null,
      suggestedAction: null,
      closureConfirmed: false,
      explanation: signal.detail,
    };
  }

  if (signal.kind === 'insufficient_evidence') {
    return {
      nextHealthStatus: current.healthStatus === 'healthy' ? 'watch' : current.healthStatus,
      nextLifecycleStatus: 'potentially_outdated',
      nextCheckDelayDays: current.checkIntervalDays,
      shouldCreateReviewTask: true,
      reviewReason: 'manual_escalation',
      suggestedAction: 'request_verification',
      closureConfirmed: false,
      explanation: signal.detail,
    };
  }

  // 2. Relocation signal — NEVER treat relocation as permanent closure!
  if (signal.kind === 'website_relocation_notice' || signal.kind === 'address_changed') {
    return {
      nextHealthStatus: 'relocated',
      nextLifecycleStatus: 'potentially_outdated',
      nextCheckDelayDays: 7,
      shouldCreateReviewTask: true,
      reviewReason: 'suspected_relocation',
      suggestedAction: 'update_location',
      closureConfirmed: false,
      explanation: 'Relocation signal detected; flagged for location update rather than closure.',
    };
  }

  // 3. Phone or Name change conflict — flag for review without archiving
  if (signal.kind === 'phone_changed' || signal.kind === 'name_changed') {
    return {
      nextHealthStatus: 'potentially_outdated',
      nextLifecycleStatus: 'potentially_outdated',
      nextCheckDelayDays: 7,
      shouldCreateReviewTask: true,
      reviewReason: 'conflicting_data',
      suggestedAction: 'request_verification',
      closureConfirmed: false,
      explanation: `${signal.kind} detected; escalated for review while keeping listing intact.`,
    };
  }

  // 4. Temporary website outage / single unreachable check — outages ALONE never confirm closure!
  if (signal.kind === 'website_unreachable' || signal.kind === 'source_removed') {
    const nextConsecutive = current.consecutiveFailures + 1;
    // First failure ONLY puts listing on watch and schedules a recheck (never closes!)
    if (nextConsecutive === 1) {
      return {
        nextHealthStatus: 'watch',
        nextLifecycleStatus: 'published',
        nextCheckDelayDays: 3,
        shouldCreateReviewTask: false,
        reviewReason: null,
        suggestedAction: null,
        closureConfirmed: false,
        explanation:
          'Single unreachable check recorded as watch signal; scheduled recheck in 3 days (never closed on one failure).',
      };
    }

    if (nextConsecutive < threshold) {
      return {
        nextHealthStatus: 'potentially_outdated',
        nextLifecycleStatus: 'potentially_outdated',
        nextCheckDelayDays: 5,
        shouldCreateReviewTask: true,
        reviewReason: 'suspected_closure',
        suggestedAction: 'request_verification',
        closureConfirmed: false,
        explanation: `Repeated unreachable signal (${nextConsecutive}/${threshold}); marked potentially outdated and escalated for review.`,
      };
    }

    // Multiple unreachable checks or source removals ALWAYS stop at under_investigation
    // and NEVER fall through to automatic closure confirmation without explicit corroborated closure signals.
    return {
      nextHealthStatus: 'under_investigation',
      nextLifecycleStatus: 'under_investigation',
      nextCheckDelayDays: 7,
      shouldCreateReviewTask: true,
      reviewReason: 'suspected_closure',
      suggestedAction: 'request_verification',
      closureConfirmed: false,
      explanation:
        'Multiple unreachable checks without corroborated closure notice; placed under investigation for human verification.',
    };
  }

  // 5. Explicit closure notice or corroborated closure signal
  const nextClosureSignals = current.closureSignalCount + 1;
  // A website is a single source even if the wording changes over time.
  if (signal.kind === 'corroborated_closure' && nextClosureSignals >= threshold) {
    return {
      nextHealthStatus: 'archived',
      nextLifecycleStatus: 'archived',
      nextCheckDelayDays: 90,
      shouldCreateReviewTask: false,
      reviewReason: null,
      suggestedAction: null,
      closureConfirmed: true,
      explanation: `Confirmed permanently closed after ${nextClosureSignals} corroborated closure signals (threshold ${threshold}); archived from public search with history preserved.`,
    };
  }

  return {
    nextHealthStatus: 'under_investigation',
    nextLifecycleStatus: 'under_investigation',
    nextCheckDelayDays: 5,
    shouldCreateReviewTask: true,
    reviewReason: 'suspected_closure',
    suggestedAction: 'archive_closed',
    closureConfirmed: false,
    explanation: `Closure signal ${nextClosureSignals}/${threshold} recorded; awaiting corroborating check or admin confirmation before archiving.`,
  };
}

// Social profiles, link hubs, shorteners and mapping services are not
// business-operated websites. Apply this check to redirects as well.
const thirdPartyHosts = [
  'google.com', 'google.com.ng', 'maps.app.goo.gl', 'goo.gl', 'g.page', 'google.ng',
  'instagram.com', 'facebook.com', 'fb.com', 'fb.me', 'x.com', 'twitter.com',
  'linkedin.com', 't.me', 'telegram.me', 'linktr.ee', 'wa.me', 'whatsapp.com',
  'tiktok.com', 'youtube.com', 'youtu.be', 'behance.net', 'bit.ly', 'forms.gle',
];

export interface WebsiteMonitoringProbeResult {
  publicText?: string;
  reachable: boolean;
  statusCode: number | null;
  closureNoticeDetected: boolean;
  relocationNoticeDetected: boolean;
  extractedPhones: string[];
  detectedSignals: string[];
  errorMessage: string | null;
}

/**
 * Safely probes a business's public website with SSRF guardrails and timeout to inspect
 * liveness, closure notices, relocation notices, and contact updates.
 */
export async function probeBusinessWebsite(
  websiteUrl: string,
  options: { fetchImpl?: typeof fetch; userAgent?: string } = {},
): Promise<WebsiteMonitoringProbeResult> {
  const safeUrl = validateSafeExternalFetchUrl(websiteUrl);
  let excluded = false;

  try {
    const res = await safeExternalFetch(safeUrl, {
      fetchImpl: async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
        const host = url.hostname.toLowerCase().replace(/\.$/, '');
        excluded = thirdPartyHosts.some(domain => host === domain || host.endsWith('.' + domain)) ||
          /(^|\.)google\.[a-z.]+$/.test(host) || Boolean(url.port);
        if (excluded) throw new Error('This URL requires manual verification.');
        return (options.fetchImpl ?? fetch)(input, init);
      },
      headers: {
        'User-Agent': options.userAgent ?? 'NaijaPagesMonitor/1.0 (+https://naijapages.com.ng)',
        Accept: 'text/html, text/plain',
      },
      timeoutMs: 10_000,
      maxBytes: 256 * 1024,
      maxRedirects: 3,
    });

    if (res.status >= 400) {
      return {
        reachable: false,
        statusCode: res.status,
        closureNoticeDetected: res.status === 410,
        relocationNoticeDetected: false,
        extractedPhones: [],
        detectedSignals: res.status === 410 ? ['http_410_gone'] : [`http_${res.status}`],
        errorMessage: `Website returned HTTP ${res.status}.`,
      };
    }

    const extracted = extractStructuredFieldsFromText(res.bodyText);
    return {
      publicText: sanitizeUntrustedSourceText(res.bodyText, 8000),
      reachable: true,
      statusCode: res.status,
      closureNoticeDetected: extracted.closureNoticeDetected,
      relocationNoticeDetected: extracted.relocationNoticeDetected,
      extractedPhones: extracted.phones,
      detectedSignals: extracted.detectedSignals,
      errorMessage: null,
    };
  } catch (err) {
    return {
      reachable: false,
      statusCode: null,
      closureNoticeDetected: false,
      relocationNoticeDetected: false,
      extractedPhones: [],
      detectedSignals: [excluded ? 'excluded_website' : 'network_unreachable'],
      errorMessage: err instanceof Error ? err.message : 'Website probe failed.',
    };
  }
}

export async function ensureMonitoringRecord(
  db: D1Database,
  params: {
    discoveredBusinessId?: string | null;
    businessId?: string | null;
    monitoringTier?: 'high_priority' | 'standard' | 'low_priority';
    checkIntervalDays?: number;
    now?: number;
  },
): Promise<string> {
  const now = params.now ?? Date.now();
  const intervalDays = Math.max(1, params.checkIntervalDays ?? 30);
  const existing = params.discoveredBusinessId
    ? await db
        .prepare('SELECT id FROM business_monitoring WHERE discovered_business_id = ?')
        .bind(params.discoveredBusinessId)
        .first<{ id: string }>()
    : await db
        .prepare('SELECT id FROM business_monitoring WHERE business_id = ?')
        .bind(params.businessId!)
        .first<{ id: string }>();

  if (existing) return existing.id;

  const id = `mon_${crypto.randomUUID()}`;
  await db
    .prepare(
      `INSERT INTO business_monitoring (
        id, discovered_business_id, business_id, health_status, monitoring_tier,
        check_interval_days, last_verified_at, next_check_at,
        verification_attempts, failed_checks, consecutive_failures,
        closure_signal_count, closure_signals_json, last_known_status,
        created_at, updated_at
      ) VALUES (?, ?, ?, 'healthy', ?, ?, ?, ?, 0, 0, 0, 0, '[]', 'active', ?, ?)`,
    )
    .bind(
      id,
      params.discoveredBusinessId ?? null,
      params.businessId ?? null,
      params.monitoringTier ?? 'standard',
      intervalDays,
      now,
      now + intervalDays * 86_400_000,
      now,
      now,
    )
    .run();
  return id;
}

/**
 * Applies a monitoring signal to D1 `business_monitoring`, updates candidate lifecycle state,
 * appends audit history in `business_change_history`, and creates a `bot_review_queue` task
 * whenever human confirmation is required.
 */
export async function applyMonitoringSignalToD1(
  db: D1Database,
  monitoringId: string,
  signal: MonitoringSignalInput,
  options: { closureConfirmThreshold?: number; actorEmail?: string } = {},
): Promise<MonitoringTransitionResult> {
  const now = signal.now ?? Date.now();
  const row = await db
    .prepare('SELECT * FROM business_monitoring WHERE id = ?')
    .bind(monitoringId)
    .first<{
      id: string;
      discovered_business_id: string | null;
      business_id: string | null;
      health_status: MonitoringHealthStatus;
      check_interval_days: number;
      verification_attempts: number;
      failed_checks: number;
      consecutive_failures: number;
      closure_signal_count: number;
      closure_signals_json: string;
    }>();

  if (!row) {
    throw new Error(`Monitoring record "${monitoringId}" not found.`);
  }

  let parsedSignals: Array<{ kind: string; detail: string; observedAt: number }> = [];
  try {
    parsedSignals = JSON.parse(row.closure_signals_json);
  } catch {
    parsedSignals = [];
  }

  const transition = evaluateMonitoringTransition(
    {
      healthStatus: row.health_status,
      checkIntervalDays: row.check_interval_days,
      verificationAttempts: row.verification_attempts,
      failedChecks: row.failed_checks,
      consecutiveFailures: row.consecutive_failures,
      closureSignalCount: row.closure_signal_count,
      closureSignals: parsedSignals,
    },
    signal,
    { closureConfirmThreshold: options.closureConfirmThreshold },
  );

  const isFailure =
    signal.kind === 'website_unreachable' ||
    signal.kind === 'source_removed' ||
    signal.kind === 'website_closure_notice' ||
    signal.kind === 'corroborated_closure';
  const isClosureSignal =
    signal.kind === 'website_closure_notice' || signal.kind === 'corroborated_closure';

  const normalizedSignalKey = `${signal.kind}|${signal.detail.trim().toLowerCase().slice(0, 120)}`;
  const duplicateClosureSignal =
    isClosureSignal &&
    parsedSignals.some(
      (s) => `${s.kind}|${s.detail.trim().toLowerCase().slice(0, 120)}` === normalizedSignalKey,
    );

  // If the exact same closure signal was already recorded, do not double-count it toward auto-archive.
  const effectiveTransition =
    duplicateClosureSignal && transition.closureConfirmed
      ? {
          ...transition,
          nextHealthStatus: 'under_investigation' as MonitoringHealthStatus,
          nextLifecycleStatus: 'under_investigation' as const,
          closureConfirmed: false,
          shouldCreateReviewTask: true,
          reviewReason: 'suspected_closure' as const,
          suggestedAction: 'archive_closed' as const,
          explanation:
            'Repeated identical closure signal did not add independent corroboration; kept under investigation.',
        }
      : transition;

  const preserveArchivedState =
    signal.kind === 'check_passed' &&
    (row.health_status === 'archived' || row.health_status === 'confirmed_closed');

  const nextSignals =
    signal.kind === 'check_passed'
      ? parsedSignals
      : [...parsedSignals.slice(-19), { kind: signal.kind, detail: signal.detail, observedAt: now }];

  const nextAttempts = row.verification_attempts + 1;
  const nextFailedChecks = row.failed_checks + (isFailure ? 1 : 0);
  const nextConsecutiveFailures =
    signal.kind === 'check_passed'
      ? preserveArchivedState
        ? row.consecutive_failures
        : 0
      : row.consecutive_failures + (isFailure ? 1 : 0);
  const nextClosureCount =
    signal.kind === 'check_passed'
      ? preserveArchivedState
        ? row.closure_signal_count
        : 0
      : row.closure_signal_count + (isClosureSignal && !duplicateClosureSignal ? 1 : 0);
  const nextCheckAt = now + effectiveTransition.nextCheckDelayDays * 86_400_000;

  await db
    .prepare(
      `UPDATE business_monitoring
       SET health_status = ?,
           last_verified_at = CASE WHEN ? = 'check_passed' THEN ? ELSE last_verified_at END,
           next_check_at = ?,
           verification_attempts = ?,
           failed_checks = ?,
           consecutive_failures = ?,
           closure_signal_count = ?,
           closure_signals_json = ?,
           last_known_status = ?,
           monitoring_notes = ?,
           updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      effectiveTransition.nextHealthStatus,
      signal.kind,
      now,
      nextCheckAt,
      nextAttempts,
      nextFailedChecks,
      nextConsecutiveFailures,
      nextClosureCount,
      JSON.stringify(nextSignals),
      effectiveTransition.nextLifecycleStatus,
      effectiveTransition.explanation,
      now,
      monitoringId,
    )
    .run();

  if (row.discovered_business_id && !preserveArchivedState) {
    const nextReviewStatus = effectiveTransition.closureConfirmed ? 'archived' : undefined;
    // CRITICAL ANTI-FALSE-CLOSURE GUARD:
    // Only archive a live published listing when closure is genuinely confirmed.
    // Temporary outages (`watch`), unconfirmed investigations (`under_investigation`),
    // and unverified relocation notices (`relocated`) keep the listing published while
    // `business_monitoring.health_status` and `bot_review_queue` track the investigation.
    const discoveredLifecycleUpdate = effectiveTransition.closureConfirmed ? 'archived' : null;
    await db
      .prepare(
        `UPDATE discovered_businesses
         SET lifecycle_status = COALESCE(?, lifecycle_status),
             review_status = COALESCE(?, review_status),
             last_checked_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        discoveredLifecycleUpdate,
        nextReviewStatus ?? null,
        now,
        now,
        row.discovered_business_id,
      )
      .run();
  }

  if (row.health_status !== effectiveTransition.nextHealthStatus) {
    await recordBusinessChangeHistory(db, {
      discoveredBusinessId: row.discovered_business_id,
      businessId: row.business_id,
      fieldChanged: 'monitoring_health_status',
      oldValue: row.health_status,
      newValue: effectiveTransition.nextHealthStatus,
      changeSource: 'monitoring_bot',
      actorEmail: options.actorEmail ?? 'system:monitoring-bot',
      reason: `${signal.kind}: ${signal.detail}`,
      appliedMode: 'automatic',
      now,
    });
  }

  if (
    effectiveTransition.shouldCreateReviewTask &&
    effectiveTransition.reviewReason &&
    effectiveTransition.suggestedAction
  ) {
    const existingTask = await db
      .prepare(
        `SELECT id FROM bot_review_queue
         WHERE review_status IN ('pending', 'in_review')
           AND review_reason = ?
           AND (discovered_business_id = ? OR business_id = ?)`,
      )
      .bind(
        effectiveTransition.reviewReason,
        row.discovered_business_id ?? '',
        row.business_id ?? '',
      )
      .first<{ id: string }>();

    if (!existingTask) {
      await db
        .prepare(
          `INSERT INTO bot_review_queue (
            id, discovered_business_id, business_id, review_reason, confidence_score,
            duplicate_candidates_json, evidence_refs_json, suggested_action,
            review_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 0.5, '[]', ?, ?, 'pending', ?, ?)`,
        )
        .bind(
          `rev_${crypto.randomUUID()}`,
          row.discovered_business_id,
          row.business_id,
          effectiveTransition.reviewReason,
          JSON.stringify([signal]),
          effectiveTransition.suggestedAction,
          now,
          now,
        )
        .run();
    }
  }

  return effectiveTransition;
}

// Use the monitoring table's unique indexes as durable per-listing checkpoints.
// Newly published, seed and member businesses can all join on a later run.
export async function enrollPublicListings(db: D1Database, limit: number, days: number, now: number) {
  const sources = [
    ['discovered_business_id', 'discovered_businesses',
      "b.review_status = 'approved' AND b.lifecycle_status = 'published' AND b.published_business_id IS NULL"],
    ['business_id', 'businesses', "b.status = 'approved'"],
  ] as const;
  for (const [key, table, eligible] of sources) {
    await db.prepare(
      `INSERT OR IGNORE INTO business_monitoring
        (id, ${key}, health_status, check_interval_days, next_check_at, last_known_status, created_at, updated_at)
       SELECT 'mon_' || lower(hex(randomblob(16))), b.id, 'watch', ?, ?, 'awaiting_check', ?, ?
       FROM ${table} b
       WHERE ${eligible} AND NOT EXISTS
         (SELECT 1 FROM business_monitoring m WHERE m.${key} = b.id)
       ORDER BY b.created_at, b.id LIMIT ?`,
    ).bind(days, now, now, now, limit).run();
  }
}

const publicListing = `((m.business_id IS NOT NULL AND b.status = 'approved') OR
  (m.discovered_business_id IS NOT NULL AND d.review_status = 'approved'
   AND d.lifecycle_status = 'published' AND d.published_business_id IS NULL))`;

export async function canCheckListing(db: D1Database, id: string, jobId: string, now: number) {
  return Boolean(await db.prepare(
    `SELECT m.id FROM business_monitoring m
     LEFT JOIN businesses b ON b.id = m.business_id
     LEFT JOIN discovered_businesses d ON d.id = m.discovered_business_id
     WHERE m.id = ? AND m.last_dispatch_job_id = ? AND m.next_check_at <= ?
       AND m.health_status NOT IN ('archived', 'confirmed_closed') AND ${publicListing}`,
  ).bind(id, jobId, now).first());
}

export interface DueMonitoringRecord {
  id: string;
  discoveredBusinessId: string | null;
  businessId: string | null;
  sourceId: string | null;
  healthStatus: MonitoringHealthStatus;
  nextCheckAt: number;
}

/**
 * Selects due monitoring records and atomically locks them (`check_in_progress_until`)
 * so concurrent scheduler runs or queue workers never double-select the same business.
 */
export async function selectDueMonitoringRecords(
  db: D1Database,
  opts: { limit?: number; lockMs?: number; now?: number } = {},
): Promise<DueMonitoringRecord[]> {
  const now = opts.now ?? Date.now();
  const limit = Math.min(100, Math.max(1, Math.trunc(opts.limit ?? 10)));
  const lockMs = Math.max(60_000, Math.trunc(opts.lockMs ?? 15 * 60_000));
  const lockUntil = now + lockMs;

  let candidates: Array<{
    id: string;
    discovered_business_id: string | null;
    business_id: string | null;
    source_id: string | null;
    health_status: MonitoringHealthStatus;
    next_check_at: number;
  }> = [];

  try {
    const res = await db
      .prepare(
        `SELECT m.id, m.discovered_business_id, m.business_id, d.source_id,
                m.health_status, m.next_check_at
         FROM business_monitoring m
         LEFT JOIN discovered_businesses d ON d.id = m.discovered_business_id
         LEFT JOIN businesses b ON b.id = m.business_id
         WHERE ${publicListing}
           AND NOT EXISTS (SELECT 1 FROM discovery_jobs j WHERE j.monitoring_record_id = m.id
                           AND (j.status IN ('queued', 'running') OR j.created_at >= ?))
           AND m.health_status NOT IN ('archived', 'confirmed_closed')
           AND m.next_check_at <= ?
           AND (m.check_in_progress_until IS NULL OR m.check_in_progress_until <= ?)
         ORDER BY m.next_check_at ASC, m.id ASC
         LIMIT ?`,
      )
      .bind(Math.floor(now / 86_400_000) * 86_400_000, now, now, limit)
      .all<{
        id: string;
        discovered_business_id: string | null;
        business_id: string | null;
        source_id: string | null;
        health_status: MonitoringHealthStatus;
        next_check_at: number;
      }>();
    candidates = res.results ?? [];
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (!/no such (column|table)/i.test(msg)) throw err;
    return [];
  }

  const locked: DueMonitoringRecord[] = [];
  for (const row of candidates) {
    const upd = await db
      .prepare(
        `UPDATE business_monitoring
         SET check_in_progress_until = ?, updated_at = ?
         WHERE id = ?
           AND health_status NOT IN ('archived', 'confirmed_closed')
           AND (check_in_progress_until IS NULL OR check_in_progress_until <= ?)`,
      )
      .bind(lockUntil, now, row.id, now)
      .run();
    if (Number(upd.meta?.changes ?? 0) === 1) {
      locked.push({
        id: row.id,
        discoveredBusinessId: row.discovered_business_id,
        businessId: row.business_id,
        sourceId: row.source_id,
        healthStatus: row.health_status,
        nextCheckAt: Number(row.next_check_at),
      });
    }
  }

  return locked;
}

export interface MonitoringExecutionResult {
  monitoringId: string;
  signalKind: MonitoringSignalInput['kind'];
  transition: MonitoringTransitionResult;
  evidenceId: string | null;
  probedUrl: string | null;
}

/**
 * Executes a real scheduled monitoring check for a single `business_monitoring` record:
 * - Safely probes the business's public website (if present) using SSRF-guarded fetch.
 * - Detects liveness, outages, explicit closure notices, relocation notices, and phone changes.
 * - Appends traceable `business_evidence` (for discovered listings) without overwriting
 *   existing address/phone blindly.
 * - Applies the progressive anti-false-closure transition in D1 and releases the lock.
 */
export async function executeMonitoringCheck(
  db: D1Database,
  monitoringId: string,
  opts: {
    fetchImpl?: typeof fetch;
    assist?: ReviewAssist;
    userAgent?: string;
    closureConfirmThreshold?: number;
    now?: number;
  } = {},
): Promise<MonitoringExecutionResult> {
  const now = opts.now ?? Date.now();
  try {
    const record = await db
      .prepare(
        `SELECT m.id, m.discovered_business_id, m.business_id, m.health_status,
                d.source_id, d.source_record_id, d.website AS disc_website,
                d.phone AS disc_phone, d.normalized_phone AS disc_norm_phone,
                d.attribution_text AS disc_attribution,
                COALESCE(d.name, b.name) AS listing_name,
                b.website AS biz_website, b.phone AS biz_phone
         FROM business_monitoring m
         LEFT JOIN discovered_businesses d ON d.id = m.discovered_business_id
         LEFT JOIN businesses b ON b.id = m.business_id
         WHERE m.id = ?`,
      )
      .bind(monitoringId)
      .first<{
        id: string;
        discovered_business_id: string | null;
        business_id: string | null;
        health_status: MonitoringHealthStatus;
        source_id: string | null;
        source_record_id: string | null;
        disc_website: string | null;
        disc_phone: string | null;
        disc_norm_phone: string | null;
        disc_attribution: string | null;
        listing_name: string;
        biz_website: string | null;
        biz_phone: string | null;
      }>();

    if (!record) {
      throw new Error(`Monitoring record "${monitoringId}" not found.`);
    }

    const websiteUrl = (record.disc_website ?? record.biz_website ?? '').trim() || null;
    const existingPhoneRaw = record.disc_phone ?? record.biz_phone ?? null;
    const existingPhoneE164 =
      record.disc_norm_phone ?? normalizeNigerianPhone(existingPhoneRaw)?.e164 ?? null;

    let signal: MonitoringSignalInput;
    let evidenceValue: string;
    let evidenceNotes: string;

    if (!websiteUrl) {
      signal = {
        kind: 'insufficient_evidence',
        detail: 'No website is listed. Confirm with the owner or another independent source.',
        now,
      };
      evidenceValue = 'no_website_configured';
      evidenceNotes = signal.detail;
    } else {
      let probe: WebsiteMonitoringProbeResult;
      try {
        probe = await probeBusinessWebsite(websiteUrl, {
          fetchImpl: opts.fetchImpl,
          userAgent: opts.userAgent,
        });
      } catch (err) {
        probe = {
          reachable: false,
          statusCode: null,
          closureNoticeDetected: false,
          relocationNoticeDetected: false,
          extractedPhones: [],
          detectedSignals: ['unsafe_or_invalid_url'],
          errorMessage: err instanceof Error ? err.message : 'Website URL failed safety check.',
        };
      }

      if (probe.detectedSignals.some(kind => ['unsafe_or_invalid_url', 'excluded_website'].includes(kind))) {
        signal = {
          kind: 'insufficient_evidence',
          detail: 'The listed link is unsuitable for automatic checks. Confirm the business independently.',
          now,
        };
      } else if (probe.reachable && probe.closureNoticeDetected) {
        signal = {
          kind: 'website_closure_notice',
          detail: `Possible closure notice detected on website (${probe.detectedSignals.join(', ')})`,
          sourceUrl: websiteUrl,
          now,
        };
      } else if (probe.relocationNoticeDetected) {
        signal = {
          kind: 'website_relocation_notice',
          detail: `Relocation notice detected on website (${probe.detectedSignals.join(', ')})`,
          sourceUrl: websiteUrl,
          now,
        };
      } else if (!probe.reachable) {
        signal = {
          kind: 'website_unreachable',
          detail: probe.errorMessage ?? `Website unreachable (${websiteUrl})`,
          sourceUrl: websiteUrl,
          now,
        };
      } else {
        const observedE164s = probe.extractedPhones
          .map((p) => normalizeNigerianPhone(p)?.e164 ?? null)
          .filter((p): p is string => Boolean(p));
        const phoneChanged =
          Boolean(existingPhoneE164) &&
          observedE164s.length > 0 &&
          !observedE164s.includes(existingPhoneE164!);

        if (phoneChanged) {
          signal = {
            kind: 'phone_changed',
            detail: `Website published phone ${observedE164s[0]} differs from recorded phone ${existingPhoneE164}.`,
            observedValue: observedE164s[0],
            sourceUrl: websiteUrl,
            now,
          };
        } else {
          const text = probe.publicText ?? '';
          const assistNote = await opts.assist?.(text);
          const words = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          const name = words(record.listing_name);
          const nameMatch = name.length >= 4 && (' ' + words(text) + ' ').includes(' ' + name + ' ');
          const phoneMatch = existingPhoneE164 && observedE164s.includes(existingPhoneE164);
          if (assistNote || (!nameMatch && !phoneMatch)) {
            signal = {
              kind: 'insufficient_evidence',
              detail: assistNote ?? 'Website responded without a matching business name or phone. Verify manually.',
              sourceUrl: websiteUrl, now,
            };
          } else {
            signal = {
              kind: 'check_passed',
              detail: `Public website matches the listed ${phoneMatch ? 'phone' : 'name'}. Trading status remains unconfirmed.`,
              sourceUrl: websiteUrl, now,
            };
          }
        }
      }

      evidenceValue = JSON.stringify({
        reachable: probe.reachable,
        statusCode: probe.statusCode,
        closureNoticeDetected: probe.closureNoticeDetected,
        relocationNoticeDetected: probe.relocationNoticeDetected,
        extractedPhones: probe.extractedPhones,
        detectedSignals: probe.detectedSignals,
      });
      evidenceNotes = signal.detail;
    }

    let evidenceId: string | null = null;
    if (signal.sourceUrl && record.discovered_business_id && record.source_id) {
      evidenceId = `bev_${crypto.randomUUID()}`;
      await db
        .prepare(
          `INSERT INTO business_evidence (
            id, discovered_business_id, source_id, evidence_type, field_name,
            evidence_value, source_url, source_record_id, source_timestamp,
            collected_at, confidence, licence_reference, attribution_text, notes, created_at
          ) VALUES (?, ?, ?, 'website_check', 'monitoring_probe', ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
        )
        .bind(
          evidenceId,
          record.discovered_business_id,
          record.source_id,
          evidenceValue.slice(0, 1900),
          websiteUrl,
          record.source_record_id,
          now,
          now,
          signal.kind === 'check_passed' ? 0.8 : 0.7,
          record.disc_attribution,
          evidenceNotes.slice(0, 950),
          now,
        )
        .run()
        .catch(() => {
          evidenceId = null;
        });
    }

    const transition = await applyMonitoringSignalToD1(db, monitoringId, signal, {
      closureConfirmThreshold: opts.closureConfirmThreshold,
    });

    return {
      monitoringId,
      signalKind: signal.kind,
      transition,
      evidenceId,
      probedUrl: websiteUrl,
    };
  } finally {
    await db
      .prepare(
        `UPDATE business_monitoring
         SET check_in_progress_until = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .bind(now, monitoringId)
      .run()
      .catch(() => {});
  }
}
