import { STATES_DATA } from './nigeriaData';

export const MARKET_PAGE_SIZE = 24;
export const MARKET_PREVIEW_SIZE = 8;
export type MarketSort = 'featured' | 'priceAsc' | 'priceDesc' | 'views';

const ranges = new Map<string, { min?: number; max?: number }>([
  ['under100k', { max: 99999 }],
  ['100k-500k', { min: 100000, max: 500000 }],
  ['500k-2m', { min: 500000, max: 2000000 }],
  ['over2m', { min: 2000001 }],
]);

// Prices in both catalogues are whole naira. A missing price never fits a budget.
export function priceBounds(range = 'all') {
  return ranges.get(range) ?? {};
}

const neighbourhoods: Record<string, string[]> = {
  FCT: ['Federal Capital Territory', 'Wuse', 'Wuse 2', 'Wuse Ii', 'Garki', 'Maitama', 'Gwarinpa', 'Jabi', 'Asokoro'],
  Lagos: ['Lekki', 'Victoria Island', 'Ikoyi', 'Ajah', 'Yaba', 'Isolo', 'Ilupeju', 'Maryland', 'Oshodi', 'Festac Town'],
};
const normalize = (value: string) => value.trim().toLowerCase().replace(/-/g, ' ');

// Match entire place names only. A shared LGA name without a state is ambiguous.
const owners = new Map<string, string | null>();
for (const state of STATES_DATA) {
  for (const name of [state.name, state.capital, ...state.lgas, ...(neighbourhoods[state.name] ?? [])]) {
    const key = normalize(name);
    owners.set(key, owners.has(key) && owners.get(key) !== state.name ? null : state.name);
  }
}
for (const state of STATES_DATA) owners.set(normalize(state.name), state.name);

export function marketState(area: string) {
  const last = area.split(',').pop() ?? '';
  return owners.get(normalize(last).replace(/ state$/, '')) ?? '';
}

export function marketAreas(state: string) {
  const canonical = marketState(state);
  return [...owners].filter(([, owner]) => owner === canonical).map(([area]) => area);
}
