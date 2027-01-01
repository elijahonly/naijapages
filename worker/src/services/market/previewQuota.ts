import { d1QuotaResetAt } from '../../lib/db';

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
    const until = d1QuotaResetAt(error);
    if (!until || !kv) throw error;
    // KV has a minimum lifetime of 60s. Ignore expired values on read too.
    const expirationTtl = Math.max(60, Math.ceil((until - Date.now()) / 1000));
    await kv.put(key, String(until), { expirationTtl });
    console.warn('[preview-market] D1 limit reached. Checks deferred until', new Date(until).toISOString());
    return null;
  }
}
