import type { MarketplaceItem } from '../types';
import type { MarketLink } from '../services/marketWatch';
import { marketState, priceBounds, type MarketSort } from './marketFilters';

export type Listing =
  | { kind: 'member'; item: MarketplaceItem }
  | { kind: 'web'; item: MarketLink };

export interface MarketFilters {
  q: string;
  category: string;
  state: string;
  condition: string;
  price: string;
  sort: MarketSort;
}

export function memberResults(items: MarketplaceItem[], filters: MarketFilters) {
  const { category, state, condition, price, q } = filters;
  const { min, max } = priceBounds(price);
  const query = q.trim().toLowerCase();
  return items.filter(item => {
    if (item.status && item.status !== 'active') return false;
    if (category !== 'All' && item.category !== category) return false;
    if (state && (marketState(item.state) || item.state) !== (marketState(state) || state)) return false;
    if (condition !== 'All' && item.condition !== condition) return false;
    if (min !== undefined && item.price < min) return false;
    if (max !== undefined && item.price > max) return false;
    return !query || [item.title, item.description, item.businessName, item.ownerName, item.category,
      item.state, marketState(item.state), item.lga, item.locationHub, 'NaijaPages']
      .some(value => value?.toLowerCase().includes(query));
  });
}

export function combineListings(members: MarketplaceItem[], links: MarketLink[], sort: MarketSort): Listing[] {
  const local = members.map(item => ({ kind: 'member' as const, item }));
  const web = links.map(item => ({ kind: 'web' as const, item }));
  if (sort === 'featured') {
    local.sort(({ item: a }, { item: b }) =>
      Number(!!b.featured) - Number(!!a.featured) || (b.createdAt ?? 0) - (a.createdAt ?? 0) || b.viewsCount - a.viewsCount);
    // Keep the bot's order and alternate sources without dropping the longer tail.
    const result: Listing[] = [];
    for (let i = 0; i < Math.max(local.length, web.length); i++) {
      if (local[i]) result.push(local[i]);
      if (web[i]) result.push(web[i]);
    }
    return result;
  }
  if (sort === 'views') {
    return [...local.sort((a, b) => b.item.viewsCount - a.item.viewsCount), ...web];
  }
  const direction = sort === 'priceAsc' ? 1 : -1;
  return [...local, ...web].sort(({ item: a }, { item: b }) => {
    if (a.price == null || b.price == null) return Number(a.price == null) - Number(b.price == null);
    return direction * (a.price - b.price);
  });
}
