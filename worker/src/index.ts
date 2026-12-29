import { Hono } from 'hono';
import { jsonError } from './lib/response';
import { corsMiddleware } from './middleware/cors';
import { rateLimitMiddleware } from './middleware/rateLimit';
import { authRoutes } from './routes/auth';
import { healthRoutes } from './routes/health';
import { mediaRoutes } from './routes/media';
import { seoRoutes } from './routes/seo';
import { v1Routes } from './routes/v1';
import {
  handleDiscoveryQueueBatch,
  handleDiscoveryScheduled,
  DISCOVERY_CRON,
  MONITORING_CRON,
} from './services/discovery';
import { MARKET_CRON, runMarketWatch } from './services/market/watch';
import { syncVerifiedDirectoryStep } from './services/seedSyncService';
import type { AppEnv, Bindings, DiscoveryQueueMessage } from './types';

export function createApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // Attach a per-request correlation ID and basic hardening headers to API responses.
  app.use('/api/*', async (c, next) => {
    const requestId = c.req.header('cf-ray') || crypto.randomUUID();
    c.set('requestId', requestId);
    await next();
    c.header('X-Request-Id', requestId);
    c.header('X-Content-Type-Options', 'nosniff');
  });

  app.use('/api/*', corsMiddleware);

  // Apply KV-backed rate limiting only to future write/auth paths (never health checks).
  app.use('/api/v1/*', rateLimitMiddleware({ scope: 'api_v1', maxRequests: 120, windowSeconds: 60 }));

  app.route('/api/auth', authRoutes);
  app.route('/api', healthRoutes);
  app.route('/api/media', mediaRoutes);
  app.route('/api/v1', v1Routes);
  app.route('/', seoRoutes);

  app.notFound(async (c) => {
    if (c.req.path.startsWith('/api/')) {
      return jsonError(c, 404, 'NOT_FOUND', `No API route matches ${c.req.method} ${c.req.path}`);
    }
    if (c.env.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.text('Not Found', 404);
  });

  app.onError((err, c) => {
    console.error('[worker] unhandled error:', err instanceof Error ? err.message : err);
    return jsonError(c, 500, 'INTERNAL_ERROR', 'Unexpected server error.');
  });

  return app;
}

const app = createApp();

const worker: ExportedHandler<Bindings, DiscoveryQueueMessage> = {
  fetch(request, env, ctx) {
    return app.fetch(request, env, ctx);
  },
  async queue(batch, env, ctx) {
    await handleDiscoveryQueueBatch(batch, env, ctx);
  },
  async scheduled(controller, env, ctx) {
    // Keep the marketplace's request and database budgets independent of directory jobs.
    if (controller.cron === MARKET_CRON) {
      ctx.waitUntil(runMarketWatch(env).catch(() => console.warn('[market] Check failed. The lease will expire automatically.')));
      return;
    }
    const tasks: Promise<unknown>[] = [handleDiscoveryScheduled(controller, env, ctx)];
    // Keep the existing daily directory sync at 01:00 UTC on the hourly clock.
    if (controller.cron !== MONITORING_CRON &&
        (controller.cron !== DISCOVERY_CRON || new Date(controller.scheduledTime).getUTCHours() === 1)) {
      tasks.push(syncVerifiedDirectoryStep(env, 18).catch(() => {
        console.warn('[seed] Directory sync failed. Check the D1 migrations and seed assets.');
      }));
    }
    ctx.waitUntil(Promise.all(tasks));
  },
};

export default worker;
