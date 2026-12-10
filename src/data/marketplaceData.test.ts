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
