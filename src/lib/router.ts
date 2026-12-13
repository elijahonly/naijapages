import { useMemo, useSyncExternalStore } from 'react';

/**
 * Tiny router.
 *
 * Public pages use clean paths (/explore, /states/lagos …) through the History API, so every state, category and
 * page has its own crawlable URL. Both hosting targets already serve index.html for unknown paths
 * (Cloudflare `not_found_handling = "single-page-application"`, Firebase `rewrites`), so no server change is needed.
 *
 * The admin console deliberately stays on the hash (`/#/admin/…`): it stays out of server logs and search indexes,
 * and `public/admin.html` keeps redirecting there. Old public hash links (`/#/about`, `/#/marketplace`…) that people have
 * bookmarked are upgraded to clean paths on load.
 */
export type Route =
  | { name: 'home' }
  | { name: 'explore' }
  | { name: 'business'; id: string }
  | { name: 'states' }
  | { name: 'state'; key: string }
  | { name: 'category'; key: string }
  | { name: 'marketplace' }
  | { name: 'marketplaceItem'; id: string }
  | { name: 'about' }
  | { name: 'contact' }
  | { name: 'admin'; section: string }
  | { name: 'notfound' };

export type RouteName = Route['name'];

const segmentsOf = (path: string) => path.split('?')[0].split('/').filter(Boolean);

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Pure: maps a location to a route. `hash` only matters for the admin console. */
export function parseRoute(pathname: string, hash = ''): Route {
  if (/^#\/admin(\/|$|\?)/.test(hash)) {
    return { name: 'admin', section: segmentsOf(hash.replace(/^#/, ''))[1] || 'dashboard' };
  }

  const parts = segmentsOf(pathname);
  if (parts.length === 0) return { name: 'home' };

  const [first, second, ...rest] = parts;
  if (rest.length > 0) return { name: 'notfound' };

  switch (first.toLowerCase()) {
    case 'explore':
      return second ? { name: 'notfound' } : { name: 'explore' };
    case 'business':
      return second ? { name: 'business', id: safeDecode(second) } : { name: 'explore' };
    case 'marketplace':
      return second ? { name: 'marketplaceItem', id: safeDecode(second) } : { name: 'marketplace' };
    case 'about':
      return second ? { name: 'notfound' } : { name: 'about' };
    case 'contact':
      return second ? { name: 'notfound' } : { name: 'contact' };
    case 'states':
      return second ? { name: 'state', key: safeDecode(second).toLowerCase() } : { name: 'states' };
    case 'categories':
      return second ? { name: 'category', key: safeDecode(second).toLowerCase() } : { name: 'explore' };
    default:
      return { name: 'notfound' };
  }
}

/** Pure: the clean path an old hash link (`#/about`, `#/`) should become, or null if it is not a legacy public link. */
export function legacyHashToPath(hash: string): string | null {
  if (!hash.startsWith('#')) return null;
  const body = hash.slice(1);
  if (body === '' || body === '/') return '/';
  if (/^\/admin(\/|$|\?)/.test(body)) return null;
  // In-page anchors (#categories, #locations) are not routes: leave them alone.
  if (!body.startsWith('/')) return null;
  const clean = '/' + segmentsOf(body).join('/');
  if (parseRoute(clean).name === 'notfound') return '/';
  return clean + (body.includes('?') ? '?' + body.split('?')[1] : '');
}

/** Central URL builders: no component should hand-write a path. */
export const paths = {
  home: '/',
  explore: '/explore',
  business: (id: string) => `/business/${encodeURIComponent(id)}`,
  states: '/states',
  marketplace: '/marketplace',
  marketplaceItem: (id: string) => `/marketplace/${encodeURIComponent(id)}`,
  about: '/about',
  contact: '/contact',
  state: (key: string) => `/states/${encodeURIComponent(key)}`,
  category: (key: string) => `/categories/${encodeURIComponent(key.toLowerCase())}`,
  admin: (section = '') => `/admin${section ? `/${section}` : ''}`,
} as const;

// ---------------------------------------------------------------------------------------------------------------------
// Location store (browser only)
// ---------------------------------------------------------------------------------------------------------------------

interface LocationSnapshot {
  pathname: string;
  search: string;
  hash: string;
}

const isBrowser = typeof window !== 'undefined';
const listeners = new Set<() => void>();

const read = (): LocationSnapshot =>
  isBrowser
    ? { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash }
    : { pathname: '/', search: '', hash: '' };

let snapshot: LocationSnapshot = read();

function upgradeLegacyHash(): void {
  if (!isBrowser) return;
  const target = legacyHashToPath(window.location.hash);
  if (target !== null && window.location.pathname === '/') {
    window.history.replaceState(null, '', target);
  }
}

function emit(): void {
  upgradeLegacyHash();
  const next = read();
  if (next.pathname === snapshot.pathname && next.search === snapshot.search && next.hash === snapshot.hash) return;
  snapshot = next;
  listeners.forEach((l) => l());
}

if (isBrowser) {
  upgradeLegacyHash();
  snapshot = read();
  window.addEventListener('popstate', emit);
  window.addEventListener('hashchange', emit);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const getSnapshot = () => snapshot;

export interface NavigateOptions {
  /** Replace the current history entry instead of adding one (use for filter tweaks). */
  replace?: boolean;
}

/** Navigate to a path (optionally with ?query). Admin paths go to the hash, everything else to the History API. */
export function navigate(to: string, options: NavigateOptions = {}): void {
  if (!isBrowser) return;
  const path = to.startsWith('/') ? to : `/${to}`;
  const url = /^\/admin(\/|$|\?)/.test(path) ? `/#${path}` : path;
  if (options.replace) window.history.replaceState(null, '', url);
  else window.history.pushState(null, '', url);
  emit();
}

/** The current route. Re-renders only when the route itself changes (not on every query tweak). */
export function useRoute(): Route {
  const loc = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return useMemo(() => parseRoute(loc.pathname, loc.hash), [loc.pathname, loc.hash]);
}

/** The current `?query` as URLSearchParams, kept in sync with navigation. */
export function useQueryParams(): URLSearchParams {
  const loc = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return useMemo(() => new URLSearchParams(loc.search), [loc.search]);
}

/** The current pathname (used to detect real page changes vs. query tweaks). */
export function usePathname(): string {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot).pathname;
}

/** Rewrites only the query string of the current page, replacing the history entry. */
export function replaceQuery(params: URLSearchParams): void {
  if (!isBrowser) return;
  const qs = params.toString();
  const url = window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash;
  window.history.replaceState(null, '', url);
  emit();
}

/** Canonical shareable link for a business listing (`/business/<id>`). */
export function businessLink(id: string): string {
  const origin = isBrowser ? window.location.origin : '';
  return `${origin}/business/${encodeURIComponent(id)}`;
}

/** Canonical shareable link for a marketplace post (`/marketplace/<id>`). */
export function marketplaceItemLink(id: string): string {
  const origin = isBrowser ? window.location.origin : '';
  return `${origin}/marketplace/${encodeURIComponent(id)}`;
}

/** The current URL hash (used for in-page anchors such as #categories). */
export function useHash(): string {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot).hash;
}
