import type { BusinessFilterState } from '../services/directory';
import type { GeopoliticalZoneCode, StateInfo } from '../types';
import { resolveState } from './places';
import { paths } from './router';
import { interpretQuery, resolveCategory } from './search';

export type SortKey = BusinessFilterState['sortBy'];

/** Everything that narrows the directory. The URL is the single source of truth, so results are shareable and survive refresh. */
export interface ExploreFilters {
  q: string;
  /** Canonical state name, or '' for all of Nigeria. */
  state: string;
  lga: string;
  /** A directory category key, or 'All'. */
  category: string;
  zone: GeopoliticalZoneCode | 'ALL';
  verified: boolean;
  whatsapp: boolean;
  rated: boolean;
  saved: boolean;
  sort: SortKey;
}

export const DEFAULT_FILTERS: Readonly<ExploreFilters> = {
  q: '',
  state: '',
  lga: '',
  category: 'All',
  zone: 'ALL',
  verified: false,
  whatsapp: false,
  rated: false,
  saved: false,
  sort: 'rating',
};

const ZONES = new Set<string>(['SW', 'SS', 'SE', 'NC', 'NW', 'NE']);
const SORTS = new Set<string>(['rating', 'reviews', 'name', 'verified', 'newest']);
const truthy = (v: string | null) => v === '1' || v === 'true';

/** Reads filters from a query string. Unknown values are ignored; `preset` (e.g. the state on /states/lagos) always wins. */
export function filtersFromParams(params: URLSearchParams, preset: Partial<ExploreFilters> = {}): ExploreFilters {
  const zone = params.get('zone')?.toUpperCase() ?? '';
  const sort = params.get('sort') ?? '';
  return {
    q: params.get('q')?.trim() ?? '',
    state: resolveState(params.get('state'))?.name ?? '',
    lga: params.get('lga')?.trim() ?? '',
    category: resolveCategory(params.get('category'))?.key ?? 'All',
    zone: ZONES.has(zone) ? (zone as GeopoliticalZoneCode) : 'ALL',
    verified: truthy(params.get('verified')),
    whatsapp: truthy(params.get('whatsapp')),
    rated: truthy(params.get('rated')),
    saved: truthy(params.get('saved')),
    sort: SORTS.has(sort) ? (sort as SortKey) : 'rating',
    ...preset,
  };
}

/** Writes only what differs from the defaults, so URLs stay short and readable. `omit` drops filters carried by the path. */
export function filtersToParams(filters: Partial<ExploreFilters>, omit: ReadonlyArray<keyof ExploreFilters> = []): URLSearchParams {
  const f = { ...DEFAULT_FILTERS, ...filters };
  const p = new URLSearchParams();
  const skip = new Set(omit);
  if (f.q && !skip.has('q')) p.set('q', f.q);
  if (f.state && !skip.has('state')) p.set('state', resolveState(f.state)?.key ?? f.state);
  if (f.lga && !skip.has('lga')) p.set('lga', f.lga);
  if (f.category !== 'All' && !skip.has('category')) p.set('category', f.category.toLowerCase());
  if (f.zone !== 'ALL' && !skip.has('zone')) p.set('zone', f.zone);
  if (f.verified) p.set('verified', '1');
  if (f.whatsapp) p.set('whatsapp', '1');
  if (f.rated) p.set('rated', '1');
  if (f.saved) p.set('saved', '1');
  if (f.sort !== 'rating') p.set('sort', f.sort);
  return p;
}

export function exploreUrl(filters: Partial<ExploreFilters> = {}): string {
  const qs = filtersToParams(filters).toString();
  return qs ? `${paths.explore}?${qs}` : paths.explore;
}

/**
 * Where a search submitted from the hero should go. Typing a bare state sends you to that state's page;
 * "pharmacy in Ikeja" becomes q=pharmacy + the Ikeja filter; a state picked on the map scopes a plain search.
 */
export function buildSearchUrl(text: string, scope?: StateInfo | null): string {
  const interpreted = interpretQuery(text);
  const state = interpreted.state ?? scope ?? undefined;
  if (!interpreted.q && state && !interpreted.lga) return paths.state(state.key);
  return exploreUrl({ q: interpreted.q, state: state?.name ?? '', lga: interpreted.lga ?? '' });
}

export function toBusinessFilterState(f: ExploreFilters, bookmarks: string[]): BusinessFilterState {
  return {
    searchTerm: f.q,
    selectedState: f.state,
    selectedLga: f.lga,
    selectedCategory: f.category,
    activeZone: f.zone,
    verifiedOnly: f.verified,
    whatsappOnly: f.whatsapp,
    highRatedOnly: f.rated,
    showingBookmarksOnly: f.saved,
    bookmarks,
    sortBy: f.sort,
  };
}

/** Query keys owned by the filters. Everything else on the URL (`?b=` for an open business, `?atlas=`) is left alone. */
const FILTER_KEYS = ['q', 'state', 'lga', 'category', 'zone', 'verified', 'whatsapp', 'rated', 'saved', 'sort'] as const;

/** Replaces the filter keys in `current` with `filters`, keeping unrelated parameters. */
export function applyFilters(current: URLSearchParams, filters: Partial<ExploreFilters>, omit: ReadonlyArray<keyof ExploreFilters> = []): URLSearchParams {
  const next = new URLSearchParams(current);
  for (const key of FILTER_KEYS) next.delete(key);
  for (const [key, value] of filtersToParams(filters, omit)) next.set(key, value);
  return next;
}

/** True when any filter differs from its default (ignoring those fixed by the path). */
export function hasActiveFilters(filters: ExploreFilters, ignore: ReadonlyArray<keyof ExploreFilters> = []): boolean {
  const skip = new Set(ignore);
  return (Object.keys(DEFAULT_FILTERS) as Array<keyof ExploreFilters>).some((k) => !skip.has(k) && k !== 'sort' && filters[k] !== DEFAULT_FILTERS[k]);
}
