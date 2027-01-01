import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { eq } from 'drizzle-orm';
import { adminRecords, createDb, schema, user as userTable } from './db/schema';
import {
  buildPasswordResetEmail,
  buildVerificationEmail,
  sendTransactionalEmail,
  type EmailHook,
} from './lib/email';
import { hashPasswordPbkdf2, verifyPasswordPbkdf2 } from './lib/password';
import { parseAllowedOrigins } from './middleware/cors';
import type { Bindings } from './types';

const DEV_FALLBACK_SECRET = 'naijapages-local-dev-secret-change-in-production-min-32-chars';

export interface CreateAuthOptions {
  request?: Request;
  onSendEmail?: EmailHook;
}

function isLocalHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

function isPreviewHostname(hostname: string): boolean {
  return hostname.endsWith('.run.app');
}

function parseSafeOrigin(raw: string | undefined): { origin: string; hostname: string; protocol: string } | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return { origin: parsed.origin, hostname: parsed.hostname, protocol: parsed.protocol };
  } catch {
    return null;
  }
}

export function isAuthSecretConfigured(env: Bindings): boolean {
  if (env.APP_ENV !== 'production' && env.APP_ENV !== 'preview') return true;
  const configuredSecret = env.BETTER_AUTH_SECRET?.trim() || '';
  return (
    configuredSecret.length >= 32 &&
    !configuredSecret.toLowerCase().startsWith('change-me') &&
    configuredSecret !== DEV_FALLBACK_SECRET
  );
}

export function resolveBaseUrl(env: Bindings, request?: Request): string {
  const configuredRaw = env.BETTER_AUTH_URL?.trim();
  if (configuredRaw) {
    const withProto = /^https?:\/\//i.test(configuredRaw) ? configuredRaw : `https://${configuredRaw}`;
    const parsedConfigured = parseSafeOrigin(withProto);
    if (parsedConfigured) {
      return parsedConfigured.origin;
    }
  }

  const appUrlParsed = parseSafeOrigin(env.APP_URL);

  // In non-production, prefer the browser-facing origin so OAuth callbacks and email links
  // match the active AI Studio preview (*.run.app) or local Vite/Wrangler host.
  if (env.APP_ENV !== 'production') {
    let forwardedCandidate: { origin: string; hostname: string } | null = null;
    if (request) {
      const rawHost = request.headers.get('x-forwarded-host') || request.headers.get('host') || '';
      const forwardedHost = rawHost.split(',')[0]?.trim();
      const rawProto = request.headers.get('x-forwarded-proto') || 'http';
      const firstProto = rawProto.split(',')[0]?.trim().toLowerCase();
      const forwardedProto = firstProto === 'https' ? 'https' : 'http';

      if (forwardedHost) {
        try {
          const candidate = new URL(`${forwardedProto}://${forwardedHost}`);
          if (isPreviewHostname(candidate.hostname)) {
            return `https://${candidate.host}`;
          }
          if (isLocalHostname(candidate.hostname)) {
            forwardedCandidate = { origin: candidate.origin, hostname: candidate.hostname };
          }
        } catch {
          // fall through
        }
      }
    }

    // If AI Studio injected a remote *.run.app APP_URL while Nginx proxied Host: localhost:3000,
    // use the canonical APP_URL so Google OAuth redirect_uri matches the public preview origin.
    if (appUrlParsed && appUrlParsed.protocol === 'https:' && isPreviewHostname(appUrlParsed.hostname)) {
      return appUrlParsed.origin;
    }

    if (forwardedCandidate) {
      return forwardedCandidate.origin;
    }

    if (request) {
      try {
        const reqUrl = new URL(request.url);
        if (isPreviewHostname(reqUrl.hostname)) {
          return `https://${reqUrl.host}`;
        }
        if (isLocalHostname(reqUrl.hostname)) {
          return reqUrl.origin;
        }
      } catch {
        // fall through
      }
    }
  }

  return (appUrlParsed?.origin || env.APP_URL?.trim() || 'http://localhost:8787').replace(/\/+$/, '');
}

/**
 * In production when both apex (`naijapages.com.ng`) and `www.naijapages.com.ng` are configured in
 * CORS_ORIGINS, sharing cookies across the apex domain prevents OAuth `state_mismatch`
 * when a visitor starts Google sign-in on `www.` and Google redirects back to the apex callback.
 */
function resolveCrossSubdomainCookieDomain(env: Bindings, baseUrl: string): string | undefined {
  if (env.APP_ENV !== 'production') return undefined;
  const baseParsed = parseSafeOrigin(baseUrl);
  if (!baseParsed || baseParsed.protocol !== 'https:' || isLocalHostname(baseParsed.hostname)) {
    return undefined;
  }
  const apexHost = baseParsed.hostname.replace(/^www\./i, '');
  if (!apexHost.includes('.')) return undefined;

  const allowedHosts = new Set<string>([baseParsed.hostname.toLowerCase()]);
  for (const origin of parseAllowedOrigins(env.CORS_ORIGINS)) {
    const parsed = parseSafeOrigin(origin);
    if (parsed) allowedHosts.add(parsed.hostname.toLowerCase());
  }

  if (allowedHosts.has(apexHost.toLowerCase()) && allowedHosts.has(`www.${apexHost.toLowerCase()}`)) {
    return apexHost.toLowerCase();
  }
  return undefined;
}

function normalizeOriginOrUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return parseSafeOrigin(withProto)?.origin ?? null;
}

function resolveTrustedOrigins(env: Bindings, baseUrl: string, request?: Request): string[] {
  const origins = new Set<string>([
    baseUrl,
    ...parseAllowedOrigins(env.CORS_ORIGINS),
  ]);
  const appOrigin = normalizeOriginOrUrl(env.APP_URL);
  if (appOrigin) origins.add(appOrigin);
  const authOrigin = normalizeOriginOrUrl(env.BETTER_AUTH_URL);
  if (authOrigin) origins.add(authOrigin);

  if (env.APP_ENV !== 'production') {
    origins.add('http://localhost:3000');
    origins.add('http://127.0.0.1:3000');
    origins.add('http://localhost:8787');
    origins.add('http://127.0.0.1:8787');
    const originHeader = request?.headers.get('origin');
    if (originHeader) {
      try {
        const parsed = new URL(originHeader);
        if (isLocalHostname(parsed.hostname) || isPreviewHostname(parsed.hostname)) {
          origins.add(parsed.origin);
        }
      } catch {
        // ignore invalid origin header
      }
    }
  }

  return Array.from(origins).filter(Boolean);
}

export function createAuth(env: Bindings, opts: CreateAuthOptions = {}) {
  const isProd = env.APP_ENV === 'production';
  const configuredSecret = env.BETTER_AUTH_SECRET?.trim() || '';
  if (!isAuthSecretConfigured(env)) {
    throw new Error(
      'BETTER_AUTH_SECRET must be set to a random 32+ character Cloudflare Worker secret in production or preview.',
    );
  }
  const secret = configuredSecret || DEV_FALLBACK_SECRET;

  const db = createDb(env.DB);
  const baseURL = resolveBaseUrl(env, opts.request);
  const baseParsed = parseSafeOrigin(baseURL);
  const isHttps = baseURL.startsWith('https://');
  const isIframePreview = !isProd && isHttps && Boolean(baseParsed && isPreviewHostname(baseParsed.hostname));
  const crossSubdomainDomain = resolveCrossSubdomainCookieDomain(env, baseURL);

  const appName = env.APP_NAME?.trim() || 'NaijaPages';
  const requireEmailVerification = env.REQUIRE_VERIFIED_EMAIL !== 'false';
  const bootstrapAdminEmail = env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase() || '';

  const googleClientId = env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  const hasGoogle = Boolean(googleClientId && googleClientSecret);

  return betterAuth({
    appName,
    baseURL,
    basePath: '/api/auth',
    secret,
    database: drizzleAdapter(db, {
      provider: 'sqlite',
      schema,
    }),
    trustedOrigins: resolveTrustedOrigins(env, baseURL, opts.request),
    user: {
      additionalFields: {
        role: {
          type: 'string',
          required: false,
          defaultValue: 'user',
          input: false,
        },
        banned: {
          type: 'boolean',
          required: false,
          defaultValue: false,
          input: false,
        },
        banReason: {
          type: 'string',
          required: false,
          input: false,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh daily on active visits
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      requireEmailVerification,
      autoSignIn: !requireEmailVerification,
      revokeSessionsOnPasswordReset: true,
      password: {
        hash: hashPasswordPbkdf2,
        verify: verifyPasswordPbkdf2,
      },
      async sendResetPassword({ user, url, token }) {
        const mail = buildPasswordResetEmail({
          appName,
          to: user.email,
          name: user.name,
          url,
          token,
        });
        await sendTransactionalEmail(env, mail, opts.onSendEmail);
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: env.APP_ENV !== 'preview' || Boolean(env.RESEND_API_KEY?.trim()),
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60, // 1 hour
      async sendVerificationEmail({ user, url, token }) {
        const mail = buildVerificationEmail({
          appName,
          to: user.email,
          name: user.name,
          url,
          token,
        });
        await sendTransactionalEmail(env, mail, opts.onSendEmail);
      },
      async beforeEmailVerification(verifiedUser) {
        if (
          bootstrapAdminEmail &&
          verifiedUser.email.trim().toLowerCase() === bootstrapAdminEmail
        ) {
          const now = Date.now();
          await db
            .update(userTable)
            .set({ role: 'admin', updatedAt: new Date(now) })
            .where(eq(userTable.id, verifiedUser.id));
          await db
            .insert(adminRecords)
            .values({
              userId: verifiedUser.id,
              email: verifiedUser.email.trim().toLowerCase(),
              addedBy: null,
              addedAt: now,
            })
            .onConflictDoNothing();
        }
      },
    },
    socialProviders: hasGoogle
      ? {
          google: {
            clientId: googleClientId!,
            clientSecret: googleClientSecret!,
            prompt: 'select_account',
            scope: ['openid', 'email', 'profile'],
            mapProfileToUser(profile) {
              const combined = [profile.given_name, profile.family_name]
                .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
                .join(' ')
                .trim();
              const emailPrefix =
                typeof profile.email === 'string' && profile.email.includes('@')
                  ? profile.email.split('@')[0]
                  : 'Naija Explorer';
              const displayName = (profile.name?.trim() || combined || emailPrefix).slice(0, 100);
              const safePicture =
                typeof profile.picture === 'string' && profile.picture.startsWith('https://')
                  ? profile.picture.slice(0, 2000)
                  : undefined;

              return {
                name: displayName,
                image: safePicture,
                emailVerified: Boolean(profile.email_verified),
              };
            },
          },
        }
      : undefined,
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ['google'],
        requireLocalEmailVerified: true,
        allowDifferentEmails: false,
      },
    },
    advanced: {
      useSecureCookies: isHttps,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: isIframePreview ? 'none' : 'lax',
        secure: isHttps,
        path: '/',
      },
      ...(crossSubdomainDomain
        ? {
            crossSubDomainCookies: {
              enabled: true,
              domain: crossSubdomainDomain,
            },
          }
        : {}),
    },
    databaseHooks: {
      user: {
        create: {
          async before(newUser) {
            // Only promote at creation time if email is already verified (e.g., Google OAuth).
            // Email/password signups are promoted in afterEmailVerification once ownership is proven.
            const isBootstrapAdmin =
              Boolean(bootstrapAdminEmail) &&
              typeof newUser.email === 'string' &&
              newUser.email.trim().toLowerCase() === bootstrapAdminEmail &&
              Boolean(newUser.emailVerified);

            return {
              data: {
                ...newUser,
                role: isBootstrapAdmin ? 'admin' : 'user',
                banned: false,
              },
            };
          },
          async after(createdUser) {
            if (createdUser.role === 'admin') {
              await db
                .insert(adminRecords)
                .values({
                  userId: createdUser.id,
                  email: createdUser.email.trim().toLowerCase(),
                  addedBy: null,
                  addedAt: Date.now(),
                })
                .onConflictDoNothing();
            }
          },
        },
      },
    },
  });
}
