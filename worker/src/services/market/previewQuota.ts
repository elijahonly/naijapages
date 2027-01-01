import { d1QuotaResetAt } from '../../lib/db';
import { ValidationError } from '../../lib/validation';

// Shared by automatic, manual and scheduled public checks in the Preview.
// Leave headroom for production and other D1 users on the same account.
export const PREVIEW_PUBLIC_WRITE_BUDGET = 40_000;
const day = 86_400_000;
const budgetTotal = `SELECT coalesce(sum(
  CASE WHEN json_valid(last_result) THEN
    CASE WHEN last_result->>'writeDay' = ? THEN coalesce(last_result->>'estimatedWrites',0) ELSE 0 END
  ELSE 0 END
  + CASE WHEN lease_until > ? THEN ? ELSE 0 END
),0) AS spent FROM market_sources`;

class PreviewBudgetExceeded extends ValidationError {
  constructor(readonly retryAt: number) {
    super('Preview marketplace write budget reached. Checks resume after midnight UTC.', 429);
  }
}

// Schema 0010 charges six writes per indexed insert and at most four per
// product update. Budget for every slot being an insert, plus claim/release.
export function previewBudget(now: number, limit: number, maxChecks: number, prior: string | null) {
  const writeDay = Math.floor(now / day);
  const reserve = 2 + limit * 6;
  const remaining = PREVIEW_PUBLIC_WRITE_BUDGET - reserve;
  let carried = 0;
  if (prior) {
    const result = JSON.parse(prior);
    if (result?.writeDay === writeDay) carried = Number(result.estimatedWrites) || 0;
  }
  return {
    // Check and reserve in the lease UPDATE itself. Two Workers must not
    // spend the same remaining allowance on different sources.
    guard: ' AND (' + budgetTotal + ') <= ?',
    values: [writeDay, now, 2 + maxChecks * 6, remaining],
    async onMiss(db: D1Database) {
      // Do not pause until midnight just because another batch is in flight.
      const spent = await db.prepare(budgetTotal).bind(writeDay,now,0).first<number>('spent');
      if (Number(spent) > remaining) throw new PreviewBudgetExceeded((writeDay+1)*day);
    },
    report(inserts: number, updates: number) {
      return { writeDay, estimatedWrites: carried + 2 + inserts*6 + updates*4 };
    },
  };
}

// D1 cannot store the pause when its write budget is exhausted. Both Preview
// entry points share this expiring marker in development KV.
const key = 'market:preview:d1-reset';

export async function previewRetryAt(kv?: KVNamespace, now = Date.now()) {
  const until = Number(await kv?.get(key).catch(() => null));
  return until > now && until <= now + 86_400_000 ? until : undefined;
}

export async function deferOnQuota<T>(kv: KVNamespace | undefined, task: Promise<T>) {
  try {
    return await task;
  } catch (error) {
    const until = error instanceof PreviewBudgetExceeded ? error.retryAt : d1QuotaResetAt(error);
    if (!until || !kv) throw error;
    // KV has a minimum lifetime of 60s. Ignore expired values on read too.
    const expirationTtl = Math.max(60, Math.ceil((until - Date.now()) / 1000));
    await kv.put(key, String(until), { expirationTtl });
    console.warn('[preview-market] Daily write budget or D1 limit reached. Checks deferred until', new Date(until).toISOString());
    return null;
  }
}
