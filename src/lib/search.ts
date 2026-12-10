import { CATEGORIES, STATES_DATA } from '../data/nigeriaData';
import type { Business, StateInfo } from '../types';
import { resolveCapital, resolveState, resolveUniqueLga } from './places';
import { fold } from './text';

export type DirectoryCategory = (typeof CATEGORIES)[number];

/** Directory categories, without the synthetic "All". */
export const DIRECTORY_CATEGORIES: ReadonlyArray<DirectoryCategory> = CATEGORIES.filter((c) => c.key !== 'All');

/** Words people use for each category. Used only to *suggest* a category as they type; free-text search is unchanged. */
const CATEGORY_SYNONYMS: Record<string, readonly string[]> = {
  Tech: ['software', 'it', 'computer', 'laptop', 'phone', 'phones', 'mobile', 'internet', 'web', 'app', 'electronics', 'gadgets', 'startup'],
  Food: ['restaurant', 'restaurants', 'eatery', 'bukka', 'chop', 'bakery', 'cafe', 'catering', 'caterer', 'kitchen', 'suya', 'fast food'],
  Hotels: ['hotel', 'lodging', 'guest house', 'guesthouse', 'shortlet', 'short let', 'apartment', 'resort', 'inn', 'motel'],
  Health: ['hospital', 'hospitals', 'clinic', 'pharmacy', 'chemist', 'doctor', 'dentist', 'lab', 'laboratory', 'medical'],
  Finance: ['bank', 'banks', 'banking', 'loan', 'insurance', 'pos', 'fintech', 'microfinance', 'forex', 'bureau de change'],
  Retail: ['shop', 'store', 'supermarket', 'market', 'mall', 'boutique', 'fabric', 'textile', 'wholesale'],
  Auto: ['car', 'cars', 'mechanic', 'spare parts', 'tyre', 'tire', 'logistics', 'transport', 'taxi', 'haulage', 'dispatch', 'bus'],
  Education: ['school', 'schools', 'college', 'university', 'tutor', 'tutorial', 'lesson', 'nursery', 'training'],
  Beauty: ['salon', 'barber', 'barbershop', 'spa', 'makeup', 'hair', 'nails', 'cosmetics'],
  Services: ['lawyer', 'law', 'legal', 'accountant', 'consultant', 'consulting', 'agency', 'printing', 'real estate', 'estate agent', 'cleaning'],
  Artisans: ['artisan', 'repair', 'repairs', 'plumber', 'electrician', 'carpenter', 'tailor', 'welder', 'painter', 'generator', 'solar'],
};

export function categoryByKey(key: string): DirectoryCategory | undefined {
  const k = key.trim().toLowerCase();
  return DIRECTORY_CATEGORIES.find((c) => c.key.toLowerCase() === k);
}

/** Resolves a key ("Food"), a label ("Food & Restaurants") or a URL slug ("food") to a directory category. */
export function resolveCategory(input: string | null | undefined): DirectoryCategory | undefined {
  const f = fold(input);
  if (!f) return undefined;
  return DIRECTORY_CATEGORIES.find((c) => fold(c.key) === f || fold(c.label) === f);
}

/** Categories whose name or common synonyms match what has been typed, best first. */
export function findCategories(text: string, limit = 3): DirectoryCategory[] {
  const f = fold(text);
  if (f.length < 2) return [];
  const scored: Array<{ category: DirectoryCategory; score: number }> = [];
  for (const category of DIRECTORY_CATEGORIES) {
    const names = [fold(category.key), ...fold(category.label).split(/[^a-z]+/).filter((w) => w.length > 1)];
    const synonyms = (CATEGORY_SYNONYMS[category.key] ?? []).map(fold);
    let score = 0;
    if (names.some((n) => n === f) || synonyms.includes(f)) score = 4;
    else if (names.some((n) => n.startsWith(f))) score = 3;
    else if (synonyms.some((s) => s.startsWith(f))) score = 2;
    else if (f.length >= 3 && (fold(category.label).includes(f) || synonyms.some((s) => s.includes(f)))) score = 1;
    if (score) scored.push({ category, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.category);
}

export type PlaceMatch =
  | { kind: 'state'; state: StateInfo }
  | { kind: 'lga'; state: StateInfo; lga: string };

/** States and LGAs matching what has been typed. Prefix matches first; LGAs that exist in several states are listed per state. */
export function findPlaces(text: string, limit = 4): PlaceMatch[] {
  const f = fold(text);
  if (f.length < 2) return [];
  const states: Array<PlaceMatch & { rank: number }> = [];
  const lgas: Array<PlaceMatch & { rank: number }> = [];

  for (const state of STATES_DATA) {
    const name = fold(state.name);
    const alias = fold(state.capital);
    if (name === f) states.push({ kind: 'state', state, rank: 0 });
    else if (name.startsWith(f)) states.push({ kind: 'state', state, rank: 1 });
    else if (alias === f || (state.key === 'fct' && 'abuja'.startsWith(f))) states.push({ kind: 'state', state, rank: 2 });
    else if (f.length >= 3 && name.includes(f)) states.push({ kind: 'state', state, rank: 3 });

    for (const lga of state.lgas) {
      const l = fold(lga);
      if (l === f) lgas.push({ kind: 'lga', state, lga, rank: 0 });
      else if (l.startsWith(f)) lgas.push({ kind: 'lga', state, lga, rank: 1 });
      else if (f.length >= 3 && l.includes(f)) lgas.push({ kind: 'lga', state, lga, rank: 2 });
    }
  }
  const byRank = (a: { rank: number }, b: { rank: number }) => a.rank - b.rank;
  return [...states.sort(byRank), ...lgas.sort(byRank)].slice(0, limit).map(({ rank: _rank, ...m }) => m as PlaceMatch);
}

export interface InterpretedQuery {
  /** What is left to match against names, tags and descriptions. */
  q: string;
  state?: StateInfo;
  lga?: string;
}

const PLACE_SEPARATOR = /\s+(?:in|near|around|at)\s+|\s*,\s*/gi;

function resolvePlace(text: string): { state: StateInfo; lga?: string } | undefined {
  const state = resolveState(text);
  if (state) return { state };
  const lga = resolveUniqueLga(text);
  if (lga) return { state: lga.state, lga: lga.lga };
  const capital = resolveCapital(text);
  if (capital) return { state: capital };
  return undefined;
}

/**
 * Understands "pharmacy in Ikeja", "hotels near Abuja", "bakery, Kano" or just "Lagos".
 * A location is only split off when it is unambiguously a state, an LGA that exists in one state, or a capital;
 * otherwise the text is left exactly as typed so nothing is silently dropped.
 */
export function interpretQuery(text: string): InterpretedQuery {
  const raw = text.trim().replace(/\s+/g, ' ');
  if (!raw) return { q: '' };

  const whole = resolvePlace(raw);
  if (whole) return { q: '', ...whole };

  let split: { index: number; length: number } | null = null;
  for (const m of raw.matchAll(PLACE_SEPARATOR)) split = { index: m.index ?? 0, length: m[0].length };
  if (split) {
    const left = raw.slice(0, split.index).trim();
    const right = raw.slice(split.index + split.length).trim();
    const place = right ? resolvePlace(right) : undefined;
    if (place) return { q: left, ...place };
  }
  return { q: raw };
}

export type Suggestion =
  | { kind: 'business'; key: string; business: Business }
  | { kind: 'category'; key: string; category: DirectoryCategory }
  | { kind: 'place'; key: string; match: PlaceMatch };

export interface SuggestionGroups {
  businesses: Suggestion[];
  categories: Suggestion[];
  places: Suggestion[];
  /** Flat list in display order (places, categories, businesses): the order arrow keys walk through. */
  all: Suggestion[];
}

function scoreBusiness(b: Business, f: string): number {
  const name = fold(b.name);
  if (name === f) return 5;
  if (name.startsWith(f)) return 4;
  if (name.split(' ').some((w) => w.startsWith(f))) return 3;
  if (name.includes(f)) return 2;
  if (fold(b.category).includes(f) || fold(b.lga).includes(f) || (b.tags ?? []).some((t) => fold(t).includes(f))) return 1;
  return 0;
}

/** Typeahead groups for the hero search. Runs on the already-loaded directory, so it is instant. */
export function buildSuggestions(
  text: string,
  businesses: readonly Business[],
  limits: { businesses?: number; categories?: number; places?: number } = {},
): SuggestionGroups {
  const f = fold(text);
  const empty: SuggestionGroups = { businesses: [], categories: [], places: [], all: [] };
  if (f.length < 2) return empty;

  const places: Suggestion[] = findPlaces(text, limits.places ?? 3).map((match) => ({
    kind: 'place',
    key: match.kind === 'state' ? `state:${match.state.key}` : `lga:${match.state.key}:${match.lga}`,
    match,
  }));
  const categories: Suggestion[] = findCategories(text, limits.categories ?? 2).map((category) => ({
    kind: 'category',
    key: `category:${category.key}`,
    category,
  }));
  const matched: Suggestion[] = businesses
    .map((business) => ({ business, score: scoreBusiness(business, f) }))
    .filter((x) => x.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.business.isVerified) - Number(a.business.isVerified) ||
        b.business.rating - a.business.rating ||
        a.business.name.localeCompare(b.business.name),
    )
    .slice(0, limits.businesses ?? 4)
    .map(({ business }) => ({ kind: 'business', key: `business:${business.id}`, business }));

  return { businesses: matched, categories, places, all: [...places, ...categories, ...matched] };
}
