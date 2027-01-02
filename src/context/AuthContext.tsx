import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ACCOUNT_BANNED_EVENT, AUTH_EXPIRED_EVENT } from '../lib/apiClient';
import { authClient, fetchAuthProviders } from '../lib/authClient';
import { challengeOptions } from '../lib/turnstile';
import { REQUIRE_VERIFIED_EMAIL } from '../lib/config';
import { AuthServiceError, logError } from '../lib/errors';
import {
  buildGoogleCallbackUrls,
  describeOAuthError,
  isEmbeddedIframe,
  isValidOAuthPopupMessage,
  parseAuthCallbackSearch,
} from '../lib/oauthFlow';
import { cleanEmail, cleanText } from '../lib/security';
import {
  fetchMyProfile,
  removeMyAvatar,
  ServerUserProfile,
  updateMyAvatar,
  updateMyProfile,
} from '../services/profile';

export const AUTH_TOAST_EVENT = 'naijapages:auth-toast';

function emitAuthToast(message: string) {
  if (typeof window === 'undefined' || !message) return;
  window.dispatchEvent(new CustomEvent<{ message: string }>(AUTH_TOAST_EVENT, { detail: { message } }));
}

export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  role?: 'user' | 'admin';
}

export interface UserProfile {
  id: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  createdAt: string;
}

export interface BanInfo {
  reason?: string;
}

export type AuthModalMode = 'signin' | 'signup' | 'forgot' | 'reset' | 'verify' | 'banned';

interface BetterAuthUserPayload {
  id: string;
  email: string;
  name?: string | null;
  image?: string | null;
  emailVerified?: boolean;
  role?: string | null;
  banned?: boolean | null;
  banReason?: string | null;
  createdAt?: string | Date;
}

interface AuthContextType {
  currentUser: AuthUser | null;
  userProfile: UserProfile | null;
  loading: boolean;

  isAdmin: boolean;
  ban: BanInfo | null;
  emailVerified: boolean;
  /** Signed in, not suspended, and (if required) email verified. */
  canPost: boolean;
  /** Email remembered in memory only while waiting for verification in the current session. */
  pendingVerificationEmail: string | null;
  /** Password reset token parsed from a verified email link. */
  resetToken: string | null;
  /** Whether the backend currently has Google OAuth credentials configured (`null` while checking). */
  googleAuthAvailable: boolean | null;
  emailDeliveryAvailable: boolean;

  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, pass: string) => Promise<void>;
  signUpWithEmail: (email: string, pass: string, name?: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  confirmPasswordReset: (newPassword: string, token?: string) => Promise<void>;
  resendVerification: (emailOverride?: string) => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  refreshRoles: () => Promise<void>;
  updateProfileName: (displayName: string) => Promise<void>;
  updateAvatar: (file: File) => Promise<string>;
  removeAvatar: () => Promise<void>;
  logout: () => Promise<void>;

  isAuthModalOpen: boolean;
  authModalMode: AuthModalMode;
  authNotice: string | null;
  openAuthModal: (mode?: AuthModalMode, notice?: string) => void;
  closeAuthModal: () => void;

  /**
   * Gate for member-only actions. Returns true if the user may proceed;
   * otherwise opens the right prompt (sign in / verify email / suspended).
   */
  requireMember: (what: string) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function toAuthUser(raw: BetterAuthUserPayload): AuthUser {
  const safePhoto =
    raw.image && (raw.image.startsWith('https://') || raw.image.startsWith('/api/media/'))
      ? raw.image.slice(0, 2000)
      : null;
  const fallbackName = raw.email ? raw.email.split('@')[0] : 'Naija Explorer';
  return {
    uid: raw.id,
    email: raw.email || null,
    displayName: cleanText(raw.name || fallbackName, 100) || null,
    photoURL: safePhoto,
    emailVerified: Boolean(raw.emailVerified),
    role: raw.role === 'admin' ? 'admin' : 'user',
  };
}

function toUserProfile(raw: BetterAuthUserPayload): UserProfile {
  const authUser = toAuthUser(raw);
  const created =
    raw.createdAt instanceof Date
      ? raw.createdAt.toISOString()
      : typeof raw.createdAt === 'string' && raw.createdAt
        ? raw.createdAt
        : new Date().toISOString();
  return {
    id: authUser.uid,
    email: authUser.email || '',
    displayName: authUser.displayName || 'Naija Explorer',
    photoURL: authUser.photoURL || '',
    createdAt: created,
  };
}

function toAuthServiceError(err: { code?: string; message?: string; status?: number } | null | undefined): AuthServiceError {
  if (!err) return new AuthServiceError('UNKNOWN_ERROR', 'Something went wrong. Please try again.');
  const code = err.code || (err.status === 429 ? 'TOO_MANY_REQUESTS' : err.status && err.status >= 500 ? 'AUTH_BACKEND_UNAVAILABLE' : 'AUTH_ERROR');
  return new AuthServiceError(code, err.message, err.status);
}

function buildCallbackUrl(params: Record<string, string>): string {
  if (typeof window === 'undefined') return 'http://localhost:3000/';
  const url = new URL(window.location.origin + '/');
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [ban, setBan] = useState<BanInfo | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [emailDeliveryAvailable, setEmailDeliveryAvailable] = useState(true);
  const [turnstileKey, setTurnstileKey] = useState<string | null>(null);
  const [googleAuthAvailable, setGoogleAuthAvailable] = useState<boolean | null>(null);

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('signin');
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const seq = useRef(0);
  const currentUserRef = useRef<AuthUser | null>(null);
  currentUserRef.current = currentUser;
  const popupCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let active = true;
    void fetchAuthProviders()
      .then((providers) => {
        if (!active) return;
        setGoogleAuthAvailable(Boolean(providers.google));
        setEmailDeliveryAvailable(providers.emailDelivery !== false);
        setTurnstileKey(providers.turnstileSiteKey ?? null);
      })
      .catch(() => {
        if (active) setGoogleAuthAvailable(null);
      });
    return () => {
      active = false;
      popupCleanupRef.current?.();
      popupCleanupRef.current = null;
    };
  }, []);

  const applyServerProfile = useCallback((profile: ServerUserProfile) => {
    const safePhoto =
      profile.photoURL &&
      (profile.photoURL.startsWith('https://') || profile.photoURL.startsWith('/api/media/'))
        ? profile.photoURL.slice(0, 2000)
        : null;
    const mapped: AuthUser = {
      uid: profile.id,
      email: profile.email || null,
      displayName: cleanText(profile.displayName, 100) || null,
      photoURL: safePhoto,
      emailVerified: Boolean(profile.emailVerified),
      role: profile.role === 'admin' ? 'admin' : 'user',
    };
    setCurrentUser(mapped);
    setUserProfile({
      id: profile.id,
      email: profile.email,
      displayName: profile.displayName,
      photoURL: safePhoto || '',
      createdAt: profile.createdAt,
    });
    setIsAdmin(profile.role === 'admin' && !profile.banned);
    setBan(profile.banned ? { reason: profile.banReason || undefined } : null);
    setEmailVerified(Boolean(profile.emailVerified));
    if (profile.emailVerified) {
      setPendingVerificationEmail(null);
    }
    return mapped;
  }, []);

  const applySessionPayload = useCallback((rawUser: BetterAuthUserPayload | null | undefined) => {
    if (!rawUser) {
      setCurrentUser(null);
      setUserProfile(null);
      setIsAdmin(false);
      setBan(null);
      setEmailVerified(false);
      return null;
    }
    const mapped = toAuthUser(rawUser);
    setCurrentUser(mapped);
    setUserProfile(toUserProfile(rawUser));
    setIsAdmin(rawUser.role === 'admin' && !rawUser.banned);
    setBan(rawUser.banned ? { reason: rawUser.banReason || undefined } : null);
    setEmailVerified(Boolean(rawUser.emailVerified));
    if (rawUser.emailVerified) {
      setPendingVerificationEmail(null);
    }
    return mapped;
  }, []);

  const syncSessionFromServer = useCallback(
    async (disableCookieCache = false): Promise<AuthUser | null> => {
      const mine = ++seq.current;
      try {
        const res = await authClient.getSession(
          disableCookieCache ? { query: { disableCookieCache: true } } : undefined,
        );
        if (mine !== seq.current) return null;
        if (res.error) {
          applySessionPayload(null);
          return null;
        }
        const sessionUser = (res.data as { user?: BetterAuthUserPayload } | null)?.user;
        if (!sessionUser) {
          return applySessionPayload(null);
        }
        const fallbackMapped = applySessionPayload(sessionUser);
        // Hydrate authoritative D1 profile row (role, banReason, avatar, displayName).
        try {
          const profile = await fetchMyProfile();
          if (mine !== seq.current) return null;
          return applyServerProfile(profile);
        } catch {
          return fallbackMapped;
        }
      } catch {
        // Worker unreachable in pure-Vite preview mode: leave unauthenticated without throwing.
        if (mine !== seq.current) return null;
        return applySessionPayload(null);
      } finally {
        if (mine === seq.current) {
          setLoading(false);
        }
      }
    },
    [applyServerProfile, applySessionPayload],
  );

  // Restore HTTP-only cookie session on mount & handle email/OAuth redirect query params.
  useEffect(() => {
    let cancelled = false;

    const handleInitialState = async () => {
      let alreadySynced = false;

      if (typeof window !== 'undefined') {
        const parsed = parseAuthCallbackSearch(window.location.search);

        if (parsed.kind !== 'none') {
          // Clean one-time auth callback parameters from the address bar immediately.
          const cleanedUrl =
            window.location.pathname +
            (parsed.cleanedSearch ? `?${parsed.cleanedSearch}` : '') +
            window.location.hash;
          window.history.replaceState({}, document.title, cleanedUrl);

          if (parsed.kind === 'reset-password') {
            if (parsed.token) {
              setResetToken(parsed.token);
              setAuthModalMode('reset');
              setAuthNotice(null);
            } else {
              setResetToken(null);
              setAuthModalMode('forgot');
              setAuthNotice('That password reset link is invalid or has expired. Request a new one below.');
            }
            setIsAuthModalOpen(true);
          } else if (parsed.kind === 'verified') {
            if (parsed.error) {
              setAuthModalMode('verify');
              setAuthNotice('That verification link is invalid or expired. Request a fresh link below.');
              setIsAuthModalOpen(true);
            } else {
              alreadySynced = true;
              const verifiedUser = await syncSessionFromServer(true);
              if (cancelled) return;
              if (!verifiedUser) {
                setAuthModalMode('signin');
                setAuthNotice('Your email is verified. Sign in below to list businesses, post ads, and write reviews.');
                setIsAuthModalOpen(true);
              } else {
                emitAuthToast('Email verified! Your NaijaPages account is ready.');
              }
            }
          } else if (parsed.kind === 'google-welcome' || parsed.kind === 'google-signin') {
            alreadySynced = true;
            const signedInUser = await syncSessionFromServer(true);
            if (cancelled) return;
            if (signedInUser) {
              setIsAuthModalOpen(false);
              setAuthNotice(null);
              const firstName = signedInUser.displayName?.split(/\s+/)[0] || '';
              emitAuthToast(
                parsed.kind === 'google-welcome'
                  ? firstName
                    ? `Welcome to NaijaPages, ${firstName}! Your account is ready.`
                    : 'Welcome to NaijaPages! Your account is ready.'
                  : firstName
                    ? `Welcome back, ${firstName}.`
                    : 'Signed in with Google.',
              );
            }
          } else if (parsed.kind === 'oauth-error') {
            setAuthModalMode('signin');
            setAuthNotice(describeOAuthError(parsed.error));
            setIsAuthModalOpen(true);
          }
        }
      }

      if (!cancelled && !alreadySynced) {
        await syncSessionFromServer(false);
      }
    };

    void handleInitialState();
    return () => {
      cancelled = true;
    };
  }, [syncSessionFromServer]);

  const openAuthModal = useCallback((mode: AuthModalMode = 'signin', notice?: string) => {
    setAuthModalMode(mode);
    setAuthNotice(notice ?? null);
    setIsAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setIsAuthModalOpen(false);
    setAuthNotice(null);
  }, []);

  // Gracefully recover when an authenticated request returns 401 (expired session) or 403 ACCOUNT_BANNED.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let handlingExpired = false;

    const onAuthExpired = () => {
      if (handlingExpired) return;
      const hadUser = Boolean(currentUserRef.current);
      handlingExpired = true;
      void syncSessionFromServer(true)
        .then((user) => {
          if (!user && hadUser) {
            openAuthModal('signin', 'Your session expired. Please sign in again to continue.');
          }
        })
        .finally(() => {
          handlingExpired = false;
        });
    };

    const onAccountBanned = () => {
      void syncSessionFromServer(true).then(() => {
        openAuthModal('banned');
      });
    };

    window.addEventListener(AUTH_EXPIRED_EVENT, onAuthExpired);
    window.addEventListener(ACCOUNT_BANNED_EVENT, onAccountBanned);
    return () => {
      window.removeEventListener(AUTH_EXPIRED_EVENT, onAuthExpired);
      window.removeEventListener(ACCOUNT_BANNED_EVENT, onAccountBanned);
    };
  }, [syncSessionFromServer, openAuthModal]);

  const signInWithGoogle = async () => {
    try {
      const providers = await fetchAuthProviders();
      setGoogleAuthAvailable(Boolean(providers.google));
      if (!providers.google) {
        throw new AuthServiceError(
          'GOOGLE_OAUTH_NOT_CONFIGURED',
          'Google sign-in is not available right now. Please continue with email and password below.',
        );
      }
    } catch (err) {
      if (err instanceof AuthServiceError) throw err;
      throw new AuthServiceError('AUTH_BACKEND_UNAVAILABLE', 'Authentication server is unavailable.');
    }

    const usePopup = isEmbeddedIframe();
    const { callbackURL, newUserCallbackURL, errorCallbackURL } =
      typeof window !== 'undefined'
        ? buildGoogleCallbackUrls(
            window.location.origin,
            window.location.pathname,
            window.location.search,
            window.location.hash,
            usePopup,
          )
        : {
            callbackURL: '/',
            newUserCallbackURL: '/?auth=google-welcome',
            errorCallbackURL: '/?auth=oauth-error',
          };

    const fetchOptions = await challengeOptions(turnstileKey);
    let res;
    try {
      res = await authClient.signIn.social({
        fetchOptions,
        provider: 'google',
        callbackURL,
        newUserCallbackURL,
        errorCallbackURL,
        disableRedirect: usePopup,
      });
    } catch (err) {
      logError('google sign in', err);
      throw new AuthServiceError('AUTH_BACKEND_UNAVAILABLE', 'Authentication server is unavailable.');
    }

    if (res.error) {
      throw toAuthServiceError(res.error);
    }

    if (!usePopup) {
      // Top-level browser flow: Better Auth redirects the page to Google's authorization URL.
      return;
    }

    const authorizeUrl = (res.data as { url?: string } | null)?.url;
    if (!authorizeUrl) {
      throw new AuthServiceError('OAUTH_FAILED', 'Could not start Google sign-in. Please try again.');
    }

    // Embedded iframe preview flow: open Google's authorize URL directly in a popup and wait for
    // the same-origin `/api/auth/popup-complete` postMessage (or popup close).
    const width = 520;
    const height = 640;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
    const popup = window.open(
      authorizeUrl,
      'naijapages_google_oauth',
      `popup=yes,width=${width},height=${height},left=${left},top=${top},noopener=no`,
    );

    if (!popup) {
      throw new AuthServiceError(
        'POPUP_BLOCKED',
        'Your browser blocked the Google sign-in window. Please allow popups for this site and try again.',
      );
    }

    const expectedOrigin = window.location.origin;

    await new Promise<void>((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        window.removeEventListener('message', onMessage);
        window.clearInterval(pollTimer);
        window.clearTimeout(timeoutTimer);
        if (popupCleanupRef.current === cleanup) {
          popupCleanupRef.current = null;
        }
      };

      const finishOk = async (isNewUser: boolean) => {
        if (settled) return;
        settled = true;
        cleanup();
        const user = await syncSessionFromServer(true);
        if (user) {
          setIsAuthModalOpen(false);
          setAuthNotice(null);
          const firstName = user.displayName?.split(/\s+/)[0] || '';
          emitAuthToast(
            isNewUser
              ? firstName
                ? `Welcome to NaijaPages, ${firstName}! Your account is ready.`
                : 'Welcome to NaijaPages! Your account is ready.'
              : firstName
                ? `Welcome back, ${firstName}.`
                : 'Signed in with Google.',
          );
          resolve();
        } else {
          reject(
            new AuthServiceError(
              'OAUTH_FAILED',
              'Google sign-in finished, but your browser blocked the session cookie. Try opening the app in its own tab.',
            ),
          );
        }
      };

      const finishErr = (code: string, message?: string) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new AuthServiceError(code, message || describeOAuthError(code)));
      };

      const onMessage = (event: MessageEvent) => {
        if (event.source && event.source !== popup) return;
        if (!isValidOAuthPopupMessage(event.origin, expectedOrigin, event.data)) return;
        if (event.data.ok) {
          void finishOk(Boolean(event.data.newUser));
        } else {
          finishErr(event.data.error || 'OAUTH_FAILED', describeOAuthError(event.data.error));
        }
      };

      const pollTimer = window.setInterval(() => {
        if (!popup.closed) return;
        // User closed the popup or COOP severed window.opener — re-check session once before reporting cancellation.
        window.clearInterval(pollTimer);
        void syncSessionFromServer(true).then((user) => {
          if (settled) return;
          if (user) {
            settled = true;
            cleanup();
            setIsAuthModalOpen(false);
            setAuthNotice(null);
            emitAuthToast('Signed in with Google.');
            resolve();
          } else {
            finishErr('POPUP_CLOSED', describeOAuthError('popup_closed'));
          }
        });
      }, 450);

      const timeoutTimer = window.setTimeout(() => {
        try {
          if (!popup.closed) popup.close();
        } catch {
          // ignore
        }
        finishErr('OAUTH_FAILED', 'Google sign-in timed out. Please try again.');
      }, 180_000);

      popupCleanupRef.current?.();
      popupCleanupRef.current = cleanup;
      window.addEventListener('message', onMessage);
    });
  };

  const signInWithEmail = async (email: string, pass: string) => {
    const cleaned = cleanEmail(email);
    if (!cleaned) {
      throw new AuthServiceError('INVALID_EMAIL', 'Please enter a valid email address.');
    }
    const fetchOptions = await challengeOptions(turnstileKey);
    let res;
    try {
      res = await authClient.signIn.email({
        fetchOptions,
        email: cleaned,
        password: pass,
      });
    } catch (err) {
      logError('email sign in', err);
      throw new AuthServiceError('AUTH_BACKEND_UNAVAILABLE', 'Authentication server is unavailable.');
    }

    if (res.error) {
      if (res.error.code === 'EMAIL_NOT_VERIFIED') {
        setPendingVerificationEmail(cleaned);
        setAuthModalMode('verify');
        setAuthNotice('Your email is not verified yet. Check your inbox or click resend below.');
        setIsAuthModalOpen(true);
        return;
      }
      throw toAuthServiceError(res.error);
    }

    const user = await syncSessionFromServer(true);
    if (user && !user.emailVerified && REQUIRE_VERIFIED_EMAIL) {
      setPendingVerificationEmail(cleaned);
      setAuthModalMode('verify');
      setAuthNotice('Please verify your email address to unlock posting and reviews.');
      return;
    }

    setIsAuthModalOpen(false);
    setAuthNotice(null);
  };

  const signUpWithEmail = async (email: string, pass: string, name?: string) => {
    const cleaned = cleanEmail(email);
    if (!cleaned) {
      throw new AuthServiceError('INVALID_EMAIL', 'Please enter a valid email address.');
    }
    const cleanName = cleanText(name ?? '', 100) || cleaned.split('@')[0] || 'Naija Explorer';

    const fetchOptions = await challengeOptions(turnstileKey);
    let res;
    try {
      res = await authClient.signUp.email({
        fetchOptions,
        email: cleaned,
        password: pass,
        name: cleanName,
        callbackURL: buildCallbackUrl({ auth: 'verified' }),
      });
    } catch (err) {
      logError('email sign up', err);
      throw new AuthServiceError('AUTH_BACKEND_UNAVAILABLE', 'Authentication server is unavailable.');
    }

    if (res.error) {
      throw toAuthServiceError(res.error);
    }

    setPendingVerificationEmail(cleaned);
    await syncSessionFromServer(true);
    setAuthModalMode('verify');
    setAuthNotice(null);
  };

  const resetPassword = async (email: string) => {
    const cleaned = cleanEmail(email);
    if (!cleaned) {
      throw new AuthServiceError('INVALID_EMAIL', 'Please enter a valid email address.');
    }
    const fetchOptions = await challengeOptions(turnstileKey);
    let res;
    try {
      res = await authClient.requestPasswordReset({
        fetchOptions,
        email: cleaned,
        redirectTo: buildCallbackUrl({ auth: 'reset-password' }),
      });
    } catch (err) {
      logError('password reset request', err);
      throw new AuthServiceError('AUTH_BACKEND_UNAVAILABLE', 'Authentication server is unavailable.');
    }
    if (res.error) {
      throw toAuthServiceError(res.error);
    }
  };

  const confirmPasswordReset = async (newPassword: string, tokenOverride?: string) => {
    const token = tokenOverride || resetToken;
    if (!token) {
      throw new AuthServiceError('INVALID_TOKEN', 'Missing password reset token.');
    }
    const fetchOptions = await challengeOptions(turnstileKey);
    let res;
    try {
      res = await authClient.resetPassword({
        fetchOptions,
        newPassword,
        token,
      });
    } catch (err) {
      logError('password reset confirm', err);
      throw new AuthServiceError('AUTH_BACKEND_UNAVAILABLE', 'Authentication server is unavailable.');
    }
    if (res.error) {
      throw toAuthServiceError(res.error);
    }
    setResetToken(null);
  };

  const resendVerification = async (emailOverride?: string) => {
    const targetEmail = cleanEmail(emailOverride || currentUser?.email || pendingVerificationEmail || '');
    if (!targetEmail) {
      throw new AuthServiceError('INVALID_EMAIL', 'Sign in or enter your email address first.');
    }
    const fetchOptions = await challengeOptions(turnstileKey);
    let res;
    try {
      res = await authClient.sendVerificationEmail({
        fetchOptions,
        email: targetEmail,
        callbackURL: buildCallbackUrl({ auth: 'verified' }),
      });
    } catch (err) {
      logError('resend verification', err);
      throw new AuthServiceError('AUTH_BACKEND_UNAVAILABLE', 'Authentication server is unavailable.');
    }
    if (res.error) {
      throw toAuthServiceError(res.error);
    }
  };

  const refreshVerification = async () => {
    const user = await syncSessionFromServer(true);
    return Boolean(user?.emailVerified);
  };

  const refreshRoles = async () => {
    await syncSessionFromServer(true);
  };

  const updateProfileName = async (displayName: string): Promise<void> => {
    if (!currentUser) {
      throw new AuthServiceError('UNAUTHORIZED', 'Sign in first to update your profile.');
    }
    const updated = await updateMyProfile(displayName);
    applyServerProfile(updated);
  };

  const updateAvatar = async (file: File): Promise<string> => {
    if (!currentUser) {
      throw new AuthServiceError('UNAUTHORIZED', 'Sign in first to update your profile photo.');
    }
    const nextUrl = await updateMyAvatar(currentUser.uid, file);
    await syncSessionFromServer(true);
    return nextUrl;
  };

  const removeAvatar = async (): Promise<void> => {
    if (!currentUser) return;
    await removeMyAvatar();
    await syncSessionFromServer(true);
  };

  const logout = async () => {
    try {
      await authClient.signOut();
    } catch (err) {
      logError('sign out', err);
    }
    setPendingVerificationEmail(null);
    applySessionPayload(null);
  };

  const canPost = !!currentUser && !ban && (!REQUIRE_VERIFIED_EMAIL || emailVerified);

  const requireMember = useCallback(
    (what: string) => {
      if (!currentUser) {
        openAuthModal('signin', `Sign in or create a free account to ${what}.`);
        return false;
      }
      if (ban) {
        openAuthModal('banned');
        return false;
      }
      if (REQUIRE_VERIFIED_EMAIL && !emailVerified) {
        openAuthModal('verify', `Please verify your email address to ${what}.`);
        return false;
      }
      return true;
    },
    [currentUser, ban, emailVerified, openAuthModal],
  );

  const value = useMemo<AuthContextType>(
    () => ({
      currentUser,
      userProfile,
      loading,
      isAdmin,
      ban,
      emailVerified,
      canPost,
      pendingVerificationEmail,
      resetToken,
      googleAuthAvailable,
      emailDeliveryAvailable,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      resetPassword,
      confirmPasswordReset,
      resendVerification,
      refreshVerification,
      refreshRoles,
      updateProfileName,
      updateAvatar,
      removeAvatar,
      logout,
      isAuthModalOpen,
      authModalMode,
      authNotice,
      openAuthModal,
      closeAuthModal,
      requireMember,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      currentUser,
      userProfile,
      loading,
      isAdmin,
      ban,
      emailVerified,
      canPost,
      pendingVerificationEmail,
      resetToken,
      googleAuthAvailable,
      emailDeliveryAvailable,
      turnstileKey,
      isAuthModalOpen,
      authModalMode,
      authNotice,
      openAuthModal,
      closeAuthModal,
      requireMember,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
