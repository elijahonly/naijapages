/**
 * Directory & marketplace read/search services backed by Cloudflare D1 (`/api/v1/*`),
 * plus pure, unit-testable merge, filter, count, and sorting helpers.
 */

import { apiFetch } from '../lib/apiClient';
import { fold } from '../lib/text';
import type {
  Business,
  GeopoliticalZoneCode,
  ListingOverride,
  MarketplaceItem,
  SiteSettings,
} from '../types';

export interface VerifiedCatalogStatus {
  available: boolean;
  version: string | null;
  total: number;
  totalChunks: number;
  remainingChunks: number;
  synced: boolean;
}

export interface BootstrapPayload {
  businesses: Business[];
  removedBusinessIds?: string[];
  marketplaceItems: MarketplaceItem[];
  overrides: ListingOverride[];
  settings: SiteSettings;
  verifiedCatalog?: VerifiedCatalogStatus;
}

export interface DirectoryCategoryItem {
  id: string;
  kind: 'directory' | 'marketplace';
  key: string;
  label: string;
  emoji: string;
  sortOrder: number;
}

export interface DirectorySearchParams {
  q?: string;
  category?: string;
  state?: string;
  lga?: string;
  zone?: string;
  verifiedOnly?: boolean;
  whatsappOnly?: boolean;
  minRating?: number;
  sort?: 'rating' | 'newest' | 'reviews' | 'verified' | 'name';
  page?: number;
  pageSize?: number;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface BusinessFilterState {
  searchTerm: string;
  selectedState: string;
  selectedLga: string;
  selectedCategory: string;
  activeZone: GeopoliticalZoneCode | 'ALL';
  verifiedOnly: boolean;
  whatsappOnly: boolean;
  highRatedOnly: boolean;
  showingBookmarksOnly: boolean;
  bookmarks: string[];
  sortBy: 'rating' | 'reviews' | 'name' | 'verified' | 'newest';
}

// ---------------------------------------------------------------------------
// API Service Methods
// ---------------------------------------------------------------------------

export async function fetchDirectoryBootstrap(signal?: AbortSignal): Promise<BootstrapPayload> {
  return apiFetch<BootstrapPayload>('/api/v1/directory/bootstrap', { signal });
}

export async function triggerVerifiedCatalogSyncStep(
  signal?: AbortSignal,
): Promise<VerifiedCatalogStatus & { importedChunks: number; importedRows: number }> {
  return apiFetch<VerifiedCatalogStatus & { importedChunks: number; importedRows: number }>(
    '/api/v1/directory/sync-step',
    { method: 'POST', signal },
  );
}

type CompactVerifiedRow = [
  string, // 0: id
  string, // 1: name
  string, // 2: category
  string, // 3: state
  string, // 4: lga
  string, // 5: address
  string, // 6: phone
  string | null, // 7: email
  string | null, // 8: website
  string, // 9: googleMapUrl
  number | null, // 10: yearEstablished
  string, // 11: socialsJson
  string, // 12: tagsJson
  string | null, // 13: description
  string | null, // 14: sourceAttribution
  number, // 15: createdAt
];

interface VerifiedManifest {
  version: string;
  total: number;
  chunks: { file: string; count: number; sha256: string }[];
}

function expandCompactVerifiedRow(r: CompactVerifiedRow): Business {
  let socials: Business['socials'] | undefined;
  if (r[11] && r[11] !== '{}') {
    try {
      const parsed = JSON.parse(r[11]) as Record<string, string>;
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        socials = parsed as Business['socials'];
      }
    } catch {
      // Ignore malformed socials
    }
  }

  let tags: string[] | undefined;
  if (r[12] && r[12] !== '[]') {
    try {
      const parsed = JSON.parse(r[12]);
      if (Array.isArray(parsed) && parsed.length > 0) {
        tags = parsed;
      }
    } catch {
      // Ignore malformed tags
    }
  }

  return {
    id: r[0],
    name: r[1],
    category: r[2],
    state: r[3],
    lga: r[4],
    address: r[5],
    phone: r[6],
    email: r[7] ?? undefined,
    website: r[8] ?? undefined,
    googleMapUrl: r[9] || undefined,
    yearEstablished: r[10] ?? undefined,
    socials,
    tags,
    description: r[13] ?? undefined,
    rating: 0,
    reviewsCount: 0,
    isVerified: true,
    isUserAdded: false,
    claimed: false,
    ownerId: 'naijapages_verified_directory',
    ownerName: 'NaijaPages Directory',
    status: 'approved',
    originType: 'owner_claimed',
    verificationTier: 'listing_verified',
    sourceAttribution: r[14] ?? undefined,
    createdAt: r[15],
  };
}

let cachedStaticVerifiedBusinesses: Business[] | null = null;
let inflightStaticCatalogPromise: Promise<Business[]> | null = null;

/**
 * Loads the pre-verified Nigerian business directory chunks directly from static
 * Cloudflare edge assets (`/data/verified-businesses/`), bypassing Worker CPU limits.
 */
export async function fetchStaticVerifiedBusinesses(signal?: AbortSignal): Promise<Business[]> {
  if (cachedStaticVerifiedBusinesses) {
    return cachedStaticVerifiedBusinesses;
  }
  if (inflightStaticCatalogPromise) {
    return inflightStaticCatalogPromise;
  }

  const run = async (): Promise<Business[]> => {
    try {
      const manifestRes = await fetch('/data/verified-businesses/manifest.json', { signal });
      if (!manifestRes.ok) return [];
      const manifest = (await manifestRes.json()) as VerifiedManifest;
      if (!manifest || !Array.isArray(manifest.chunks) || manifest.chunks.length === 0) {
        return [];
      }

      const out: Business[] = [];
      const CONCURRENCY = 6;
      for (let i = 0; i < manifest.chunks.length; i += CONCURRENCY) {
        const batch = manifest.chunks.slice(i, i + CONCURRENCY);
        const batchResults = await Promise.all(
          batch.map(async (chunk) => {
            const res = await fetch(
              `/data/verified-businesses/${chunk.file}?v=${encodeURIComponent(chunk.sha256)}`,
              { signal },
            );
            if (!res.ok) return [] as CompactVerifiedRow[];
            return (await res.json()) as CompactVerifiedRow[];
          }),
        );
        for (const rows of batchResults) {
          for (const row of rows) {
            out.push(expandCompactVerifiedRow(row));
          }
        }
      }

      if (out.length > 0) {
        cachedStaticVerifiedBusinesses = out;
      }
      return out;
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        throw err;
      }
      return [];
    } finally {
      inflightStaticCatalogPromise = null;
    }
  };

  inflightStaticCatalogPromise = run();
  return inflightStaticCatalogPromise;
}

export async function fetchDirectoryCategories(
  kind?: 'directory' | 'marketplace',
  signal?: AbortSignal,
): Promise<DirectoryCategoryItem[]> {
  const qs = kind ? `?kind=${encodeURIComponent(kind)}` : '';
  const res = await apiFetch<{ items: DirectoryCategoryItem[] }>(
    `/api/v1/directory/categories${qs}`,
    { signal },
  );
  return res.items;
}

export async function searchDirectoryBusinesses(
  params: DirectorySearchParams,
  signal?: AbortSignal,
): Promise<{ items: Business[]; pagination: PaginationMeta }> {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.category && params.category !== 'All') sp.set('category', params.category);
  if (params.state) sp.set('state', params.state);
  if (params.lga) sp.set('lga', params.lga);
  if (params.zone && params.zone !== 'ALL') sp.set('zone', params.zone);
  if (params.verifiedOnly) sp.set('verifiedOnly', 'true');
  if (params.whatsappOnly) sp.set('whatsappOnly', 'true');
  if (typeof params.minRating === 'number' && params.minRating > 0) {
    sp.set('minRating', String(params.minRating));
  }
  if (params.sort) sp.set('sort', params.sort);
  if (params.page) sp.set('page', String(params.page));
  if (params.pageSize) sp.set('pageSize', String(params.pageSize));
  const qs = sp.toString();
  return apiFetch<{ items: Business[]; pagination: PaginationMeta }>(
    `/api/v1/directory/businesses${qs ? `?${qs}` : ''}`,
    { signal },
  );
}

export async function fetchDirectoryBusinessById(
  id: string,
  signal?: AbortSignal,
): Promise<Business | null> {
  const res = await apiFetch<{ item: Business }>(
    `/api/v1/directory/businesses/${encodeURIComponent(id)}`,
    { signal },
  );
  return res.item ?? null;
}

export async function fetchMarketplaceItemById(
  id: string,
  signal?: AbortSignal,
): Promise<MarketplaceItem | null> {
  const res = await apiFetch<{ item: MarketplaceItem }>(
    `/api/v1/marketplace/ads/${encodeURIComponent(id)}`,
    { signal },
  );
  return res.item ?? null;
}

export async function searchMarketplaceItems(
  params: {
    q?: string;
    category?: string;
    state?: string;
    condition?: string;
    minPrice?: number;
    maxPrice?: number;
    sort?: 'featured' | 'newest' | 'priceAsc' | 'priceDesc' | 'views';
    page?: number;
    pageSize?: number;
  },
  signal?: AbortSignal,
): Promise<{ items: MarketplaceItem[]; pagination: PaginationMeta }> {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.category && params.category !== 'All') sp.set('category', params.category);
  if (params.state) sp.set('state', params.state);
  if (params.condition && params.condition !== 'All') sp.set('condition', params.condition);
  if (typeof params.minPrice === 'number') sp.set('minPrice', String(params.minPrice));
  if (typeof params.maxPrice === 'number') sp.set('maxPrice', String(params.maxPrice));
  if (params.sort) sp.set('sort', params.sort);
  if (params.page) sp.set('page', String(params.page));
  if (params.pageSize) sp.set('pageSize', String(params.pageSize));
  const qs = sp.toString();
  return apiFetch<{ items: MarketplaceItem[]; pagination: PaginationMeta }>(
    `/api/v1/marketplace/ads${qs ? `?${qs}` : ''}`,
    { signal },
  );
}

// ---------------------------------------------------------------------------
// Pure Merging, Counting, Filtering & Sorting Helpers
// ---------------------------------------------------------------------------

export function mergeCommunityAndSeedBusinesses(
  communityBusinesses: Business[],
  overrides: ListingOverride[],
  seedBusinesses: Business[],
): Business[] {
  const hidden = new Set<string>();
  const flagged = new Map<string, ListingOverride>();

  for (const o of overrides) {
    if (o.kind !== 'business') continue;
    if (o.hidden) hidden.add(o.id);
    else if (o.verified || o.claimedBy) flagged.set(o.id, o);
  }

  const communityIds = new Set(communityBusinesses.map((b) => b.id));
  const seeds = seedBusinesses
    .filter((b) => !hidden.has(b.id) && !communityIds.has(b.id))
    .map((b) => {
      const f = flagged.get(b.id);
      return f ? { ...b, isVerified: b.isVerified || !!f.verified, claimed: !!f.claimedBy } : b;
    });

  return [...communityBusinesses, ...seeds];
}

export function mergeCommunityAndSeedAds(
  communityAds: MarketplaceItem[],
  communityBusinesses: Business[],
  overrides: ListingOverride[],
  seedAds: MarketplaceItem[],
): MarketplaceItem[] {
  const hidden = new Set(
    overrides.filter((o) => o.kind === 'marketplace' && o.hidden).map((o) => o.id),
  );
  const ownBusinessById = new Map(communityBusinesses.map((b) => [b.id, b]));
  const communityIds = new Set(communityAds.map((a) => a.id));

  const ads = communityAds.map((ad) => ({
    ...ad,
    isVerifiedSeller:
      ad.isVerifiedSeller ||
      (ad.businessId ? ownBusinessById.get(ad.businessId)?.isVerified === true : false),
  }));

  const seeds = seedAds.filter((i) => !hidden.has(i.id) && !communityIds.has(i.id));
  return [...ads, ...seeds];
}

export function matchesStateAlias(selectedState: string, businessState: string): boolean {
  const sel = selectedState.trim().toLowerCase();
  const biz = businessState.trim().toLowerCase();
  if (!sel) return true;
  if ((sel === 'fct' || sel === 'abuja') && (biz === 'fct' || biz === 'abuja')) return true;
  if ((sel === 'rivers' || sel === 'port harcourt') && (biz === 'rivers' || biz === 'port harcourt')) return true;
  if ((sel === 'oyo' || sel === 'ibadan') && (biz === 'oyo' || biz === 'ibadan')) return true;
  return sel === biz;
}

/** One folded, searchable string per business, computed once. Fields are joined with a character nobody can type. */
const searchTextCache = new WeakMap<Business, string>();
function searchTextOf(b: Business): string {
  let text = searchTextCache.get(b);
  if (text === undefined) {
    text = fold([b.name, b.category, b.state, b.lga, b.address, ...(b.tags ?? []), b.description].filter(Boolean).join('\u0001'));
    searchTextCache.set(b, text);
  }
  return text;
}

export function filterAndSortBusinesses(
  businesses: Business[],
  filters: BusinessFilterState,
  stateZoneMap: Record<string, GeopoliticalZoneCode>,
): Business[] {
  const bookmarkSet = filters.showingBookmarksOnly ? new Set(filters.bookmarks) : null;
  // Folded so that "ola" finds "Ọlá" and "segun" finds "Ṣẹ́gun": Yoruba and Igbo names carry marks people rarely type.
  const q = fold(filters.searchTerm);

  return businesses
    .filter((b) => {
      if (bookmarkSet && !bookmarkSet.has(b.id)) return false;

      if (q) {
        const stLower = b.state.trim().toLowerCase();
        const matchState =
          (stLower === 'fct' && 'abuja'.includes(q)) ||
          (stLower === 'rivers' && 'port harcourt'.includes(q)) ||
          (stLower === 'oyo' && 'ibadan'.includes(q)) ||
          (stLower === 'kano' && 'centre of commerce'.includes(q));

        if (!matchState && !searchTextOf(b).includes(q)) {
          return false;
        }
      }

      if (filters.selectedState && !matchesStateAlias(filters.selectedState, b.state)) {
        return false;
      }

      if (filters.selectedLga && b.lga.toLowerCase() !== filters.selectedLga.toLowerCase()) {
        return false;
      }

      if (filters.activeZone !== 'ALL') {
        const bizZone = stateZoneMap[b.state.toLowerCase()];
        if (bizZone !== filters.activeZone) return false;
      }

      if (
        filters.selectedCategory !== 'All' &&
        b.category.toLowerCase() !== filters.selectedCategory.toLowerCase()
      ) {
        return false;
      }

      if (filters.verifiedOnly && !b.isVerified) return false;
      if (filters.whatsappOnly && !b.whatsapp && !b.phone) return false;
      if (filters.highRatedOnly && b.rating < 4.5) return false;

      return true;
    })
    .sort((a, b) => {
      if (filters.sortBy === 'rating') {
        const rank = (x: Business) => (x.isUserAdded && !x.reviewsCount ? 5.1 : x.rating);
        return rank(b) - rank(a) || (b.createdAt ?? 0) - (a.createdAt ?? 0);
      }
      if (filters.sortBy === 'newest') return (b.createdAt ?? 0) - (a.createdAt ?? 0);
      if (filters.sortBy === 'reviews') return b.reviewsCount - a.reviewsCount;
      if (filters.sortBy === 'verified') return (b.isVerified ? 1 : 0) - (a.isVerified ? 1 : 0);
      if (filters.sortBy === 'name') return a.name.localeCompare(b.name);
      return 0;
    });
}

export function computeZoneCounts(
  businesses: Business[],
  stateZoneMap: Record<string, GeopoliticalZoneCode>,
): Record<GeopoliticalZoneCode, number> {
  const counts: Record<GeopoliticalZoneCode, number> = {
    SW: 0,
    SS: 0,
    SE: 0,
    NC: 0,
    NW: 0,
    NE: 0,
  };
  for (const b of businesses) {
    const z = stateZoneMap[b.state.toLowerCase()];
    if (z && z in counts) counts[z] += 1;
  }
  return counts;
}

export function computeStateCounts(businesses: Business[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const b of businesses) {
    counts[b.state] = (counts[b.state] || 0) + 1;
  }
  return counts;
}
