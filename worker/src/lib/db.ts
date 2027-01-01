export interface DbHealthResult {
  connected: boolean;
  schemaReady: boolean;
  tableCount: number;
  latencyMs: number;
  error?: string;
  retryAt?: string;
}

export function d1QuotaResetAt(error: unknown, now = Date.now()): number | null {
  if (!(error instanceof Error) || !/exceeded D1.*daily row (read|write) limit/i.test(error.message)) return null;
  return (Math.floor(now / 86_400_000) + 1) * 86_400_000;
}

/**
 * Verifies D1 connectivity and checks whether the initial migration tables exist.
 */
export async function checkD1Health(db: D1Database | undefined): Promise<DbHealthResult> {
  const started = Date.now();
  if (!db) {
    return {
      connected: false,
      schemaReady: false,
      tableCount: 0,
      latencyMs: 0,
      error: 'DB binding is not configured',
    };
  }
  try {
    const ping = await db.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    if (ping?.ok !== 1) {
      return {
        connected: false,
        schemaReady: false,
        tableCount: 0,
        latencyMs: Date.now() - started,
        error: 'Unexpected D1 ping response',
      };
    }

    const tables = await db
      .prepare(
        "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations'",
      )
      .first<{ count: number }>();

    const tableCount = Number(tables?.count ?? 0);
    return {
      connected: true,
      schemaReady: tableCount >= 18,
      tableCount,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    const quota = d1QuotaResetAt(err);
    return {
      connected: false,
      schemaReady: false,
      tableCount: 0,
      latencyMs: Date.now() - started,
      error: quota ? 'D1 daily row limit reached' : 'D1 check failed',
      ...(quota ? { retryAt: new Date(quota).toISOString() } : {}),
    };
  }
}
