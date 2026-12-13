import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { createApp } from './index';
import {
  buildBusinessHeadMeta,
  buildDynamicRobotsTxt,
  buildSitemapIndexXml,
  injectSeoIntoHtml,
} from './lib/seoHtml';
import type { Bindings } from './types';

const MIGRATION_SQLS = [
  fs.readFileSync(path.resolve(process.cwd(), 'worker/migrations/0001_initial_schema.sql'), 'utf8'),
  fs.readFileSync(path.resolve(process.cwd(), 'worker/migrations/0002_phase4_relational_data.sql'), 'utf8'),
  fs.readFileSync(path.resolve(process.cwd(), 'worker/migrations/0003_phase5_r2_media.sql'), 'utf8'),
];

test('injectSeoIntoHtml replaces meta/title/canonical/JSON-LD and escapes XSS payloads', () => {
  const baseHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  const meta = buildBusinessHeadMeta(
    {
      id: 'biz_xss',
      name: 'Alpha "</script><script>alert(1)</script> Foods',
      category: 'Food',
      state: 'Lagos',
      lga: 'Ikeja',
      address: '10 Allen Avenue',
      phone: '+2348031234567',
      website: 'https://alphafoods.ng',
      description: 'Fresh Nigerian meals in Ikeja, Lagos.',
      rating: 4.8,
      reviewsCount: 12,
      isVerified: true,
    },
    'https://naijapages.com.ng',
  );

  const html = injectSeoIntoHtml(baseHtml, meta);
  assert.ok(!html.includes('<script>alert(1)</script>'), 'script tags must never appear unescaped');
  assert.match(html, /<link rel="canonical" href="https:\/\/naijapages\.com\.ng\/business\/biz_xss" \/>/);
  assert.match(html, /"@type":"Restaurant"/);
  assert.match(html, /"@type":"BreadcrumbList"/);
  assert.match(html, /"ratingValue":4\.8/);
});

test('dynamic sitemap index and robots.txt format valid XML and directives', () => {
  const robots = buildDynamicRobotsTxt('https://naijapages.com.ng/');
  assert.match(robots, /Sitemap: https:\/\/naijapages\.com\.ng\/sitemap\.xml/);
  assert.match(robots, /Disallow: \/api\//);

  const indexXml = buildSitemapIndexXml('https://naijapages.com.ng', 4, 1, '2026-12-13');
  assert.match(indexXml, /<loc>https:\/\/naijapages\.com\.ng\/sitemaps\/static\.xml<\/loc>/);
  assert.match(indexXml, /<loc>https:\/\/naijapages\.com\.ng\/sitemaps\/businesses-4\.xml<\/loc>/);
  assert.match(indexXml, /<loc>https:\/\/naijapages\.com\.ng\/sitemaps\/marketplace-1\.xml<\/loc>/);
});

test('Worker SEO routes automatically expose existing and newly created future posts in sitemaps and edge HTML', async () => {
  const proxy = await getPlatformProxy<Bindings>({ environment: 'development', persist: false });
  try {
    for (const sql of MIGRATION_SQLS) {
      const statements = sql
        .split(';')
        .map((s) =>
          s
            .split('\n')
            .filter((line) => !line.trimStart().startsWith('--'))
            .join('\n')
            .trim(),
        )
        .filter((s) => s && !/^PRAGMA/i.test(s));

      for (const stmt of statements) {
        await proxy.env.DB.prepare(stmt).run();
      }
    }

    const now = Date.now();
    await proxy.env.DB.prepare(
      `INSERT INTO user (id, name, email, email_verified, role, banned, created_at, updated_at)
       VALUES ('u_seo', 'SEO Owner', 'seo@example.com', 1, 'user', 0, ?, ?)`,
    )
      .bind(now, now)
      .run();

    // Insert a "future" approved business listing and an active marketplace ad into D1
    await proxy.env.DB.prepare(
      `INSERT INTO businesses (
        id, owner_id, owner_name, name, category, category_id, state, lga, address, phone,
        website, google_map_url, year_established, description, rating, reviews_count,
        status, is_verified, claimed, created_at, updated_at
      ) VALUES (
        'biz_future_solar', 'u_seo', 'SEO Owner', 'Zaria Solar Grid Ltd', 'Tech', 'dir_Tech',
        'Kaduna', 'Zaria', '14 Samaru Road, Zaria', '+2348091112222',
        'https://zariasolar.ng', 'https://maps.google.com/?q=Zaria+Solar', 2026,
        'Commercial solar microgrids and battery installations across Kaduna State.', 0, 0,
        'approved', 1, 1, ?, ?
      )`,
    )
      .bind(now, now)
      .run();

    // Pending business must NOT leak into public sitemap or edge HTML
    await proxy.env.DB.prepare(
      `INSERT INTO businesses (
        id, owner_id, owner_name, name, category, category_id, state, lga, address, phone,
        google_map_url, description, rating, reviews_count, status, is_verified, claimed, created_at, updated_at
      ) VALUES (
        'biz_pending_secret', 'u_seo', 'SEO Owner', 'Pending Secret Co', 'Services', 'dir_Services',
        'Lagos', 'Ikeja', 'Hidden', '', '', 'Pending', 0, 0, 'pending', 0, 0, ?, ?
      )`,
    )
      .bind(now, now)
      .run();

    await proxy.env.DB.prepare(
      `INSERT INTO marketplace_items (
        id, owner_id, owner_name, business_id, business_name, title, category, category_id,
        price, is_negotiable, condition, description, image_url, state, lga, location_hub,
        phone, featured, views_count, status, created_at, updated_at
      ) VALUES (
        'ad_future_inverter', 'u_seo', 'SEO Owner', 'biz_future_solar', 'Zaria Solar Grid Ltd',
        '5kVA Hybrid Solar Inverter Bundle', 'Electronics & Appliances', 'mkt_Electronics & Appliances',
        950000, 1, 'Brand New', 'Pure sine wave 5kVA inverter with lithium battery in Kaduna.',
        'https://naijapages.com.ng/og-image.jpg', 'Kaduna', 'Zaria', 'Samaru',
        '+2348091112222', 0, 0, 'active', ?, ?
      )`,
    )
      .bind(now, now)
      .run();

    const env: Bindings = {
      ...proxy.env,
      APP_ENV: 'production',
      APP_NAME: 'NaijaPages',
      APP_URL: 'https://naijapages.com.ng',
      CORS_ORIGINS: 'https://naijapages.com.ng',
      REQUIRE_VERIFIED_EMAIL: 'true',
    };

    const app = createApp();

    // 1. Dynamic /robots.txt
    const robotsRes = await app.fetch(new Request('https://naijapages.com.ng/robots.txt'), env);
    assert.equal(robotsRes.status, 200);
    assert.match(await robotsRes.text(), /Sitemap: https:\/\/naijapages\.com\.ng\/sitemap\.xml/);

    // 2. Dynamic /sitemap.xml index automatically includes businesses-1.xml and marketplace-1.xml
    const indexRes = await app.fetch(new Request('https://naijapages.com.ng/sitemap.xml'), env);
    assert.equal(indexRes.status, 200);
    const indexXml = await indexRes.text();
    assert.match(indexXml, /\/sitemaps\/static\.xml/);
    assert.match(indexXml, /\/sitemaps\/businesses-1\.xml/);
    assert.match(indexXml, /\/sitemaps\/marketplace-1\.xml/);

    // 3. Businesses sitemap includes approved future post and excludes pending post
    const bizMapRes = await app.fetch(new Request('https://naijapages.com.ng/sitemaps/businesses-1.xml'), env);
    assert.equal(bizMapRes.status, 200);
    const bizMapXml = await bizMapRes.text();
    assert.match(bizMapXml, /https:\/\/naijapages\.com\.ng\/business\/biz_future_solar/);
    assert.ok(!bizMapXml.includes('biz_pending_secret'), 'pending businesses must not be indexed');

    // 4. Marketplace sitemap includes active future ad
    const mktMapRes = await app.fetch(new Request('https://naijapages.com.ng/sitemaps/marketplace-1.xml'), env);
    assert.equal(mktMapRes.status, 200);
    assert.match(await mktMapRes.text(), /https:\/\/naijapages\.com\.ng\/marketplace\/ad_future_inverter/);

    // 5. Edge HTML for /business/:id has per-post title, canonical, og:title, and LocalBusiness JSON-LD
    const bizPageRes = await app.fetch(new Request('https://naijapages.com.ng/business/biz_future_solar'), env);
    assert.equal(bizPageRes.status, 200);
    const bizHtml = await bizPageRes.text();
    assert.match(bizHtml, /<title>Zaria Solar Grid Ltd — Zaria, Kaduna \| NaijaPages<\/title>/);
    assert.match(bizHtml, /<link rel="canonical" href="https:\/\/naijapages\.com\.ng\/business\/biz_future_solar" \/>/);
    assert.match(bizHtml, /"@type":"ProfessionalService"/);
    assert.match(bizHtml, /"foundingDate":"2026"/);

    // 6. Pending or missing business returns HTTP 404 with noindex
    const pendingPageRes = await app.fetch(new Request('https://naijapages.com.ng/business/biz_pending_secret'), env);
    assert.equal(pendingPageRes.status, 404);
    assert.match(await pendingPageRes.text(), /noindex, follow/);

    // 7. Edge HTML for /marketplace/:id has Product + Offer NGN JSON-LD
    const adPageRes = await app.fetch(new Request('https://naijapages.com.ng/marketplace/ad_future_inverter'), env);
    assert.equal(adPageRes.status, 200);
    const adHtml = await adPageRes.text();
    assert.match(adHtml, /5kVA Hybrid Solar Inverter Bundle/);
    assert.match(adHtml, /"@type":"Product"/);
    assert.match(adHtml, /"priceCurrency":"NGN"/);
    assert.match(adHtml, /"price":950000/);

    // 8. Single marketplace item JSON API works for fast SPA navigation
    const apiAdRes = await app.fetch(new Request('https://naijapages.com.ng/api/v1/marketplace/ads/ad_future_inverter'), env);
    assert.equal(apiAdRes.status, 200);
    const apiAdJson = (await apiAdRes.json()) as { ok: boolean; data?: { item?: { id: string } } };
    assert.equal(apiAdJson.ok, true);
    assert.equal(apiAdJson.data?.item?.id, 'ad_future_inverter');
  } finally {
    await proxy.dispose();
  }
});
