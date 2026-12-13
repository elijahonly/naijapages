/**
 * Dynamic SEO endpoints served directly from the Cloudflare Worker edge:
 *  - GET /robots.txt                    -> points crawlers to the live sitemap index
 *  - GET /sitemap.xml                   -> dynamic <sitemapindex> covering ALL current & future posts
 *  - GET /sitemaps/static.xml           -> core pages, 37 states, and 11 categories
 *  - GET /sitemaps/businesses-:page.xml -> paginated live D1 sitemap of every approved business listing
 *  - GET /sitemaps/marketplace-:page.xml-> paginated live D1 sitemap of every active marketplace ad
 *  - GET /business/:id                  -> edge-injected HTML with LocalBusiness JSON-LD & social cards
 *  - GET /marketplace/:id               -> edge-injected HTML with Product JSON-LD & social cards
 *  - GET /states/:key                   -> edge-injected HTML with CollectionPage JSON-LD & social cards
 *  - GET /categories/:key               -> edge-injected HTML with CollectionPage JSON-LD & social cards
 */

import { Hono, type Context } from 'hono';
import {
  buildBusinessHeadMeta,
  buildCategoryHeadMeta,
  buildDynamicRobotsTxt,
  buildMarketplaceHeadMeta,
  buildNotFoundHeadMeta,
  buildSitemapIndexXml,
  buildStateHeadMeta,
  buildStaticSitemapEntries,
  buildUrlSetXml,
  formatIsoDate,
  injectSeoIntoHtml,
  normalizeSiteUrl,
  SEO_CATEGORIES,
  SEO_STATES,
  SITEMAP_PAGE_SIZE,
  type EdgeSeoMeta,
} from '../lib/seoHtml';
import { getBusinessById } from '../services/directoryService';
import { getMarketplaceItemById } from '../services/marketplaceService';
import type { AppEnv } from '../types';

export const seoRoutes = new Hono<AppEnv>();

const FALLBACK_SHELL_HTML = `<!doctype html>
<html lang="en-NG">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="canonical" href="https://naijapages.com.ng/" />
    <title>NaijaPages | Discover businesses across Nigeria</title>
    <meta name="description" content="Find businesses, services and places across Nigeria on NaijaPages." />
  </head>
  <body>
    <div id="root"></div>
    <noscript></noscript>
  </body>
</html>`;

function resolveSiteUrl(c: Context<AppEnv>): string {
  const configured = c.env.APP_URL?.trim();
  if (configured) return normalizeSiteUrl(configured);
  try {
    return normalizeSiteUrl(new URL(c.req.url).origin);
  } catch {
    return 'https://naijapages.com.ng';
  }
}

async function fetchBaseHtml(c: Context<AppEnv>): Promise<string> {
  if (c.env.ASSETS) {
    try {
      const origin = new URL(c.req.url).origin;
      const assetRes = await c.env.ASSETS.fetch(new Request(`${origin}/index.html`, { method: 'GET' }));
      if (assetRes.ok) {
        return await assetRes.text();
      }
    } catch {
      // Fall back to minimal shell in environments without built dist assets.
    }
  }
  return FALLBACK_SHELL_HTML;
}

async function renderEdgeSeoPage(c: Context<AppEnv>, meta: EdgeSeoMeta, status: 200 | 404 = 200) {
  const baseHtml = await fetchBaseHtml(c);
  const html = injectSeoIntoHtml(baseHtml, meta);
  return c.html(html, status, {
    'Cache-Control': status === 200 ? 'public, max-age=120, s-maxage=600' : 'no-store',
  });
}

seoRoutes.get('/robots.txt', (c) => {
  const body = buildDynamicRobotsTxt(resolveSiteUrl(c));
  return c.text(body, 200, {
    'Content-Type': 'text/plain; charset=UTF-8',
    'Cache-Control': 'public, max-age=3600',
  });
});

seoRoutes.get('/sitemap.xml', async (c) => {
  const siteUrl = resolveSiteUrl(c);
  let businessCount = 0;
  let discoveredCount = 0;
  let marketplaceCount = 0;
  let latestUpdatedMs = 0;

  try {
    const bizRow = await c.env.DB.prepare(
      "SELECT COUNT(*) AS total, MAX(updated_at) AS latest FROM businesses WHERE status = 'approved'",
    ).first<{ total: number; latest: number | null }>();
    businessCount = Number(bizRow?.total ?? 0);
    latestUpdatedMs = Math.max(latestUpdatedMs, Number(bizRow?.latest ?? 0));
  } catch {
    businessCount = 0;
  }

  try {
    const discRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS total, MAX(updated_at) AS latest
       FROM discovered_businesses
       WHERE review_status = 'approved'
         AND lifecycle_status = 'published'
         AND published_business_id IS NULL`,
    ).first<{ total: number; latest: number | null }>();
    discoveredCount = Number(discRow?.total ?? 0);
    latestUpdatedMs = Math.max(latestUpdatedMs, Number(discRow?.latest ?? 0));
  } catch {
    discoveredCount = 0;
  }

  try {
    const mktRow = await c.env.DB.prepare(
      "SELECT COUNT(*) AS total, MAX(updated_at) AS latest FROM marketplace_items WHERE status = 'active'",
    ).first<{ total: number; latest: number | null }>();
    marketplaceCount = Number(mktRow?.total ?? 0);
    latestUpdatedMs = Math.max(latestUpdatedMs, Number(mktRow?.latest ?? 0));
  } catch {
    marketplaceCount = 0;
  }

  const totalBusinesses = businessCount + discoveredCount;
  const businessPages = totalBusinesses > 0 ? Math.ceil(totalBusinesses / SITEMAP_PAGE_SIZE) : 0;
  const marketplacePages = marketplaceCount > 0 ? Math.ceil(marketplaceCount / SITEMAP_PAGE_SIZE) : 0;
  const xml = buildSitemapIndexXml(siteUrl, businessPages, marketplacePages, formatIsoDate(latestUpdatedMs));

  return c.body(xml, 200, {
    'Content-Type': 'application/xml; charset=UTF-8',
    'Cache-Control': 'public, max-age=300, s-maxage=1800',
  });
});

seoRoutes.get('/sitemaps/static.xml', (c) => {
  const xml = buildUrlSetXml(resolveSiteUrl(c), buildStaticSitemapEntries());
  return c.body(xml, 200, {
    'Content-Type': 'application/xml; charset=UTF-8',
    'Cache-Control': 'public, max-age=3600',
  });
});

seoRoutes.get('/sitemaps/:file', async (c) => {
  const file = c.req.param('file');
  const bizMatch = /^businesses-(\d+)\.xml$/i.exec(file);
  const mktMatch = /^marketplace-(\d+)\.xml$/i.exec(file);

  if (!bizMatch && !mktMatch) {
    return c.text('Sitemap not found', 404);
  }

  const page = Number.parseInt((bizMatch ?? mktMatch)![1], 10);
  if (!Number.isInteger(page) || page < 1 || page > 1000) {
    return c.text('Invalid sitemap page', 404);
  }

  const offset = (page - 1) * SITEMAP_PAGE_SIZE;
  const siteUrl = resolveSiteUrl(c);

  if (bizMatch) {
    const entries: Array<{ path: string; lastmod?: string; changefreq: string; priority: string }> = [];

    const countRow = await c.env.DB.prepare("SELECT COUNT(*) AS total FROM businesses WHERE status = 'approved'").first<{
      total: number;
    }>();
    const approvedCount = Number(countRow?.total ?? 0);

    if (offset < approvedCount) {
      const rows = await c.env.DB.prepare(
        `SELECT id, updated_at FROM businesses
         WHERE status = 'approved'
         ORDER BY updated_at DESC, id ASC
         LIMIT ? OFFSET ?`,
      )
        .bind(SITEMAP_PAGE_SIZE, offset)
        .all<{ id: string; updated_at: number }>();

      for (const r of rows.results) {
        entries.push({
          path: `/business/${encodeURIComponent(r.id)}`,
          lastmod: formatIsoDate(r.updated_at),
          changefreq: 'weekly',
          priority: '0.7',
        });
      }
    }

    const remaining = SITEMAP_PAGE_SIZE - entries.length;
    if (remaining > 0) {
      const discOffset = Math.max(0, offset - approvedCount);
      try {
        const discRows = await c.env.DB.prepare(
          `SELECT id, updated_at FROM discovered_businesses
           WHERE review_status = 'approved'
             AND lifecycle_status = 'published'
             AND published_business_id IS NULL
           ORDER BY updated_at DESC, id ASC
           LIMIT ? OFFSET ?`,
        )
          .bind(remaining, discOffset)
          .all<{ id: string; updated_at: number }>();

        for (const r of discRows.results) {
          entries.push({
            path: `/business/${encodeURIComponent(r.id)}`,
            lastmod: formatIsoDate(r.updated_at),
            changefreq: 'weekly',
            priority: '0.7',
          });
        }
      } catch {
        // Optional discovery table absent in minimal test DBs.
      }
    }

    if (entries.length === 0) {
      return c.text('Sitemap page not found', 404);
    }

    return c.body(buildUrlSetXml(siteUrl, entries), 200, {
      'Content-Type': 'application/xml; charset=UTF-8',
      'Cache-Control': 'public, max-age=300, s-maxage=3600',
    });
  }

  // Marketplace sitemap chunk
  const rows = await c.env.DB.prepare(
    `SELECT id, updated_at FROM marketplace_items
     WHERE status = 'active'
     ORDER BY updated_at DESC, id ASC
     LIMIT ? OFFSET ?`,
  )
    .bind(SITEMAP_PAGE_SIZE, offset)
    .all<{ id: string; updated_at: number }>();

  if (rows.results.length === 0) {
    return c.text('Sitemap page not found', 404);
  }

  const entries = rows.results.map((r) => ({
    path: `/marketplace/${encodeURIComponent(r.id)}`,
    lastmod: formatIsoDate(r.updated_at),
    changefreq: 'daily',
    priority: '0.7',
  }));

  return c.body(buildUrlSetXml(siteUrl, entries), 200, {
    'Content-Type': 'application/xml; charset=UTF-8',
    'Cache-Control': 'public, max-age=300, s-maxage=1800',
  });
});

seoRoutes.get('/business/:id', async (c) => {
  const siteUrl = resolveSiteUrl(c);
  const id = c.req.param('id');
  const business = await getBusinessById(c.env.DB, id, null);
  if (!business) {
    return renderEdgeSeoPage(c, buildNotFoundHeadMeta(`/business/${encodeURIComponent(id)}`, siteUrl), 404);
  }
  return renderEdgeSeoPage(c, buildBusinessHeadMeta(business, siteUrl), 200);
});

seoRoutes.get('/marketplace/:id', async (c) => {
  const siteUrl = resolveSiteUrl(c);
  const id = c.req.param('id');
  const item = await getMarketplaceItemById(c.env.DB, id, null);
  if (!item) {
    return renderEdgeSeoPage(c, buildNotFoundHeadMeta(`/marketplace/${encodeURIComponent(id)}`, siteUrl), 404);
  }
  return renderEdgeSeoPage(c, buildMarketplaceHeadMeta(item, siteUrl), 200);
});

seoRoutes.get('/states/:key', async (c) => {
  const siteUrl = resolveSiteUrl(c);
  const key = c.req.param('key').toLowerCase();
  const state = SEO_STATES.find((s) => s.key === key);
  if (!state) {
    return renderEdgeSeoPage(c, buildNotFoundHeadMeta(`/states/${encodeURIComponent(key)}`, siteUrl), 404);
  }
  return renderEdgeSeoPage(c, buildStateHeadMeta(state, siteUrl), 200);
});

seoRoutes.get('/categories/:key', async (c) => {
  const siteUrl = resolveSiteUrl(c);
  const key = c.req.param('key').toLowerCase();
  const cat = SEO_CATEGORIES.find((item) => item.key === key);
  if (!cat) {
    return renderEdgeSeoPage(c, buildNotFoundHeadMeta(`/categories/${encodeURIComponent(key)}`, siteUrl), 404);
  }
  return renderEdgeSeoPage(c, buildCategoryHeadMeta(cat, siteUrl), 200);
});
