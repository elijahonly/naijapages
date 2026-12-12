export const OAUTH_POPUP_MESSAGE_TYPE = 'NAIJAPAGES_OAUTH_RESULT' as const;

export interface OAuthPopupResultMessage {
  type: typeof OAUTH_POPUP_MESSAGE_TYPE;
  ok: boolean;
  newUser?: boolean;
  error?: string;
}

export interface GoogleCallbackUrls {
  callbackURL: string;
  newUserCallbackURL: string;
  errorCallbackURL: string;
}

export type ParsedAuthCallback =
  | { kind: 'none'; cleanedSearch: string }
  | { kind: 'reset-password'; token: string | null; cleanedSearch: string }
  | { kind: 'verified'; error: string | null; cleanedSearch: string }
  | { kind: 'google-welcome'; cleanedSearch: string }
  | { kind: 'google-signin'; cleanedSearch: string }
  | { kind: 'oauth-error'; error: string | null; cleanedSearch: string };

const TRANSIENT_AUTH_PARAMS = ['auth', 'token', 'error', 'error_description'] as const;

/**
 * Returns true when the app is running inside a cross-origin/embedded iframe
 * (such as AI Studio preview), where full-page redirects to Google are blocked
 * by Google's X-Frame-Options / frame-ancestors policy.
 */
export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/**
 * Builds canonical same-origin callback URLs for Google OAuth sign-up / sign-in.
 * - Top-level browsers use full-page redirect back to the current page (preserving
 *   non-auth query params and hash routes such as `#/admin`).
 * - Embedded iframes route the popup callback to `/api/auth/popup-complete`, which
 *   returns a minimal HTML page that notifies the opener via same-origin `postMessage`.
 */
export function buildGoogleCallbackUrls(
  origin: string,
  pathname: string,
  search: string,
  hash: string,
  usePopup: boolean,
): GoogleCallbackUrls {
  const safeOrigin = origin.replace(/\/+$/, '');

  if (usePopup) {
    return {
      callbackURL: `${safeOrigin}/api/auth/popup-complete`,
      newUserCallbackURL: `${safeOrigin}/api/auth/popup-complete?newUser=1`,
      errorCallbackURL: `${safeOrigin}/api/auth/popup-complete?auth=oauth-error`,
    };
  }

  const safePath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const safeHash = hash && hash.startsWith('#') ? hash : '';

  const buildReturnUrl = (authTag: string): string => {
    const params = new URLSearchParams(search);
    for (const key of TRANSIENT_AUTH_PARAMS) {
      params.delete(key);
    }
    params.set('auth', authTag);
    const qs = params.toString();
    return `${safeOrigin}${safePath}${qs ? `?${qs}` : ''}${safeHash}`;
  };

  return {
    callbackURL: buildReturnUrl('google-signin'),
    newUserCallbackURL: buildReturnUrl('google-welcome'),
    errorCallbackURL: buildReturnUrl('oauth-error'),
  };
}

/**
 * Maps Better Auth and Google OAuth error codes into clear, actionable copy
 * without exposing raw server internals.
 */
export function describeOAuthError(rawCode?: string | null): string {
  const code = (rawCode || '').trim().toLowerCase();

  switch (code) {
    case 'access_denied':
    case 'popup_closed':
    case 'oauth_cancelled':
      return 'Google sign-in was cancelled. You can try again or continue with email and password.';
    case 'account_not_linked':
      return 'An unverified email/password account already uses this email. Sign in with your email and verify it first, then you can sign in with Google.';
    case "email_doesn't_match":
    case 'email_mismatch':
      return 'That Google account uses a different email address than the one currently signed in.';
    case 'state_mismatch':
    case 'please_restart_the_process':
    case 'invalid_state':
      return 'Your Google sign-in session expired before it completed. Please try again.';
    case 'unable_to_create_user':
    case 'signup_disabled':
      return 'We could not finish creating your account with Google right now. Please try again or sign up with email.';
    case 'email_not_found':
      return 'Your Google account did not share an email address. Please choose another Google account or sign up with email.';
    case 'oauth_code_missing':
    case 'no_code':
    case 'invalid_code':
      return 'Google did not return a valid sign-in code. Please try again.';
    case 'popup_blocked':
      return 'Your browser blocked the Google sign-in window. Please allow popups for this site and try again.';
    case 'banned':
    case 'account_banned':
      return 'This account has been suspended. Please contact support if you think this is a mistake.';
    default:
      return 'Could not complete Google sign-in. Please try again or use email and password.';
  }
}

/**
 * Parses one-time auth callback query parameters from `window.location.search`
 * and returns both the structured action and the scrubbed query string.
 */
export function parseAuthCallbackSearch(search: string): ParsedAuthCallback {
  const params = new URLSearchParams(search);
  const authAction = params.get('auth');
  const token = params.get('token');
  const error = params.get('error');

  if (!authAction && !token && !error) {
    return { kind: 'none', cleanedSearch: params.toString() };
  }

  for (const key of TRANSIENT_AUTH_PARAMS) {
    params.delete(key);
  }
  const cleanedSearch = params.toString();

  if (authAction === 'reset-password') {
    return { kind: 'reset-password', token: token || null, cleanedSearch };
  }
  if (authAction === 'verified') {
    return { kind: 'verified', error: error || null, cleanedSearch };
  }
  if (authAction === 'google-welcome') {
    if (error) return { kind: 'oauth-error', error, cleanedSearch };
    return { kind: 'google-welcome', cleanedSearch };
  }
  if (authAction === 'google-signin') {
    if (error) return { kind: 'oauth-error', error, cleanedSearch };
    return { kind: 'google-signin', cleanedSearch };
  }
  if (authAction === 'oauth-error' || error) {
    return { kind: 'oauth-error', error: error || null, cleanedSearch };
  }

  return { kind: 'none', cleanedSearch };
}

/**
 * Strict same-origin validator for messages sent by `/api/auth/popup-complete`.
 */
export function isValidOAuthPopupMessage(
  eventOrigin: string,
  expectedOrigin: string,
  data: unknown,
): data is OAuthPopupResultMessage {
  if (!eventOrigin || !expectedOrigin || eventOrigin !== expectedOrigin) {
    return false;
  }
  if (!data || typeof data !== 'object') {
    return false;
  }
  const candidate = data as Record<string, unknown>;
  if (candidate.type !== OAUTH_POPUP_MESSAGE_TYPE) {
    return false;
  }
  if (typeof candidate.ok !== 'boolean') {
    return false;
  }
  if (candidate.newUser !== undefined && typeof candidate.newUser !== 'boolean') {
    return false;
  }
  if (candidate.error !== undefined && typeof candidate.error !== 'string') {
    return false;
  }
  return true;
}
