import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { STATES_DATA } from '../data/nigeriaData.ts';
import { filterAndSortBusinesses } from '../services/directory.ts';
import type { Business } from '../types/index.ts';
import { DEFAULT_FILTERS, applyFilters, buildSearchUrl, exploreUrl, filtersFromParams, filtersToParams, hasActiveFilters, toBusinessFilterState } from './exploreQuery.ts';
import { countByStateKey, resolveState } from './places.ts';
import { buildSuggestions, findCategories, findPlaces, interpretQuery, resolveCategory } from './search.ts';
import { fold } from './text.ts';

const biz = (over: Partial<Business>): Business => ({
  id: 'b1',
  name: 'Test Biz',
  category: 'Food',
  state: 'Lagos',
  lga: 'Ikeja',
  address: '1 Test Street',
  phone: '08030000000',
  rating: 0,
  reviewsCount: 0,
  isVerified: false,
  ...over,
});

const zoneMap = Object.fromEntries(STATES_DATA.map((s) => [s.name.toLowerCase(), s.zone]));

describe('fold', () => {
  it('strips tone marks and dot-below letters so Nigerian names are findable', () => {
    assert.equal(fold('Ọlá Ìyá Kitchen'), 'ola iya kitchen');
    assert.equal(fold('Ṣẹ́gun'), 'segun');
    assert.equal(fold('Ọ̀yọ́'), 'oyo');
    assert.equal(fold('ƙɗɓ'), 'kdb');
    assert.equal(fold(undefined), '');
  });
});

describe('resolveState', () => {
  it('accepts names, keys, aliases and "… State"', () => {
    assert.equal(resolveState('Lagos')?.key, 'lagos');
    assert.equal(resolveState('lagos state')?.key, 'lagos');
    assert.equal(resolveState('Akwa-Ibom')?.key, 'akwa-ibom');
    assert.equal(resolveState('akwa ibom')?.key, 'akwa-ibom');
    assert.equal(resolveState('Abuja')?.key, 'fct');
    assert.equal(resolveState('FCT')?.key, 'fct');
    assert.equal(resolveState('Port Harcourt')?.key, 'rivers');
    assert.equal(resolveState('Ibadan')?.key, 'oyo');
    assert.equal(resolveState('Atlantis'), undefined);
    assert.equal(resolveState(''), undefined);
  });

  it('counts listings per canonical state even when members typed an alias', () => {
    const counts = countByStateKey([{ state: 'Abuja' }, { state: 'FCT' }, { state: 'Lagos State' }, { state: 'Nowhere' }]);
    assert.equal(counts.get('fct'), 2);
    assert.equal(counts.get('lagos'), 1);
    assert.equal(counts.size, 2);
  });
});

describe('interpretQuery', () => {
  it('splits "<what> in <where>"', () => {
    const r = interpretQuery('pharmacy in Ikeja');
    assert.equal(r.q, 'pharmacy');
    assert.equal(r.state?.key, 'lagos');
    assert.equal(r.lga, 'Ikeja');
    assert.equal(interpretQuery('hotels near Abuja').state?.key, 'fct');
    assert.equal(interpretQuery('hotels near Abuja').q, 'hotels');
    assert.equal(interpretQuery('bakery, Kano').q, 'bakery');
    assert.equal(interpretQuery('bakery, Kano').state?.key, 'kano');
  });

  it('treats a bare place as a location, not text', () => {
    assert.deepEqual(interpretQuery('Lagos').q, '');
    assert.equal(interpretQuery('Lagos').state?.key, 'lagos');
    assert.equal(interpretQuery('ikeja').lga, 'Ikeja');
  });

  it('leaves everything else exactly as typed', () => {
    assert.deepEqual(interpretQuery('bank in progress'), { q: 'bank in progress' });
    assert.deepEqual(interpretQuery('  pizza   place '), { q: 'pizza place' });
    assert.deepEqual(interpretQuery(''), { q: '' });
  });

  it('never guesses an ambiguous LGA', () => {
    const bassa = STATES_DATA.filter((s) => s.lgas.includes('Bassa'));
    if (bassa.length > 1) assert.equal(interpretQuery('Bassa').state, undefined);
  });
});

describe('category and place suggestions', () => {
  it('suggests categories from names and everyday words', () => {
    assert.equal(findCategories('pharm')[0]?.key, 'Health');
    assert.equal(findCategories('restaurant')[0]?.key, 'Food');
    assert.equal(findCategories('mechanic')[0]?.key, 'Auto');
    assert.equal(findCategories('x').length, 0, 'needs two characters');
    assert.equal(resolveCategory('food & restaurants')?.key, 'Food');
    assert.equal(resolveCategory('FOOD')?.key, 'Food');
  });

  it('ranks exact and prefix place matches first', () => {
    assert.equal(findPlaces('lagos')[0]?.kind, 'state');
    const kad = findPlaces('kad')[0];
    assert.equal(kad?.kind === 'state' && kad.state.key, 'kaduna');
    assert.equal(findPlaces('abuj')[0]?.kind === 'state' && (findPlaces('abuj')[0] as { state: { key: string } }).state.key, 'fct');
  });
});

describe('buildSuggestions', () => {
  const list = [
    biz({ id: '1', name: 'Ọlá Ìyá Kitchen', isVerified: true, rating: 4.8 }),
    biz({ id: '2', name: 'Kitchen Nightmares Cafe', rating: 3 }),
    biz({ id: '3', name: 'Lagos Gadgets', category: 'Tech' }),
  ];

  it('finds businesses regardless of tone marks, best match first', () => {
    const g = buildSuggestions('ola iya', list);
    assert.equal(g.businesses[0]?.kind === 'business' && g.businesses[0].business.id, '1');
  });

  it('ranks a name prefix above a mid-word match', () => {
    const g = buildSuggestions('kitchen', list);
    const ids = g.businesses.map((s) => s.kind === 'business' && s.business.id);
    assert.deepEqual(ids, ['2', '1'], 'prefix match first, word match second');
  });

  it('returns nothing for a single character and orders groups places, categories, businesses', () => {
    assert.equal(buildSuggestions('k', list).all.length, 0);
    const g = buildSuggestions('lagos', list);
    assert.equal(g.all[0]?.kind, 'place');
    assert.ok(g.all.findIndex((s) => s.kind === 'business') > g.all.findIndex((s) => s.kind === 'place'));
  });
});

describe('directory filtering with folded search', () => {
  const list = [biz({ id: '1', name: 'Ọlá Ìyá Kitchen' }), biz({ id: '2', name: 'Plain Place', state: 'Kano', lga: 'Fagge' })];
  const base = toBusinessFilterState({ ...DEFAULT_FILTERS }, []);

  it('matches names without the tone marks', () => {
    const r = filterAndSortBusinesses(list, { ...base, searchTerm: 'ola iya' }, zoneMap);
    assert.deepEqual(r.map((b) => b.id), ['1']);
  });

  it('still honours the Abuja/Port Harcourt/Ibadan state aliases', () => {
    const fct = biz({ id: '3', state: 'FCT' });
    assert.deepEqual(filterAndSortBusinesses([fct], { ...base, searchTerm: 'abuja' }, zoneMap).map((b) => b.id), ['3']);
  });
});

describe('explore URLs', () => {
  it('round-trips filters through the query string and omits defaults', () => {
    const f = { ...DEFAULT_FILTERS, q: 'pizza', state: 'Akwa Ibom', category: 'Food', verified: true, sort: 'newest' as const };
    const qs = filtersToParams(f).toString();
    assert.equal(qs, 'q=pizza&state=akwa-ibom&category=food&verified=1&sort=newest');
    assert.deepEqual(filtersFromParams(new URLSearchParams(qs)), f);
    assert.equal(filtersToParams(DEFAULT_FILTERS).toString(), '');
  });

  it('ignores junk values and lets the path preset win', () => {
    const f = filtersFromParams(new URLSearchParams('state=narnia&zone=XX&sort=cheapest&category=nonsense&verified=0'));
    assert.deepEqual(f, DEFAULT_FILTERS);
    assert.equal(filtersFromParams(new URLSearchParams('state=kano'), { state: 'Lagos' }).state, 'Lagos');
  });

  it('builds search URLs the way the hero search needs', () => {
    const lagos = resolveState('Lagos')!;
    assert.equal(buildSearchUrl('Lagos'), '/states/lagos');
    assert.equal(buildSearchUrl('pharmacy in Ikeja'), '/explore?q=pharmacy&state=lagos&lga=Ikeja');
    assert.equal(buildSearchUrl('pizza'), '/explore?q=pizza');
    assert.equal(buildSearchUrl('pizza', lagos), '/explore?q=pizza&state=lagos');
    assert.equal(buildSearchUrl('', lagos), '/states/lagos');
    assert.equal(buildSearchUrl(''), '/explore');
    assert.equal(exploreUrl({ category: 'Food' }), '/explore?category=food');
  });
});

describe('applyFilters', () => {
  it('rewrites filter keys but keeps unrelated parameters such as the open business', () => {
    const current = new URLSearchParams('q=old&verified=1&b=biz-9&atlas=svg');
    const next = applyFilters(current, { ...DEFAULT_FILTERS, q: 'new', category: 'Food' });
    assert.equal(next.get('q'), 'new');
    assert.equal(next.get('category'), 'food');
    assert.equal(next.get('verified'), null, 'a filter that is no longer set is removed');
    assert.equal(next.get('b'), 'biz-9');
    assert.equal(next.get('atlas'), 'svg');
  });

  it('does not write filters carried by the path', () => {
    const next = applyFilters(new URLSearchParams(), { ...DEFAULT_FILTERS, state: 'Lagos', category: 'Food' }, ['state']);
    assert.equal(next.get('state'), null);
    assert.equal(next.get('category'), 'food');
  });

  it('knows when anything narrows the results', () => {
    assert.equal(hasActiveFilters(DEFAULT_FILTERS), false);
    assert.equal(hasActiveFilters({ ...DEFAULT_FILTERS, sort: 'name' }), false, 'sorting does not narrow');
    assert.equal(hasActiveFilters({ ...DEFAULT_FILTERS, verified: true }), true);
    assert.equal(hasActiveFilters({ ...DEFAULT_FILTERS, state: 'Lagos' }, ['state']), false, 'the path-fixed state is ignored');
  });
});
