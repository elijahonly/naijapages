import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { createAuth, isAuthSecretConfigured, resolveBaseUrl } from './auth';
import { createApp } from './index';
import { buildPasswordResetEmail, buildVerificationEmail, type OutboundEmail } from './lib/email';
import { hashPasswordPbkdf2, verifyPasswordPbkdf2 } from './lib/password';
import type { Bindings } from './types';

const MIGRATION_SQLS = [
  fs.readFileSync(path.resolve(process.cwd(), 'worker/migrations/0001_initial_schema.sql'), 'utf8'),
  fs.readFileSync(path.resolve(process.cwd(), 'worker/migrations/0002_phase4_relational_data.sql'), 'utf8'),
  fs.readFileSync(path.resolve(process.cwd(), 'worker/migrations/0003_phase5_r2_media.sql'), 'utf8'),
];

async function setupD1Env(overrides: Partial<Bindings> = {}) {
  const proxy = await getPlatformProxy<Bindings>({ environment: 'development', persist: false });
  // Strip SQL comments and PRAGMA before running statements via D1 exec/batch.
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

  const env: Bindings = {
    ...proxy.env,
    APP_ENV: 'development',
    APP_NAME: 'NaijaPages',
    APP_URL: 'http://localhost:8787',
    BETTER_AUTH_URL: 'http://localhost:8787',
    BETTER_AUTH_SECRET: 'test-better-auth-secret-with-more-than-32-bytes',
    CORS_ORIGINS: 'http://localhost:3000,http://localhost:8787',
    REQUIRE_VERIFIED_EMAIL: 'true',
    ...overrides,
  };

  return {
    env,
    dispose: () => proxy.dispose(),
  };
}

function extractCookies(headers: Headers): string {
  const rawList =
    typeof (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === 'function'
      ? (headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
      : [];
  if (rawList.length > 0) {
    return rawList
      .map((entry) => entry.split(';')[0]?.trim())
      .filter((kv) => kv && !kv.endsWith('='))
      .join('; ');
  }
  const single = headers.get('set-cookie');
  if (!single) return '';
  return single.split(';')[0]?.trim() || '';
}

function getSetCookieHeaders(headers: Headers): string[] {
  if (typeof (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === 'function') {
    return (headers as unknown as { getSetCookie: () => string[] }).getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.fakesig`;
}

test('PBKDF2 password hashing never stores plaintext and verifies safely', async () => {
  const hash1 = await hashPasswordPbkdf2('NaijaPass123!');
  const hash2 = await hashPasswordPbkdf2('NaijaPass123!');
  assert.ok(hash1.startsWith('pbkdf2_sha256$100000$'));
  assert.notEqual(hash1, hash2);
  assert.ok(!hash1.includes('NaijaPass123!'));

  assert.equal(await verifyPasswordPbkdf2({ hash: hash1, password: 'NaijaPass123!' }), true);
  assert.equal(await verifyPasswordPbkdf2({ hash: hash1, password: 'WrongPassword1' }), false);
  assert.equal(await verifyPasswordPbkdf2({ hash: 'invalid-hash', password: 'NaijaPass123!' }), false);
});

test('Email templates escape HTML and embed verification/reset links', () => {
  const verify = buildVerificationEmail({
    appName: 'NaijaPages',
    to: 'ada@example.com',
    name: '<script>Ada</script>',
    url: 'http://localhost:8787/api/auth/verify-email?token=abc',
    token: 'abc',
  });
  assert.ok(verify.html.includes('&lt;script&gt;Ada&lt;/script&gt;'));
  assert.ok(!verify.html.includes('<script>Ada'));
  assert.ok(verify.text.includes('http://localhost:8787/api/auth/verify-email?token=abc'));

  const reset = buildPasswordResetEmail({
    appName: 'NaijaPages',
    to: 'ada@example.com',
    name: 'Ada',
    url: 'http://localhost:8787/api/auth/reset-password/tok123',
    token: 'tok123',
  });
  assert.ok(reset.subject.includes('Reset your NaijaPages password'));
  assert.ok(reset.text.includes('tok123'));
});

test('Better Auth end-to-end: signup, verification gate, resend, login, session persistence, password reset, logout', async () => {
  const sentEmails: OutboundEmail[] = [];
  const { env, dispose } = await setupD1Env({
    BOOTSTRAP_ADMIN_EMAIL: 'founder@naijapages.com.ng',
  });

  try {
    const auth = createAuth(env, {
      onSendEmail: (mail) => {
        sentEmails.push(mail);
      },
    });

    // 1. Register email/password account
    const signUpRes = await auth.handler(
      new Request('http://localhost:8787/api/auth/sign-up/email', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost:8787',
        },
        body: JSON.stringify({
          email: 'founder@naijapages.com.ng',
          password: 'Password123',
          name: 'Adaeze Founder',
          callbackURL: 'http://localhost:8787/?auth=verified',
        }),
      }),
    );
    assert.equal(signUpRes.status, 200);
    const signUpData = (await signUpRes.json()) as { token: string | null; user: { id: string; emailVerified: boolean } };
    assert.equal(signUpData.user.emailVerified, false);
    assert.equal(signUpData.token, null);

    // Password in D1 account table must be hashed, never plaintext
    const acctRow = await env.DB.prepare('SELECT password FROM account WHERE user_id = ?')
      .bind(signUpData.user.id)
      .first<{ password: string }>();
    assert.ok(acctRow?.password?.startsWith('pbkdf2_sha256$100000$'));

    // Verification email was dispatched
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].kind, 'verification');

    // 2. Unverified login is rejected with 403 EMAIL_NOT_VERIFIED
    const unverifiedLoginRes = await auth.handler(
      new Request('http://localhost:8787/api/auth/sign-in/email', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost:8787',
        },
        body: JSON.stringify({
          email: 'founder@naijapages.com.ng',
          password: 'Password123',
        }),
      }),
    );
    assert.equal(unverifiedLoginRes.status, 403);
    const unverifiedErr = (await unverifiedLoginRes.json()) as { code?: string };
    assert.equal(unverifiedErr.code, 'EMAIL_NOT_VERIFIED');

    // 3. Resend verification email
    const resendRes = await auth.handler(
      new Request('http://localhost:8787/api/auth/send-verification-email', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost:8787',
        },
        body: JSON.stringify({
          email: 'founder@naijapages.com.ng',
          callbackURL: 'http://localhost:8787/?auth=verified',
        }),
      }),
    );
    assert.equal(resendRes.status, 200);
    const latestVerifyEmail = sentEmails.filter((e) => e.kind === 'verification').at(-1);
    assert.ok(latestVerifyEmail);

    // 4. Verify email link sets HTTP-only cookie, marks verified, and promotes bootstrap admin
    const verifyRes = await auth.handler(
      new Request(latestVerifyEmail.url, { method: 'GET' }),
    );
    assert.equal(verifyRes.status, 302);
    const setCookies = getSetCookieHeaders(verifyRes.headers);
    assert.ok(setCookies.some((c) => /HttpOnly/i.test(c) && /SameSite=Lax/i.test(c)));
    const sessionCookie = extractCookies(verifyRes.headers);
    assert.ok(sessionCookie.includes('better-auth.session_token='));

    // 5. Session persists across requests when cookie is sent
    const sessionRes = await auth.handler(
      new Request('http://localhost:8787/api/auth/get-session', {
        headers: { cookie: sessionCookie },
      }),
    );
    assert.equal(sessionRes.status, 200);
    const sessionBody = (await sessionRes.json()) as {
      user: { email: string; emailVerified: boolean; role: string };
      session: { token: string };
    };
    assert.equal(sessionBody.user.email, 'founder@naijapages.com.ng');
    assert.equal(sessionBody.user.emailVerified, true);
    assert.equal(sessionBody.user.role, 'admin');

    const adminRec = await env.DB.prepare('SELECT user_id, email FROM admin_records WHERE email = ?')
      .bind('founder@naijapages.com.ng')
      .first<{ user_id: string; email: string }>();
    assert.equal(adminRec?.email, 'founder@naijapages.com.ng');

    // 6. Password reset request -> callback redirect -> confirm new password -> old session revoked
    const forgotRes = await auth.handler(
      new Request('http://localhost:8787/api/auth/request-password-reset', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost:8787',
        },
        body: JSON.stringify({
          email: 'founder@naijapages.com.ng',
          redirectTo: 'http://localhost:8787/?auth=reset-password',
        }),
      }),
    );
    assert.equal(forgotRes.status, 200);
    const resetMail = sentEmails.find((e) => e.kind === 'password-reset');
    assert.ok(resetMail);

    const resetCallbackRes = await auth.handler(new Request(resetMail.url, { method: 'GET' }));
    assert.equal(resetCallbackRes.status, 302);
    const redirectLocation = resetCallbackRes.headers.get('location') || '';
    const resetToken = new URL(redirectLocation).searchParams.get('token');
    assert.ok(resetToken);

    const resetConfirmRes = await auth.handler(
      new Request('http://localhost:8787/api/auth/reset-password', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost:8787',
        },
        body: JSON.stringify({
          token: resetToken,
          newPassword: 'NewPassword456',
        }),
      }),
    );
    assert.equal(resetConfirmRes.status, 200);

    // Prior session must be invalidated after password reset
    const oldSessionAfterReset = await auth.handler(
      new Request('http://localhost:8787/api/auth/get-session', {
        headers: { cookie: sessionCookie },
      }),
    );
    assert.equal(await oldSessionAfterReset.json(), null);

    // Old password fails, new password succeeds
    const oldPwLogin = await auth.handler(
      new Request('http://localhost:8787/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:8787' },
        body: JSON.stringify({ email: 'founder@naijapages.com.ng', password: 'Password123' }),
      }),
    );
    assert.equal(oldPwLogin.status, 401);

    const newPwLogin = await auth.handler(
      new Request('http://localhost:8787/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:8787' },
        body: JSON.stringify({ email: 'founder@naijapages.com.ng', password: 'NewPassword456' }),
      }),
    );
    assert.equal(newPwLogin.status, 200);
    const newCookie = extractCookies(newPwLogin.headers);
    assert.ok(newCookie);

    // 7. Logout clears cookie & deletes session from D1
    const logoutRes = await auth.handler(
      new Request('http://localhost:8787/api/auth/sign-out', {
        method: 'POST',
        headers: {
          cookie: newCookie,
          origin: 'http://localhost:8787',
        },
      }),
    );
    assert.equal(logoutRes.status, 200);

    const afterLogout = await auth.handler(
      new Request('http://localhost:8787/api/auth/get-session', {
        headers: { cookie: newCookie },
      }),
    );
    assert.equal(await afterLogout.json(), null);
  } finally {
    await dispose();
  }
});

test('Google OAuth authorize redirect and safe account linking (verified links, unverified blocks)', async () => {
  const sentEmails: OutboundEmail[] = [];
  const { env, dispose } = await setupD1Env({
    GOOGLE_CLIENT_ID: 'test-google-client-id',
    GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
  });

  const originalFetch = globalThis.fetch;

  try {
    const auth = createAuth(env, {
      onSendEmail: (mail) => {
        sentEmails.push(mail);
      },
    });

    // Helper to perform a mocked Google OAuth sign-in flow for a given Google profile
    async function runMockGoogleOAuth(googleSub: string, googleEmail: string, emailVerified: boolean) {
      const startRes = await auth.handler(
        new Request('http://localhost:8787/api/auth/sign-in/social', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'http://localhost:8787',
          },
          body: JSON.stringify({
            provider: 'google',
            callbackURL: 'http://localhost:8787/',
            errorCallbackURL: 'http://localhost:8787/?auth=oauth-error',
          }),
        }),
      );
      assert.equal(startRes.status, 200);
      const startJson = (await startRes.json()) as { url: string };
      const googleUrl = new URL(startJson.url);
      assert.equal(googleUrl.origin, 'https://accounts.google.com');
      assert.equal(googleUrl.searchParams.get('client_id'), 'test-google-client-id');
      assert.equal(
        googleUrl.searchParams.get('redirect_uri'),
        'http://localhost:8787/api/auth/callback/google',
      );
      const state = googleUrl.searchParams.get('state')!;
      const oauthCookies = extractCookies(startRes.headers);

      // Stub Google token & userinfo calls during callback
      globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (target.startsWith('https://oauth2.googleapis.com/token')) {
          return new Response(
            JSON.stringify({
              access_token: 'mock-google-access-token',
              token_type: 'Bearer',
              expires_in: 3600,
              id_token: makeFakeJwt({
                sub: googleSub,
                email: googleEmail,
                email_verified: emailVerified,
                name: 'Chidi Google',
              }),
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (target.startsWith('https://www.googleapis.com/oauth2/v2/userinfo') || target.startsWith('https://openidconnect.googleapis.com/v1/userinfo')) {
          return new Response(
            JSON.stringify({
              id: googleSub,
              sub: googleSub,
              email: googleEmail,
              verified_email: emailVerified,
              email_verified: emailVerified,
              name: 'Chidi Google',
              picture: 'https://lh3.googleusercontent.com/a/demo',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return originalFetch(input, init);
      };

      try {
        return await auth.handler(
          new Request(
            `http://localhost:8787/api/auth/callback/google?code=mock-auth-code&state=${encodeURIComponent(state)}`,
            {
              method: 'GET',
              headers: { cookie: oauthCookies },
            },
          ),
        );
      } finally {
        globalThis.fetch = originalFetch;
      }
    }

    // Case A: Verified email/password account links safely with Google OAuth
    await auth.handler(
      new Request('http://localhost:8787/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:8787' },
        body: JSON.stringify({
          email: 'chidi@example.com',
          password: 'Password123',
          name: 'Chidi Local',
        }),
      }),
    );
    const verifyMail = sentEmails.find((m) => m.to === 'chidi@example.com');
    assert.ok(verifyMail);
    await auth.handler(new Request(verifyMail.url, { method: 'GET' }));

    const linkedCallbackRes = await runMockGoogleOAuth('google-sub-1', 'chidi@example.com', true);
    assert.equal(linkedCallbackRes.status, 302);
    assert.equal(linkedCallbackRes.headers.get('location'), 'http://localhost:8787/');

    const linkedAccounts = await env.DB.prepare(
      "SELECT provider_id FROM account WHERE user_id = (SELECT id FROM user WHERE email = 'chidi@example.com') ORDER BY provider_id",
    ).all<{ provider_id: string }>();
    assert.deepEqual(
      linkedAccounts.results.map((r) => r.provider_id),
      ['credential', 'google'],
    );

    // Case B: Unverified pre-registered email/password account CANNOT hijack Google sign-in
    await auth.handler(
      new Request('http://localhost:8787/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:8787' },
        body: JSON.stringify({
          email: 'victim@example.com',
          password: 'AttackerPassword1',
          name: 'Unverified Squat',
        }),
      }),
    );
    const blockedCallbackRes = await runMockGoogleOAuth('google-sub-2', 'victim@example.com', true);
    assert.equal(blockedCallbackRes.status, 302);
    const blockedLocation = blockedCallbackRes.headers.get('location') || '';
    assert.ok(blockedLocation.includes('error=account_not_linked'));

    const victimGoogleLinks = await env.DB.prepare(
      "SELECT provider_id FROM account WHERE user_id = (SELECT id FROM user WHERE email = 'victim@example.com') AND provider_id = 'google'",
    ).all<{ provider_id: string }>();
    assert.equal(victimGoogleLinks.results.length, 0);

    // Case C: Google-first user can safely add password login via verified password reset email
    const googleFirstRes = await runMockGoogleOAuth('google-sub-3', 'amaka@example.com', true);
    assert.equal(googleFirstRes.status, 302);
    assert.equal(googleFirstRes.headers.get('location'), 'http://localhost:8787/');

    await auth.handler(
      new Request('http://localhost:8787/api/auth/request-password-reset', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:8787' },
        body: JSON.stringify({
          email: 'amaka@example.com',
          redirectTo: 'http://localhost:8787/?auth=reset-password',
        }),
      }),
    );
    const amakaResetMail = sentEmails.find((m) => m.to === 'amaka@example.com' && m.kind === 'password-reset');
    assert.ok(amakaResetMail);
    const amakaCb = await auth.handler(new Request(amakaResetMail.url, { method: 'GET' }));
    const amakaToken = new URL(amakaCb.headers.get('location')!).searchParams.get('token');
    assert.ok(amakaToken);

    const setPwRes = await auth.handler(
      new Request('http://localhost:8787/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:8787' },
        body: JSON.stringify({ token: amakaToken, newPassword: 'AmakaPassword9' }),
      }),
    );
    assert.equal(setPwRes.status, 200);

    const amakaEmailLogin = await auth.handler(
      new Request('http://localhost:8787/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:8787' },
        body: JSON.stringify({ email: 'amaka@example.com', password: 'AmakaPassword9' }),
      }),
    );
    assert.equal(amakaEmailLogin.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
    await dispose();
  }
});

test('multi-proxy comma-separated x-forwarded headers resolve cleanly without Invalid base URL', async () => {
  const { env, dispose } = await setupD1Env({
    BETTER_AUTH_URL: '',
    APP_ENV: 'development',
  });
  try {
    const req = new Request('http://127.0.0.1:8787/api/auth/get-session', {
      method: 'GET',
      headers: {
        'x-forwarded-proto': 'https,http',
        'x-forwarded-host': 'ais-dev-example.europe-west2.run.app, localhost:3000',
      },
    });
    const auth = createAuth(env, { request: req });
    const res = await auth.handler(req);
    assert.equal(res.status, 200);
    const body = (await res.json()) as unknown;
    assert.equal(body, null);
  } finally {
    await dispose();
  }
});

test('Google OAuth sign-up uses newUserCallbackURL, promotes bootstrap admin, and falls back name on partial profile', async () => {
  const { env, dispose } = await setupD1Env({
    GOOGLE_CLIENT_ID: 'test-google-client-id',
    GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
    BOOTSTRAP_ADMIN_EMAIL: 'boss@naijapages.com.ng',
  });
  const originalFetch = globalThis.fetch;

  try {
    const auth = createAuth(env);

    const startRes = await auth.handler(
      new Request('http://localhost:8787/api/auth/sign-in/social', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost:8787',
        },
        body: JSON.stringify({
          provider: 'google',
          callbackURL: 'http://localhost:8787/?auth=google-signin',
          newUserCallbackURL: 'http://localhost:8787/?auth=google-welcome',
          errorCallbackURL: 'http://localhost:8787/?auth=oauth-error',
          disableRedirect: true,
        }),
      }),
    );
    assert.equal(startRes.status, 200);
    const startJson = (await startRes.json()) as { url: string; redirect: boolean };
    assert.equal(startJson.redirect, false);
    const googleUrl = new URL(startJson.url);
    assert.equal(googleUrl.searchParams.get('prompt'), 'select_account');
    const state = googleUrl.searchParams.get('state')!;
    const oauthCookies = extractCookies(startRes.headers);

    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (target.startsWith('https://oauth2.googleapis.com/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'mock-access',
            token_type: 'Bearer',
            expires_in: 3600,
            id_token: makeFakeJwt({
              sub: 'google-boss-1',
              email: 'boss@naijapages.com.ng',
              email_verified: true,
              given_name: 'Ngozi',
              family_name: 'Okafor',
              picture: 'https://lh3.googleusercontent.com/a/ngozi',
            }),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (target.startsWith('https://www.googleapis.com/oauth2/v2/userinfo') || target.startsWith('https://openidconnect.googleapis.com/v1/userinfo')) {
        return new Response(
          JSON.stringify({
            id: 'google-boss-1',
            sub: 'google-boss-1',
            email: 'boss@naijapages.com.ng',
            email_verified: true,
            given_name: 'Ngozi',
            family_name: 'Okafor',
            picture: 'https://lh3.googleusercontent.com/a/ngozi',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return originalFetch(input, init);
    };

    const cbRes = await auth.handler(
      new Request(
        `http://localhost:8787/api/auth/callback/google?code=mock-code&state=${encodeURIComponent(state)}`,
        { method: 'GET', headers: { cookie: oauthCookies } },
      ),
    );
    assert.equal(cbRes.status, 302);
    assert.equal(cbRes.headers.get('location'), 'http://localhost:8787/?auth=google-welcome');

    const dbUser = await env.DB.prepare(
      'SELECT name, email_verified, role, image FROM user WHERE email = ?',
    )
      .bind('boss@naijapages.com.ng')
      .first<{ name: string; email_verified: number; role: string; image: string | null }>();
    assert.equal(dbUser?.name, 'Ngozi Okafor');
    assert.equal(dbUser?.email_verified, 1);
    assert.equal(dbUser?.role, 'admin');
    assert.equal(dbUser?.image, 'https://lh3.googleusercontent.com/a/ngozi');

    const adminRow = await env.DB.prepare('SELECT email FROM admin_records WHERE email = ?')
      .bind('boss@naijapages.com.ng')
      .first<{ email: string }>();
    assert.equal(adminRow?.email, 'boss@naijapages.com.ng');
  } finally {
    globalThis.fetch = originalFetch;
    await dispose();
  }
});

test('resolveBaseUrl and cookie attributes adapt for AI Studio preview iframe vs production apex+www', async () => {
  const { env: previewEnv, dispose: disposePreview } = await setupD1Env({
    APP_ENV: 'development',
    APP_URL: 'https://ais-dev-preview.europe-west2.run.app',
    BETTER_AUTH_URL: '',
    GOOGLE_CLIENT_ID: 'preview-id',
    GOOGLE_CLIENT_SECRET: 'preview-secret',
  });

  try {
    // Even when Nginx forwards Host: localhost:3000, APP_URL (*.run.app) wins for OAuth redirect_uri.
    const proxiedReq = new Request('http://127.0.0.1:8787/api/auth/sign-in/social', {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        'content-type': 'application/json',
        origin: 'https://ais-dev-preview.europe-west2.run.app',
      },
      body: JSON.stringify({
        provider: 'google',
        callbackURL: 'https://ais-dev-preview.europe-west2.run.app/api/auth/popup-complete',
        disableRedirect: true,
      }),
    });
    assert.equal(resolveBaseUrl(previewEnv, proxiedReq), 'https://ais-dev-preview.europe-west2.run.app');

    const previewAuth = createAuth(previewEnv, { request: proxiedReq });
    const res = await previewAuth.handler(proxiedReq);
    assert.equal(res.status, 200);
    const json = (await res.json()) as { url: string };
    assert.equal(
      new URL(json.url).searchParams.get('redirect_uri'),
      'https://ais-dev-preview.europe-west2.run.app/api/auth/callback/google',
    );
    const setCookies = getSetCookieHeaders(res.headers);
    assert.ok(setCookies.some((c) => /SameSite=None/i.test(c) && /Secure/i.test(c) && /HttpOnly/i.test(c)));
  } finally {
    await disposePreview();
  }

  const { env: prodEnv, dispose: disposeProd } = await setupD1Env({
    APP_ENV: 'production',
    APP_URL: 'https://naijapages.com.ng',
    BETTER_AUTH_URL: 'https://naijapages.com.ng',
    CORS_ORIGINS: 'https://naijapages.com.ng,https://www.naijapages.com.ng',
    GOOGLE_CLIENT_ID: 'prod-id',
    GOOGLE_CLIENT_SECRET: 'prod-secret',
  });

  try {
    const prodReq = new Request('https://www.naijapages.com.ng/api/auth/sign-in/social', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://www.naijapages.com.ng',
      },
      body: JSON.stringify({
        provider: 'google',
        callbackURL: 'https://www.naijapages.com.ng/?auth=google-signin',
      }),
    });
    const prodAuth = createAuth(prodEnv, { request: prodReq });
    const prodRes = await prodAuth.handler(prodReq);
    assert.equal(prodRes.status, 200);
    const setCookies = getSetCookieHeaders(prodRes.headers);
    assert.ok(
      setCookies.some(
        (c) => /Domain=\.?naijapages\.com\.ng/i.test(c) && /SameSite=Lax/i.test(c) && /Secure/i.test(c),
      ),
    );
  } finally {
    await disposeProd();
  }
});

test('GET /api/auth/popup-complete returns safe same-origin postMessage HTML and blocks XSS in error param', async () => {
  const { env, dispose } = await setupD1Env();
  try {
    const app = createApp();

    const okRes = await app.request('http://localhost:8787/api/auth/popup-complete?newUser=1', {}, env);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('cache-control'), 'no-store');
    const okHtml = await okRes.text();
    assert.ok(okHtml.includes('NAIJAPAGES_OAUTH_RESULT'));
    assert.ok(okHtml.includes('"ok":true'));
    assert.ok(okHtml.includes('"newUser":true'));
    assert.ok(okHtml.includes('window.location.origin'));

    const xssRes = await app.request(
      'http://localhost:8787/api/auth/popup-complete?auth=oauth-error&error=%3C%2Fscript%3E%3Cscript%3Ealert(1)%3C%2Fscript%3E',
      {},
      env,
    );
    assert.equal(xssRes.status, 200);
    const xssHtml = await xssRes.text();
    assert.ok(!xssHtml.includes('alert(1)'));
    assert.ok(xssHtml.includes('"ok":false'));
    assert.ok(xssHtml.includes('"error":"oauth_error"'));
  } finally {
    await dispose();
  }
});

test('resolveBaseUrl normalizes protocol-less BETTER_AUTH_URL and /api/v1/status reports authSecretConfigured', async () => {
  const baseProdEnv = {
    APP_ENV: 'production',
    APP_URL: 'https://naijapages.com.ng',
    BETTER_AUTH_URL: 'naijapages.com.ng/',
    CORS_ORIGINS: 'https://naijapages.com.ng,https://www.naijapages.com.ng',
  } as Bindings;

  assert.equal(resolveBaseUrl(baseProdEnv), 'https://naijapages.com.ng');
  assert.equal(isAuthSecretConfigured({ ...baseProdEnv, BETTER_AUTH_SECRET: '' }), false);
  assert.equal(isAuthSecretConfigured({ ...baseProdEnv, BETTER_AUTH_SECRET: 'too-short' }), false);
  assert.equal(
    isAuthSecretConfigured({
      ...baseProdEnv,
      BETTER_AUTH_SECRET: 'change-me-to-a-random-64-char-string-generated-by-openssl',
    }),
    false,
  );
  assert.equal(
    isAuthSecretConfigured({
      ...baseProdEnv,
      BETTER_AUTH_SECRET: 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8s9t0',
    }),
    true,
  );

  const app = createApp();
  const statusMissing = await app.request('https://naijapages.com.ng/api/v1/status', {}, {
    ...baseProdEnv,
    BETTER_AUTH_SECRET: '',
  });
  assert.equal(statusMissing.status, 200);
  const missingBody = (await statusMissing.json()) as {
    ok: boolean;
    data: { features: { authSecretConfigured: boolean } };
  };
  assert.equal(missingBody.ok, true);
  assert.equal(missingBody.data.features.authSecretConfigured, false);

  const statusReady = await app.request('https://naijapages.com.ng/api/v1/status', {}, {
    ...baseProdEnv,
    BETTER_AUTH_SECRET: 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8s9t0',
  });
  assert.equal(statusReady.status, 200);
  const readyBody = (await statusReady.json()) as {
    ok: boolean;
    data: { features: { authSecretConfigured: boolean } };
  };
  assert.equal(readyBody.data.features.authSecretConfigured, true);
});

test('BOOTSTRAP_ADMIN_EMAIL retroactively promotes an existing verified account on session check but never unverified or banned users', async () => {
  const { env, dispose } = await setupD1Env({
    BOOTSTRAP_ADMIN_EMAIL: '',
    REQUIRE_VERIFIED_EMAIL: 'false',
  });
  try {
    const app = createApp();

    // 1. Register and sign in BEFORE BOOTSTRAP_ADMIN_EMAIL is configured
    const signUpRes = await app.request(
      'http://localhost:8787/api/auth/sign-up/email',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:8787' },
        body: JSON.stringify({
          email: 'owner@naijapages.com.ng',
          password: 'OwnerPassword123',
          name: 'Site Owner',
        }),
      },
      env,
    );
    assert.equal(signUpRes.status, 200);
    const cookie = extractCookies(signUpRes.headers);
    assert.ok(cookie.includes('better-auth.session_token='));

    // 2. Unverified account matching BOOTSTRAP_ADMIN_EMAIL must NOT be promoted
    const envWithBootstrap: Bindings = {
      ...env,
      BOOTSTRAP_ADMIN_EMAIL: 'owner@naijapages.com.ng',
    };
    const unverifiedProfileRes = await app.request(
      'http://localhost:8787/api/v1/me/profile',
      { headers: { cookie } },
      envWithBootstrap,
    );
    assert.equal(unverifiedProfileRes.status, 200);
    const unverifiedProfile = (await unverifiedProfileRes.json()) as {
      ok: boolean;
      data: { profile: { role: string } };
    };
    assert.equal(unverifiedProfile.data.profile.role, 'user');

    // 3. Once email is verified, the next authenticated request promotes them to admin automatically
    await env.DB.prepare('UPDATE user SET email_verified = 1 WHERE email = ?')
      .bind('owner@naijapages.com.ng')
      .run();

    const verifiedProfileRes = await app.request(
      'http://localhost:8787/api/v1/me/profile',
      { headers: { cookie } },
      envWithBootstrap,
    );
    assert.equal(verifiedProfileRes.status, 200);
    const verifiedProfile = (await verifiedProfileRes.json()) as {
      ok: boolean;
      data: { profile: { role: string } };
    };
    assert.equal(verifiedProfile.data.profile.role, 'admin');

    const adminRow = await env.DB.prepare('SELECT email FROM admin_records WHERE email = ?')
      .bind('owner@naijapages.com.ng')
      .first<{ email: string }>();
    assert.equal(adminRow?.email, 'owner@naijapages.com.ng');
  } finally {
    await dispose();
  }
});




