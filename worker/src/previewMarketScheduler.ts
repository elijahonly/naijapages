import { runMarketWatch } from './services/market/watch';
import { deferOnQuota, previewRetryAt } from './services/market/previewQuota';
import type { Bindings } from './types';

type SchedulerBindings = Pick<Bindings, 'MARKET_WATCH_ENABLED' | 'MARKET_WATCH_DRY_RUN' | 'MARKET_FEEDS'> & {
  PREVIEW_DB: D1Database;
  PREVIEW_KV?: KVNamespace;
};

// Intentionally no fetch handler, production DB binding or directory queue.
export default {
  async scheduled(event, env) {
    if (event.cron !== '*/5 * * * *') return;
    if (!env.PREVIEW_DB) throw new Error('Missing development database binding PREVIEW_DB');
    const until = await previewRetryAt(env.PREVIEW_KV);
    if (until) {
      console.info('[preview-market] Deferred until', new Date(until).toISOString());
      return;
    }
    const result = await deferOnQuota(env.PREVIEW_KV, runMarketWatch({
      DB: env.PREVIEW_DB,
      APP_ENV: 'preview',
      DISCOVERY_DRY_RUN: 'true',
      MARKET_WATCH_ENABLED: env.MARKET_WATCH_ENABLED ?? 'true',
      MARKET_WATCH_DRY_RUN: env.MARKET_WATCH_DRY_RUN ?? 'false',
      MARKET_FEEDS: env.MARKET_FEEDS,
    }, undefined, fetch, Date.now(), true));
    if (result) console.info('[preview-market]', result.source, {
      checked: result.checked, active: result.active, rowsWritten: result.rowsWritten,
    });
  },
} satisfies ExportedHandler<SchedulerBindings>;
