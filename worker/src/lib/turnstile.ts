import type { Bindings } from '../types';

export function previewSiteKey(env: Bindings) {
  if (env.APP_ENV !== 'preview' || !env.TURNSTILE_SECRET_KEY?.trim()) return null;
  return env.TURNSTILE_SITE_KEY?.trim() || null;
}

export async function verifyAuthChallenge(env: Bindings, token: string | undefined, send = fetch) {
  if (!previewSiteKey(env) || !token || token.length > 2048) return false;
  try {
    const hostname = new URL(env.APP_URL).hostname;
    const response = await send('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY!.trim(), response: token }),
      signal: AbortSignal.timeout(6000),
      redirect: 'error',
    });
    if (!response.ok) return false;
    const result = await response.json<{ success?: boolean; hostname?: string; action?: string }>();
    return result.success === true && result.hostname === hostname && result.action === 'auth';
  } catch {
    return false;
  }
}
