import { combineListings, memberResults, type MarketFilters } from './marketplaceFeed.ts';
import { marketAreas, marketState } from './marketFilters.ts';
import type { MarketplaceItem } from '../types';
import type { MarketLink } from '../services/marketWatch';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { INITIAL_MARKETPLACE_ITEMS, MARKETPLACE_CATEGORIES, marketplaceCategoryFromParam, marketplaceCategorySlug } from './marketplaceData.ts';

describe('marketplace category links', () => {
  it('gives every category a clean, unique slug', () => {
    const slugs = MARKETPLACE_CATEGORIES.filter((c) => c.key !== 'All').map((c) => marketplaceCategorySlug(c.key));
    assert.equal(new Set(slugs).size, slugs.length);
    for (const slug of slugs) assert.match(slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.equal(marketplaceCategorySlug('Home, Furniture & Living'), 'home-furniture-living');
    assert.equal(marketplaceCategorySlug('Phones & Tablets'), 'phones-tablets');
  });

  it('reads a category back from its slug or its full name', () => {
    for (const c of MARKETPLACE_CATEGORIES) {
      if (c.key === 'All') continue;
      assert.equal(marketplaceCategoryFromParam(marketplaceCategorySlug(c.key)), c.key);
      assert.equal(marketplaceCategoryFromParam(c.key), c.key);
    }
    assert.equal(marketplaceCategoryFromParam('REAL-ESTATE'), 'Real Estate');
  });

  it('ignores anything that is not a category', () => {
    for (const value of [null, undefined, '', '---', 'all', 'All', 'cars', 'phones', '<script>']) {
      assert.equal(marketplaceCategoryFromParam(value), null, String(value));
    }
  });

  it('ships no placeholder ads', () => {
    assert.equal(INITIAL_MARKETPLACE_ITEMS.length, 0);
  });
});

describe('combined marketplace', () => {
  const ad = { id: 'same', title: 'Phone', category: 'Phones & Tablets', price: 100000, condition: 'Brand New',
    state: 'Abuja', businessName: 'Local Shop', viewsCount: 4, createdAt: 1 } as MarketplaceItem;
  const offer = { id: 'same', title: 'Phone', category: ad.category, price: 70000 } as MarketLink;
  const all: MarketFilters = { q: '', state: '', category: 'All', condition: 'All', price: 'all', sort: 'featured' };

  it('preserves source identity, alternates results and retains both tails', () => {
    const latest = { ...ad, id: 'new', createdAt: 2 };
    const second = { ...offer, id: 'second' };
    assert.deepEqual(combineListings([ad, latest], [offer], 'featured').map(e => [e.kind, e.item.id]),
      [['member', 'new'], ['web', 'same'], ['member', 'same']]);
    assert.deepEqual(combineListings([ad], [offer, second], 'featured').map(e => e.kind), ['member', 'web', 'web']);
    assert.deepEqual(combineListings([], [offer], 'featured'), [{ kind: 'web', item: offer }]);
    assert.equal(combineListings([{ ...ad, featured: true }, latest], [], 'featured')[0].item.id, ad.id);
  });

  it('sorts across providers, keeping unpriced offers last and member views separate', () => {
    const unpriced = { ...offer, id: 'unknown', price: null };
    const sort = (by: MarketFilters['sort']) => combineListings([ad], [unpriced, offer], by).map(e => e.item.price);
    assert.deepEqual(sort('priceAsc'), [70000, 100000, null]);
    assert.deepEqual(sort('priceDesc'), [100000, 70000, null]);
    assert.equal(sort('views')[0], 100000);
  });

  it('respects publication, seller, state, budget and condition filters on member ads', () => {
    const find = (filters: Partial<MarketFilters>) => memberResults([ad, { ...ad, status: 'pending' }], { ...all, ...filters });
    assert.deepEqual(find({ q: 'NaijaPages', state: 'FCT', price: '100k-500k', condition: 'Brand New' }), [ad]);
    assert.deepEqual(find({ q: '  LOCAL shop  ' }), [ad]);
    assert.deepEqual(find({ price: 'under100k' }), []);
    assert.deepEqual(find({ category: 'Vehicles' }), []);
    assert.deepEqual(find({ condition: 'Refurbished' }), []);
    assert.deepEqual(find({ state: 'Lagos' }), []);
    assert.deepEqual(find({ q: 'Jiji' }), []);
  });

  it('maps Nigerian places by whole names and leaves unrecognised places unassigned', () => {
    assert.ok(marketAreas('Lagos').includes('ikeja'));
    assert.equal(marketState('Wuse II'), 'FCT');
    assert.equal(marketState('Port Harcourt'), 'Rivers');
    assert.equal(marketState('Ibadan'), 'Oyo');
    assert.equal(marketState('Somewhere, Lagos State'), 'Lagos');
    assert.equal(marketState('New Lagos Market'), '');
  });
});
