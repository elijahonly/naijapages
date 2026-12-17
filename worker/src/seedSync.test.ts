import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { getPlatformProxy } from 'wrangler';
import { createApp } from './index';
import { getPublicBootstrap } from './services/directoryService';
import type { Bindings } from './types';

const ROOT = process.cwd();
const MIGRATIONS_DIR = path.join(ROOT, 'worker', 'migrations');
const PUBLIC_DIR = path.join(ROOT, 'public');

function createStaticAssetsFetcher(): Fetcher {
  return {
    fetch: async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
      const rel = url.pathname.replace(/^\/+/, '');
      const fullPath = path.join(PUBLIC_DIR, rel);
      try {
        const body = readFileSync(fullPath);
        const contentType = fullPath.endsWith('.json')
          ? 'application/json; charset=utf-8'
          : 'application/octet-stream';
        return new Response(body, { status: 200, headers: { 'content-type': contentType } });
      } catch {
        return new Response('Not Found', { status: 404 });
      }
    },
  } as unknown as Fetcher;
}

test('Worker automatically syncs verified business chunks from ASSETS into an empty D1 database', async () => {
  const proxy = await getPlatformProxy<Bindings>({
    environment: 'development',
    persist: false,
  });

  try {
    const db = proxy.env.DB;
    const migrationFiles = [
      '0001_initial_schema.sql',
      '0002_phase4_relational_data.sql',
      '0003_phase5_r2_media.sql',
      '0004_business_discovery.sql',
      '0005_discovery_intelligence_monitoring.sql',
      '0006_discovery_production_hardening.sql',
    ];
    for (const file of migrationFiles) {
      const sql = readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      const cleaned = sql
        .split(/\r?\n/)
        .filter((line) => !line.trim().startsWith('--'))
        .join('\n');
      const statements = cleaned
        .split(/;\s*(?:\r?\n|$)/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      await db.batch(statements.map((s) => db.prepare(s)));
    }

    const env: Bindings = {
      ...proxy.env,
      DB: db,
      ASSETS: createStaticAssetsFetcher(),
      APP_ENV: 'production',
      APP_URL: 'https://naijapages.com.ng',
      CORS_ORIGINS: 'https://naijapages.com.ng',
    };

    const app = createApp();

    // 1. Fresh D1 reports verifiedCatalog available=true, synced=false, remainingChunks=18, and returns a tiny lean bootstrap payload
    const bootRes = await app.fetch(new Request('https://naijapages.com.ng/api/v1/directory/bootstrap'), env);
    assert.equal(bootRes.status, 200);
    const bootJson = (await bootRes.json()) as {
      ok: boolean;
      data: {
        businesses: unknown[];
        verifiedCatalog: { available: boolean; synced: boolean; total: number; remainingChunks: number };
      };
    };
    assert.equal(bootJson.ok, true);
    assert.equal(bootJson.data.verifiedCatalog.available, true);
    assert.equal(bootJson.data.verifiedCatalog.synced, false);
    assert.equal(bootJson.data.verifiedCatalog.total, 17664);
    assert.equal(bootJson.data.verifiedCatalog.remainingChunks, 18);

    // 2. First sync-step imports chunk-01 (1,000 rows) cleanly into D1
    const step1Res = await app.fetch(
      new Request('https://naijapages.com.ng/api/v1/directory/sync-step', { method: 'POST' }),
      env,
    );
    assert.equal(step1Res.status, 200);
    const step1Json = (await step1Res.json()) as {
      ok: boolean;
      data: { importedChunks: number; importedRows: number; remainingChunks: number; synced: boolean };
    };
    assert.equal(step1Json.ok, true);
    assert.equal(step1Json.data.importedChunks, 1);
    assert.equal(step1Json.data.importedRows, 1000);
    assert.equal(step1Json.data.remainingChunks, 17);
    assert.equal(step1Json.data.synced, false);

    // 3. Second sync-step imports chunk-02 (another 1,000 rows) cleanly and idempotently
    const step2Res = await app.fetch(
      new Request('https://naijapages.com.ng/api/v1/directory/sync-step', { method: 'POST' }),
      env,
    );
    assert.equal(step2Res.status, 200);
    const step2Json = (await step2Res.json()) as {
      ok: boolean;
      data: { importedChunks: number; importedRows: number; remainingChunks: number };
    };
    assert.equal(step2Json.data.importedRows, 1000);
    assert.equal(step2Json.data.remainingChunks, 16);

    // 4. Directory API and dynamic SEO sitemap immediately see the 2,000 newly synced listings in D1
    const listRes = await app.fetch(
      new Request('https://naijapages.com.ng/api/v1/directory/businesses?page=1&pageSize=2'),
      env,
    );
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as {
      data: { items: { id: string }[]; pagination: { total: number } };
    };
    assert.equal(listJson.data.pagination.total, 2000);
    assert.equal(listJson.data.items.length, 2);

    const sitemapRes = await app.fetch(new Request('https://naijapages.com.ng/sitemap.xml'), env);
    assert.equal(sitemapRes.status, 200);
    const sitemapXml = await sitemapRes.text();
    assert.match(sitemapXml, /businesses-1\.xml/);

    const page1Res = await app.fetch(
      new Request('https://naijapages.com.ng/sitemaps/businesses-1.xml'),
      env,
    );
    assert.equal(page1Res.status, 200);
    const page1Xml = await page1Res.text();
    assert.match(page1Xml, /https:\/\/naijapages\.com\.ng\/business\/ngb_/);

    // Upgrade a populated database. A soft removal and an edited seed must
    // both survive the lean bootstrap without scanning the other 1,998 rows.
    const migration = readFileSync(path.join(MIGRATIONS_DIR, '0008_discovery_read_budget.sql'), 'utf8');
    const queries = migration.replace(/^\s*--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
    for (let pass = 0; pass < 2; pass++) await db.batch(queries.map(sql => db.prepare(sql)));
    const ids = (await db.prepare('SELECT id FROM businesses ORDER BY id LIMIT 2').all<{ id: string }>()).results;
    await db.prepare("UPDATE businesses SET status = 'removed' WHERE id = ?").bind(ids[0].id).run();
    await db.prepare('UPDATE businesses SET updated_at = created_at + 1 WHERE id = ?').bind(ids[1].id).run();
    let reads = 0;
    const measured = {
      prepare(query: string) {
        const statement = db.prepare(query);
        if (!query.includes('FROM businesses')) return statement;
        return { async all() {
          const result = await statement.all();
          reads += result.meta.rows_read;
          return result;
        } };
      },
    } as D1Database;
    const delta = await getPublicBootstrap(measured, { excludeUnmodifiedVerifiedDirectory: true });
    assert.deepEqual(delta.removedBusinessIds, [ids[0].id]);
    assert.deepEqual(delta.businesses.map(b => b.id), [ids[1].id]);
    assert.ok(reads > 0 && reads < 20, `Expected indexed lookup, got ${reads} rows`);
  } finally {
    await proxy.dispose();
  }
});
