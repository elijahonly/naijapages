import { Hono, type Context } from 'hono';
import { jsonOk } from '../lib/response';
import { handleRouteError, parseBoolParam, parseNumberParam, readJsonBody } from '../lib/routeHelpers';
import { optionalAuthMiddleware, requireActiveMember, requireAuth } from '../middleware/auth';
import {
  createMarketplaceAd,
  deleteAdByOwner,
  getMarketplaceItemById,
  listMarketplaceItems,
} from '../services/marketplaceService';
import type { AppEnv } from '../types';

import { marketLinks, previewWatchEnabled, runMarketWatch } from '../services/market/watch';
import { deferOnQuota, previewRetryAt } from '../services/market/previewQuota';

export const marketplaceRoutes = new Hono<AppEnv>();

marketplaceRoutes.get('/links', async c => {
  try {
    const results = await marketLinks(c.env, {
      query:c.req.query('q'), category:c.req.query('category'), source:c.req.query('source'),
      page:parseNumberParam(c.req.query('page')),
      view:c.req.query('view'), state:c.req.query('state'), price:c.req.query('price'), sort:c.req.query('sort'),
    });
    // Previews have no cron trigger. The bot chooses a due source itself and
    // checks the lease in D1. Visitors cannot supply a URL or force a retry.
    const view = c.req.query('view');
    if (previewWatchEnabled(c.env) && (view === 'preview' || view === 'grid') &&
        (c.req.query('page') ?? '1') === '1') {
      const kv = c.env.RATE_LIMIT_KV;
      const retryAt = await previewRetryAt(kv);
      if (!retryAt) {
        c.executionCtx.waitUntil(deferOnQuota(kv, runMarketWatch(c.env)).catch(() => {
          console.warn('[market] Preview check failed. Any source lease will expire.');
        }));
      }
      c.header('Cache-Control', 'no-store');
      return jsonOk(c, { ...results, refreshPreview: true, retryAt });
    }
    return jsonOk(c, results);
  } catch (err) { return handleRouteError(c,err); }
});

async function handleListAds(c: Context<AppEnv>) {
  try {
    const viewer = c.get('authUser') ?? null;
    const sortParam = c.req.query('sort');
    const sort =
      sortParam === 'newest' || sortParam === 'price_asc' || sortParam === 'price_desc'
        ? sortParam
        : undefined;

    const result = await listMarketplaceItems(
      c.env.DB,
      {
        q: c.req.query('q'),
        category: c.req.query('category'),
        state: c.req.query('state'),
        lga: c.req.query('lga'),
        condition: c.req.query('condition'),
        minPrice: parseNumberParam(c.req.query('minPrice')),
        maxPrice: parseNumberParam(c.req.query('maxPrice')),
        negotiableOnly: parseBoolParam(c.req.query('negotiableOnly')),
        ownerId: c.req.query('ownerId'),
        status: c.req.query('status'),
        sort,
        page: parseNumberParam(c.req.query('page')),
        pageSize: parseNumberParam(c.req.query('pageSize')),
      },
      viewer,
    );
    return jsonOk(c, result);
  } catch (err) {
    return handleRouteError(c, err);
  }
}

async function handleGetAdById(c: Context<AppEnv>) {
  try {
    const id = c.req.param('id');
    if (!id) {
      return c.json(
        { ok: false, error: { code: 'NOT_FOUND', message: 'Marketplace listing was not found.' } },
        404,
      );
    }
    const viewer = c.get('authUser') ?? null;
    const item = await getMarketplaceItemById(c.env.DB, id, viewer);
    if (!item) {
      return c.json(
        { ok: false, error: { code: 'NOT_FOUND', message: 'Marketplace listing was not found.' } },
        404,
      );
    }
    return jsonOk(c, { item });
  } catch (err) {
    return handleRouteError(c, err);
  }
}

marketplaceRoutes.get('/ads', optionalAuthMiddleware, handleListAds);
marketplaceRoutes.get('/items', optionalAuthMiddleware, handleListAds);
marketplaceRoutes.get('/ads/:id', optionalAuthMiddleware, handleGetAdById);
marketplaceRoutes.get('/items/:id', optionalAuthMiddleware, handleGetAdById);

marketplaceRoutes.post('/ads', requireActiveMember, async (c) => {
  try {
    const user = c.get('authUser')!;
    const body = await readJsonBody(c);
    const item = await createMarketplaceAd(c.env.DB, user, body, c.env.R2_PUBLIC_BASE_URL);
    return jsonOk(c, { item }, 201);
  } catch (err) {
    return handleRouteError(c, err);
  }
});

marketplaceRoutes.delete('/ads/:id', requireAuth, async (c) => {
  try {
    const user = c.get('authUser')!;
    await deleteAdByOwner(c.env.DB, c.req.param('id'), user, c.env);
    return jsonOk(c, { deleted: true });
  } catch (err) {
    return handleRouteError(c, err);
  }
});
