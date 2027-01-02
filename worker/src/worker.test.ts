import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './index';
import { createAuth } from './auth';
import { verifyAuthChallenge } from './lib/turnstile';
import { sendTransactionalEmail, buildVerificationEmail } from './lib/email';
import previewScheduler from './previewMarketScheduler';
import { previewRetryAt } from './services/market/previewQuota';
import { checkRateLimit, resetMemoryRateLimitStore } from './lib/kv';
import { normalizeMediaKey } from './lib/r2';
import { parseAllowedOrigins } from './middleware/cors';
import type { Bindings } from './types';

function createMockDb(options?: { tableCount?: number; fail?: boolean }): D1Database {
  const tableCount = options?.tableCount ?? 18;
  return {
    prepare(query: string) {
      return {
        bind() {
          return this;
        },
        async first<T = unknown>() {
          if (options?.fail) {
            throw new Error('D1 unavailable');
          }
          if (query.includes('sqlite_master')) {
            return { count: tableCount } as T;
          }
          if (query.includes('FROM media_objects')) {
            return null as T;
          }
          return { ok: 1 } as T;
        },
        async all() {
          return { results: [], success: true, meta: {} };
        },
        async run() {
          return { results: [], success: true, meta: {} };
        },
        async raw() {
          return [];
        },
      } as unknown as D1PreparedStatement;
    },
    async dump() {
      return new ArrayBuffer(0);
    },
    async batch() {
      return [];
    },
    async exec() {
      return { count: 0, duration: 0 };
    },
  } as unknown as D1Database;
}

function createMockBucket(objects: Record<string, { body: string; contentType: string }> = {}): R2Bucket {
  return {
    async list() {
      return { objects: [], truncated: false, delimitedPrefixes: [] };
    },
    async get(key: string) {
      const entry = objects[key];
      if (!entry) return null;
      return {
        key,
        httpEtag: '"test-etag"',
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(entry.body));
            controller.close();
          },
        }),
        writeHttpMetadata(headers: Headers) {
          headers.set('content-type', entry.contentType);
        },
      };
    },
  } as unknown as R2Bucket;
}

function createMockKv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
  } as unknown as KVNamespace;
}

function createTestBindings(overrides: Partial<Bindings> = {}): Bindings {
  return {
    DB: createMockDb(),
    MEDIA_BUCKET: createMockBucket({
      'logos/demo.txt': { body: 'naijapages-media', contentType: 'text/plain' },
    }),
    RATE_LIMIT_KV: createMockKv(),
    APP_ENV: 'development',
    APP_NAME: 'NaijaPages',
    APP_URL: 'http://localhost:8787',
    CORS_ORIGINS: 'http://localhost:3000,http://127.0.0.1:8787',
    REQUIRE_VERIFIED_EMAIL: 'true',
    R2_PUBLIC_BASE_URL: '',
    ...overrides,
  };
}

test('Preview scheduler only checks development D1 on the configured schedule and honours pause switches', async () => {
  const tick = { cron: '*/5 * * * *' } as ScheduledController;
  const PREVIEW_DB = createMockDb();
  const prepare = PREVIEW_DB.prepare;
  const queries: string[] = [];
  PREVIEW_DB.prepare = (sql: string) => {
    queries.push(sql);
    return prepare(sql);
  };
  assert.equal('fetch' in previewScheduler, false);
  await assert.rejects(previewScheduler.scheduled(tick, {} as never), /PREVIEW_DB/);
  await previewScheduler.scheduled({ ...tick, cron: '0 1 * * *' }, { PREVIEW_DB });
  await previewScheduler.scheduled(tick, { PREVIEW_DB, MARKET_WATCH_ENABLED: 'false' });
  await previewScheduler.scheduled(tick, { PREVIEW_DB, MARKET_WATCH_DRY_RUN: 'true' });
  assert.equal(queries.length, 0);
  await previewScheduler.scheduled(tick, { PREVIEW_DB });
  assert.equal(queries.length, 1);
  assert.match(queries[0], /market_sources.*global_paused.*lease_until.*next_run/);
});

test('Preview scheduler and visitor checks share a D1 quota pause that expires at midnight UTC', async () => {
  const tick = { cron: '*/5 * * * *' } as ScheduledController;
  const PREVIEW_KV = createMockKv();
  let tries = 0;
  const PREVIEW_DB = { prepare() {
    tries++;
    throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row write limit.");
  } } as unknown as D1Database;
  await previewScheduler.scheduled(tick, { PREVIEW_DB, PREVIEW_KV });
  const until = await previewRetryAt(PREVIEW_KV);
  assert.ok(until && until > Date.now());
  assert.equal(new Date(until).toISOString().slice(11), '00:00:00.000Z');
  assert.equal(await previewRetryAt(PREVIEW_KV, until), undefined);
  await previewScheduler.scheduled(tick, { PREVIEW_DB, PREVIEW_KV });
  assert.equal(tries, 1);
  const env = createTestBindings({ APP_ENV: 'preview', RATE_LIMIT_KV: PREVIEW_KV,
    MARKET_WATCH_ENABLED: 'true', MARKET_WATCH_DRY_RUN: 'false' });
  env.DB.batch = async () => [{ results: [] }, { results: [] }] as never;
  const response = await createApp().request('https://preview.example/api/v1/marketplace/links?view=grid', {}, env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.retryAt, until);
  const broken = { prepare() { throw new Error('invalid schema'); } } as unknown as D1Database;
  await assert.rejects(previewScheduler.scheduled(tick, { PREVIEW_DB: broken, PREVIEW_KV: createMockKv() }), /invalid schema/);
});

test('Preview requires a signing secret and does not claim to send mail when unconfigured', async () => {
  const app = createApp();
  const env = createTestBindings({ APP_ENV: 'preview', APP_URL: 'https://preview.example' });
  const request = (path: string) => app.request(env.APP_URL + '/api/auth/' + path, { method: 'POST' }, env);
  assert.throws(() => createAuth(env), /BETTER_AUTH_SECRET/);
  assert.equal((await request('sign-in/email')).status, 503);
  env.BETTER_AUTH_SECRET = crypto.randomUUID();
  const res = await app.request(env.APP_URL + '/api/auth/providers', {}, env);
  assert.deepEqual((await res.json()).data, {
    emailPassword: true, emailDelivery: false, turnstileSiteKey: null, google: false, requireVerifiedEmail: true,
  });
  for (const route of ['sign-up/email','send-verification-email','request-password-reset']) {
    const response = await request(route);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, 'EMAIL_UNAVAILABLE');
  }
  await assert.rejects(sendTransactionalEmail(env, buildVerificationEmail({
    appName: 'Preview', to: 'test@example.invalid', url: 'https://preview.example/verify', token: 'test',
  })), /RESEND_API_KEY/);
});

test('Preview Turnstile checks both keys, single-use tokens, hostname and action', async () => {
  const app = createApp();
  const env = createTestBindings({
    APP_ENV: 'preview', APP_URL: 'https://preview.example', BETTER_AUTH_SECRET: crypto.randomUUID(),
    TURNSTILE_SECRET_KEY: 'private-test-value', RESEND_API_KEY: 'test',
  });
  const request = (path: string) => app.request(env.APP_URL + '/api/auth/' + path, { method: 'POST' }, env);
  assert.equal((await request('sign-in/email')).status, 503);
  env.TURNSTILE_SITE_KEY = 'public-test-value';
  const providers = await (await app.request(env.APP_URL + '/api/auth/providers', {}, env)).json();
  assert.equal(providers.data.turnstileSiteKey, env.TURNSTILE_SITE_KEY);
  assert.equal(JSON.stringify(providers).includes(env.TURNSTILE_SECRET_KEY), false);
  for (const path of ['sign-in/email', 'sign-in/email/', 'sign-in/social', 'sign-up/email', 'send-verification-email', 'request-password-reset', 'reset-password']) {
    assert.equal((await request(path)).status, 403);
  }
  const verify = (hostname: string, action: string, success: boolean) =>
    verifyAuthChallenge(env, 'example', async (url, init) => {
      assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
      assert.equal(init?.method, 'POST');
      assert.equal((init?.body as URLSearchParams).get('response'), 'example');
      return Response.json({ success, hostname, action });
    });
  assert.equal(await verify('preview.example', 'auth', true), true);
  assert.equal(await verify('other.example', 'auth', true), false);
  assert.equal(await verify('preview.example', 'other', true), false);
  assert.equal(await verify('preview.example', 'auth', false), false);
  assert.equal(await verifyAuthChallenge(env, 'example', async () => { throw Error('offline'); }), false);
});

test('normalizeMediaKey rejects traversal and accepts safe nested keys', () => {
  assert.equal(normalizeMediaKey('businesses/123/logo.webp'), 'businesses/123/logo.webp');
  assert.equal(normalizeMediaKey('/logos/demo.png'), 'logos/demo.png');
  assert.equal(normalizeMediaKey('../etc/passwd'), null);
  assert.equal(normalizeMediaKey('businesses//logo.png'), null);
  assert.equal(normalizeMediaKey(''), null);
});

test('parseAllowedOrigins splits and trims comma-separated origins', () => {
  assert.deepEqual(
    parseAllowedOrigins('http://localhost:3000, https://naijapages.com.ng , '),
    ['http://localhost:3000', 'https://naijapages.com.ng'],
  );
  assert.deepEqual(parseAllowedOrigins(undefined), []);
});

test('checkRateLimit enforces maxRequests within fixed KV window', async () => {
  const kv = createMockKv();
  const first = await checkRateLimit(kv, '127.0.0.1', 2, 60);
  const second = await checkRateLimit(kv, '127.0.0.1', 2, 60);
  const third = await checkRateLimit(kv, '127.0.0.1', 2, 60);

  assert.equal(first.allowed, true);
  assert.equal(first.remaining, 1);
  assert.equal(second.allowed, true);
  assert.equal(second.remaining, 0);
  assert.equal(third.allowed, false);
  assert.equal(third.remaining, 0);
});

test('GET /api/health returns service status and security headers', async () => {
  const app = createApp();
  const res = await app.request('http://localhost:8787/api/health', {}, createTestBindings());
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('x-request-id'));
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');

  const json = (await res.json()) as { ok: boolean; data: { service: string; status: string } };
  assert.equal(json.ok, true);
  assert.equal(json.data.service, 'naijapages-worker');
  assert.equal(json.data.status, 'ok');
});

test('GET /api/health/bindings reports healthy D1, R2, and KV bindings', async () => {
  const app = createApp();
  const res = await app.request(
    'http://localhost:8787/api/health/bindings',
    {},
    createTestBindings(),
  );
  assert.equal(res.status, 200);

  const json = (await res.json()) as {
    ok: boolean;
    data: {
      healthy: boolean;
      bindings: {
        d1: { connected: boolean; schemaReady: boolean; tableCount: number };
        r2: { connected: boolean };
        kv: { configured: boolean; connected: boolean };
      };
    };
  };
  assert.equal(json.ok, true);
  assert.equal(json.data.healthy, true);
  assert.equal(json.data.bindings.d1.connected, true);
  assert.equal(json.data.bindings.d1.schemaReady, true);
  assert.equal(json.data.bindings.d1.tableCount, 18);
  assert.equal(json.data.bindings.r2.connected, true);
  assert.equal(json.data.bindings.kv.configured, true);
  assert.equal(json.data.bindings.kv.connected, true);
});

test('GET /api/health/bindings returns 503 when D1 check fails', async () => {
  const app = createApp();
  const res = await app.request(
    'http://localhost:8787/api/health/bindings',
    {},
    createTestBindings({ DB: createMockDb({ fail: true }) }),
  );
  assert.equal(res.status, 503);
  const json = (await res.json()) as { data: { healthy: boolean } };
  assert.equal(json.data.healthy, false);
});

test('Health check reports the UTC reset after a D1 quota error without echoing provider details', async () => {
  const DB = { prepare() { throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Provider details."); } } as unknown as D1Database;
  const res = await createApp().request('http://localhost:8787/api/health/bindings', {}, createTestBindings({ DB }));
  assert.equal(res.status, 503);
  const d1 = (await res.json() as any).data.bindings.d1;
  assert.equal(d1.error, 'D1 daily row limit reached');
  assert.match(d1.retryAt, /T00:00:00.000Z$/);
  assert.equal(res.headers.get('Retry-After'), new Date(d1.retryAt).toUTCString());
});

test('GET /api/v1/status, /api/auth/providers, and legacy v1/auth stubs respond cleanly', async () => {
  const app = createApp();
  const env = createTestBindings();

  const statusRes = await app.request('http://localhost:8787/api/v1/status', {}, env);
  assert.equal(statusRes.status, 200);
  const statusJson = (await statusRes.json()) as {
    data: { phase: string; authMigrated: boolean; dataMigrated: boolean; storageMigrated: boolean };
  };
  assert.equal(statusJson.data.phase, 'phase-5-r2-migrated');
  assert.equal(statusJson.data.authMigrated, true);
  assert.equal(statusJson.data.dataMigrated, true);
  assert.equal(statusJson.data.storageMigrated, true);

  const providersRes = await app.request('http://localhost:8787/api/auth/providers', {}, env);
  assert.equal(providersRes.status, 200);
  const providersJson = (await providersRes.json()) as {
    data: { emailPassword: boolean; google: boolean; requireVerifiedEmail: boolean };
  };
  assert.equal(providersJson.data.emailPassword, true);
  assert.equal(providersJson.data.google, false);
  assert.equal(providersJson.data.requireVerifiedEmail, true);

  const authStubRes = await app.request('http://localhost:8787/api/v1/auth/session', {}, env);
  assert.equal(authStubRes.status, 404);
  const authStubJson = (await authStubRes.json()) as { ok: boolean; error: { code: string } };
  assert.equal(authStubJson.ok, false);
  assert.equal(authStubJson.error.code, 'MOVED_TO_BETTER_AUTH');

  const categoriesRes = await app.request('http://localhost:8787/api/v1/directory/categories', {}, env);
  assert.equal(categoriesRes.status, 200);

  const missingRes = await app.request('http://localhost:8787/api/nonexistent', {}, env);
  assert.equal(missingRes.status, 404);
});

test('GET /api/media serves valid R2 objects and rejects bad keys', async () => {
  const app = createApp();
  const env = createTestBindings();

  const okRes = await app.request('http://localhost:8787/api/media/logos/demo.txt', {}, env);
  assert.equal(okRes.status, 200);
  assert.equal(await okRes.text(), 'naijapages-media');
  assert.equal(okRes.headers.get('etag'), '"test-etag"');

  const missingRes = await app.request('http://localhost:8787/api/media/logos/missing.png', {}, env);
  assert.equal(missingRes.status, 404);

  const badRes = await app.request('http://localhost:8787/api/media/bad..key.png', {}, env);
  assert.equal(badRes.status, 400);
});

test('CORS allows configured origins and omits disallowed origins', async () => {
  const app = createApp();
  const env = createTestBindings();

  const allowedRes = await app.request(
    'http://localhost:8787/api/health',
    { headers: { Origin: 'http://localhost:3000' } },
    env,
  );
  assert.equal(allowedRes.headers.get('access-control-allow-origin'), 'http://localhost:3000');

  const blockedRes = await app.request(
    'http://localhost:8787/api/health',
    { headers: { Origin: 'https://evil.example.com' } },
    env,
  );
  assert.equal(blockedRes.headers.get('access-control-allow-origin'), null);
});

test('checkRateLimit enforces maxRequests via bounded memory fallback when KV is unbound', async () => {
  resetMemoryRateLimitStore();
  const first = await checkRateLimit(undefined, '203.0.113.10', 2, 60);
  const second = await checkRateLimit(undefined, '203.0.113.10', 2, 60);
  const third = await checkRateLimit(undefined, '203.0.113.10', 2, 60);

  assert.equal(first.allowed, true);
  assert.equal(first.remaining, 1);
  assert.equal(second.allowed, true);
  assert.equal(second.remaining, 0);
  assert.equal(third.allowed, false);
  assert.equal(third.remaining, 0);
  resetMemoryRateLimitStore();
});

test('GET /api/health/bindings reports memory-fallback mode when RATE_LIMIT_KV is unbound', async () => {
  const app = createApp();
  const res = await app.request(
    'http://localhost:8787/api/health/bindings',
    {},
    createTestBindings({ RATE_LIMIT_KV: undefined }),
  );
  assert.equal(res.status, 200);

  const json = (await res.json()) as {
    ok: boolean;
    data: {
      healthy: boolean;
      bindings: {
        kv: { configured: boolean; connected: boolean; mode: string };
      };
    };
  };
  assert.equal(json.ok, true);
  assert.equal(json.data.healthy, true);
  assert.equal(json.data.bindings.kv.configured, false);
  assert.equal(json.data.bindings.kv.connected, false);
  assert.equal(json.data.bindings.kv.mode, 'memory-fallback');
});

test('Production CORS allows production origins and rejects localhost origins', async () => {
  const app = createApp();
  const prodEnv = createTestBindings({
    APP_ENV: 'production',
    APP_URL: 'https://naijapages.com.ng',
    CORS_ORIGINS: 'https://naijapages.com.ng,https://www.naijapages.com.ng',
  });

  const allowedRes = await app.request(
    'https://naijapages.com.ng/api/health',
    { headers: { Origin: 'https://naijapages.com.ng' } },
    prodEnv,
  );
  assert.equal(allowedRes.headers.get('access-control-allow-origin'), 'https://naijapages.com.ng');

  const blockedLocalhostRes = await app.request(
    'https://naijapages.com.ng/api/health',
    { headers: { Origin: 'http://localhost:3000' } },
    prodEnv,
  );
  assert.equal(blockedLocalhostRes.headers.get('access-control-allow-origin'), null);
});

test('createAuth rejects missing, short, or placeholder BETTER_AUTH_SECRET in production', () => {
  const baseProdEnv = createTestBindings({
    APP_ENV: 'production',
    APP_URL: 'https://naijapages.com.ng',
    CORS_ORIGINS: 'https://naijapages.com.ng,https://www.naijapages.com.ng',
  });

  assert.throws(
    () => createAuth({ ...baseProdEnv, BETTER_AUTH_SECRET: undefined }),
    /BETTER_AUTH_SECRET must be set/,
  );
  assert.throws(
    () => createAuth({ ...baseProdEnv, BETTER_AUTH_SECRET: 'too-short-secret' }),
    /BETTER_AUTH_SECRET must be set/,
  );
  assert.throws(
    () => createAuth({ ...baseProdEnv, BETTER_AUTH_SECRET: 'change-me-to-a-32-character-secret-value' }),
    /BETTER_AUTH_SECRET must be set/,
  );
  assert.doesNotThrow(() =>
    createAuth({
      ...baseProdEnv,
      BETTER_AUTH_SECRET: 'prod_9f8e7d6c5b4a3210fedcba9876543210abcdef123456',
    }),
  );
});
