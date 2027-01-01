import { Hono } from 'hono';
import { createAuth, isAuthSecretConfigured } from '../auth';
import { previewSiteKey, verifyAuthChallenge } from '../lib/turnstile';
import { checkRateLimit } from '../lib/kv';
import { jsonError, jsonOk } from '../lib/response';
import type { AppEnv } from '../types';

export const authRoutes = new Hono<AppEnv>();

const RATE_LIMITED_POST_PATHS = new Set([
  '/api/auth/sign-in/email',
  '/api/auth/sign-up/email',
  '/api/auth/sign-in/social',
  '/api/auth/request-password-reset',
  '/api/auth/send-verification-email',
  '/api/auth/reset-password',
]);

const SAFE_OAUTH_ERROR_RE = /^[a-z0-9_' -]{1,64}$/i;
const EMAIL_REQUIRED = new Set([
  '/api/auth/sign-up/email', '/api/auth/request-password-reset', '/api/auth/send-verification-email',
]);

function sanitizeOAuthErrorCode(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !SAFE_OAUTH_ERROR_RE.test(trimmed)) return 'oauth_error';
  return trimmed;
}

authRoutes.get('/providers', (c) => {
  c.header('Cache-Control', 'no-store');
  return jsonOk(c, {
    emailPassword: isAuthSecretConfigured(c.env),
    ...(c.env.APP_ENV === 'preview' && {
      emailDelivery: Boolean(c.env.RESEND_API_KEY?.trim()),
      turnstileSiteKey: previewSiteKey(c.env),
    }),
    google: Boolean(c.env.GOOGLE_CLIENT_ID?.trim() && c.env.GOOGLE_CLIENT_SECRET?.trim()),
    requireVerifiedEmail: c.env.REQUIRE_VERIFIED_EMAIL !== 'false',
  });
});

/**
 * Lightweight same-origin HTML landing page for popup-based Google OAuth (used when
 * the app is embedded inside an iframe, e.g. preview environments). Communicates only
 * a non-sensitive completion status back to `window.opener` and closes itself.
 */
authRoutes.get('/popup-complete', (c) => {
  const authTag = c.req.query('auth');
  const rawError = c.req.query('error');
  const hasError = authTag === 'oauth-error' || Boolean(rawError);
  const errorCode = hasError ? sanitizeOAuthErrorCode(rawError) || 'oauth_error' : undefined;
  const newUser = !hasError && c.req.query('newUser') === '1';

  const payload = {
    type: 'NAIJAPAGES_OAUTH_RESULT',
    ok: !hasError,
    newUser,
    ...(errorCode ? { error: errorCode } : {}),
  };

  const fallbackPath = hasError
    ? `/?auth=oauth-error${errorCode ? `&error=${encodeURIComponent(errorCode)}` : ''}`
    : newUser
      ? '/?auth=google-welcome'
      : '/?auth=google-signin';

  // Escape `<` so serialized JSON can never break out of the inline script tag.
  const serializedPayload = JSON.stringify(payload).replace(/</g, '\\u003c');
  const serializedFallback = JSON.stringify(fallbackPath).replace(/</g, '\\u003c');

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Completing sign-in | NaijaPages</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; background: #f8fafc; color: #0f172a; }
      main { text-align: center; padding: 1.5rem; max-width: 24rem; }
      p { margin: 0.5rem 0 0; font-size: 0.9rem; color: #475569; }
    </style>
  </head>
  <body>
    <main>
      <strong>${hasError ? 'Could not complete sign-in' : 'Sign-in complete'}</strong>
      <p>You can close this window if it does not close automatically.</p>
    </main>
    <script>
      (function () {
        var payload = ${serializedPayload};
        var fallback = ${serializedFallback};
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(payload, window.location.origin);
            window.close();
            return;
          }
        } catch (_) {}
        window.location.replace(fallback);
      })();
    </script>
  </body>
</html>`;

  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.html(html, 200);
});

authRoutes.all('/*', async (c) => {
  const path = c.req.path.replace(/\/+$/, '');
  const preview = c.env.APP_ENV === 'preview';
  if (preview && !isAuthSecretConfigured(c.env)) {
    return c.json({ code: 'AUTH_BACKEND_UNAVAILABLE', message: 'Preview sign-in needs a signing secret.' }, 503);
  }
  if (c.req.method === 'POST' && RATE_LIMITED_POST_PATHS.has(path)) {
    const ip =
      c.req.header('cf-connecting-ip') ||
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown';
    const rl = await checkRateLimit(c.env.RATE_LIMIT_KV, `auth:${path}:${ip}`, 20, 60);
    c.header('X-RateLimit-Remaining', String(rl.remaining));
    c.header('X-RateLimit-Reset', String(rl.resetAt));
    if (!rl.allowed) {
      return jsonError(c, 429, 'TOO_MANY_REQUESTS', 'Too many authentication attempts. Please wait a minute and try again.');
    }
    if (preview && EMAIL_REQUIRED.has(path) && !c.env.RESEND_API_KEY?.trim()) {
      return c.json({ code: 'EMAIL_UNAVAILABLE', message: 'Email delivery is not configured on this Preview.' }, 503);
    }
    if (preview && (c.env.TURNSTILE_SITE_KEY?.trim() || c.env.TURNSTILE_SECRET_KEY?.trim())) {
      if (!previewSiteKey(c.env)) {
        return c.json({ code: 'CHALLENGE_UNAVAILABLE', message: 'Preview verification setup is incomplete.' }, 503);
      }
      if (!await verifyAuthChallenge(c.env, c.req.header('X-Turnstile-Token'))) {
        return c.json({ code: 'CHALLENGE_FAILED', message: 'Verification failed. Please try again.' }, 403);
      }
    }
  }

  const auth = createAuth(c.env, { request: c.req.raw });
  return auth.handler(c.req.raw);
});
