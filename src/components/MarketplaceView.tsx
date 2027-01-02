import React, { useState, useMemo } from 'react';
import { Search, ShieldCheck, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import type { MarketplaceItem, MarketplaceCategory } from '../types';
import { combineListings, memberResults } from '../data/marketplaceFeed';
import type { MarketSort } from '../data/marketFilters';
import { useMarketLinks } from '../services/useMarketLinks';
import { MarketLinkCard } from './MarketLinks';
import { Button } from './ui/Button';
import { MARKETPLACE_CATEGORIES, MARKETPLACE_SAFETY_TIPS } from '../data/marketplaceData';
import { STATES_DATA } from '../data/nigeriaData';
import { MarketplaceCard } from './MarketplaceCard';
import { pickDaily, useDayKey } from '../lib/daily';
import { FEATURED_AD_COUNT } from '../lib/config';

interface MarketplaceViewProps {
  items: MarketplaceItem[];
  ready: boolean;
  onSelectItem: (item: MarketplaceItem) => void;
  onOpenPostAd: () => void;
  onOpenSellerBusiness?: (businessId: string) => void;
  initialCategory?: MarketplaceCategory | 'All';
  selectedStateFilter?: string;
}

export const MarketplaceView: React.FC<MarketplaceViewProps> = ({
  items,
  ready,
  onSelectItem,
  onOpenPostAd,
  onOpenSellerBusiness,
  initialCategory = 'All',
  selectedStateFilter = '',
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<MarketplaceCategory | 'All'>(initialCategory);
  const [selectedState, setSelectedState] = useState(selectedStateFilter);
  const [selectedCondition, setSelectedCondition] = useState<string>('All');
  const [priceRange, setPriceRange] = useState<string>('all');
  const [sortBy, setSortBy] = useState<MarketSort>('featured');
  const [showFilters, setShowFilters] = useState(false);
  const [showSafetyModal, setShowSafetyModal] = useState(false);

  // "TOP" ads rotate daily: a random selection of live ads, the same for every visitor until midnight (WAT).
  const today = useDayKey();
  const displayItems = useMemo(() => {
    const topIds = new Set(pickDaily(items, (i) => i.id, FEATURED_AD_COUNT, today, 'ads').map((i) => i.id));
    return items.map((i) => (topIds.has(i.id) === !!i.featured ? i : { ...i, featured: topIds.has(i.id) }));
  }, [items, today]);

  const filters = useMemo(() => ({
    q: searchTerm, category: selectedCategory, state: selectedState,
    condition: selectedCondition, price: priceRange, sort: sortBy,
  }), [searchTerm, selectedCategory, selectedState, selectedCondition, priceRange, sortBy]);
  const web = useMarketLinks(filters);
  const local = useMemo(() => memberResults(displayItems, filters), [displayItems, filters]);
  const results = useMemo(() => combineListings(local, web.items, sortBy), [local, web.items, sortBy]);
  const total = local.length + web.total;
  const loading = web.loading || !ready;

  const resetFilters = () => {
    setSearchTerm('');
    setSelectedCategory('All');
    setSelectedState('');
    setSelectedCondition('All');
    setPriceRange('all');
    setSortBy('featured');
  };

  const hasActiveFilters = searchTerm || selectedCategory !== 'All' || selectedState || selectedCondition !== 'All' || priceRange !== 'all';

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex-1 text-xs text-ink-600 sm:text-sm dark:text-ink-300">Confirm the price and availability before paying.</p>
        <button
          type="button"
          onClick={() => setShowSafetyModal(true)}
          className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-xs sm:px-4 sm:text-sm font-semibold text-ink-800 ring-1 ring-inset ring-ink-200 transition-colors hover:bg-ink-100 dark:text-ink-100 dark:ring-ink-700 dark:hover:bg-ink-800"
        >
          <ShieldCheck className="h-4 w-4 text-jade-600" aria-hidden="true" />
          Safety tips
        </button>
      </div>

      {/* Categories Bar */}
      <div>
        <div role="group" aria-label="Category" className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none lg:flex-wrap">
          {MARKETPLACE_CATEGORIES.map((cat) => {
            const isActive = selectedCategory === cat.key;
            return (
              <button
                key={cat.key}
                type="button"
                aria-pressed={isActive}
                onClick={() => setSelectedCategory(cat.key)}
                className={`inline-flex h-9 shrink-0 items-center rounded-full px-3 text-[13px] font-medium whitespace-nowrap transition-colors ${
                  isActive
                    ? 'bg-ink-900 text-white dark:bg-ivory dark:text-ink-950'
                    : 'bg-white text-ink-700 ring-1 ring-inset ring-ink-200 hover:ring-ink-300 dark:bg-ink-900 dark:text-ink-200 dark:ring-ink-700'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Search & Filter Controls */}
      <div className="bg-white dark:bg-slate-900 rounded-xl p-3 sm:p-4 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
        {/* Search Input */}
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            aria-label="Search marketplace"
            maxLength={80}
            placeholder="Search by product, seller, area or website"
            className="w-full pl-10 pr-9 py-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-900 dark:text-white outline-none focus:border-emerald-500 transition-colors"
          />
          {searchTerm && (
            <button
              aria-label="Clear search"
              onClick={() => setSearchTerm('')}
              className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Filter Dropdowns Row */}
        <div
          id="market-filters"
          className={(showFilters ? 'grid' : 'hidden') + ' grid-cols-2 gap-2.5 text-xs sm:grid sm:grid-cols-4'}
        >
          {/* State Filter */}
          <div>
            <label htmlFor="mp-state" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Location / State
            </label>
            <select
              id="mp-state"
              value={selectedState}
              onChange={(e) => setSelectedState(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-slate-800 dark:text-slate-200 outline-none font-medium cursor-pointer"
            >
              <option value="">All Nigeria</option>
              {STATES_DATA.map((st) => (
                <option key={st.key} value={st.name}>{st.name}</option>
              ))}
            </select>
          </div>

          {/* Condition Filter */}
          <div>
            <label htmlFor="mp-condition" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Condition
            </label>
            <select
              id="mp-condition"
              value={selectedCondition}
              onChange={(e) => setSelectedCondition(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-slate-800 dark:text-slate-200 outline-none font-medium cursor-pointer"
            >
              <option value="All">All Conditions</option>
              <option value="Brand New">Brand New</option>
              <option value="Foreign Used (Tokunbo)">Foreign Used (Tokunbo)</option>
              <option value="Nigerian Used">Nigerian Used</option>
              <option value="Refurbished">Refurbished</option>
            </select>
          </div>

          {/* Price Range */}
          <div>
            <label htmlFor="mp-price" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Price Range
            </label>
            <select
              id="mp-price"
              value={priceRange}
              onChange={(e) => setPriceRange(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-slate-800 dark:text-slate-200 outline-none font-medium cursor-pointer"
            >
              <option value="all">Any Price</option>
              <option value="under100k">Under ₦100,000</option>
              <option value="100k-500k">₦100,000 – ₦500,000</option>
              <option value="500k-2m">₦500,000 – ₦2,000,000</option>
              <option value="over2m">Above ₦2,000,000</option>
            </select>
          </div>

          {/* Sort */}
          <div>
            <label htmlFor="mp-sort" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Sort By
            </label>
            <select
              id="mp-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as MarketSort)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-slate-800 dark:text-slate-200 outline-none font-medium cursor-pointer"
            >
              <option value="featured">Recommended</option>
              <option value="priceAsc">Price: Low to High</option>
              <option value="priceDesc">Price: High to Low</option>
              <option value="views">Most Viewed</option>
            </select>
          </div>
        </div>

        {/* Active Filter Tags */}
        {hasActiveFilters && (
          <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Active filters:</span>
              {selectedCategory !== 'All' && (
                <span className="bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200 px-2 py-0.5 rounded-md font-bold">
                  {selectedCategory}
                </span>
              )}
              {selectedState && (
                <span className="bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-200 px-2 py-0.5 rounded-md font-bold">
                  {selectedState}
                </span>
              )}
              {selectedCondition !== 'All' && (
                <span className="bg-purple-100 dark:bg-purple-950 text-purple-800 dark:text-purple-200 px-2 py-0.5 rounded-md font-bold">
                  {selectedCondition}
                </span>
              )}
              {priceRange !== 'all' && (
                <span className="bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200 px-2 py-0.5 rounded-md font-bold">
                  Price Filtered
                </span>
              )}
            </div>

            <button
              onClick={resetFilters}
              className="text-xs text-rose-600 dark:text-rose-400 hover:underline font-bold flex items-center gap-1 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset all</span>
            </button>
          </div>
        )}
      </div>

      {/* Results Count Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
            {selectedCategory === 'All' ? 'All listings' : selectedCategory}
          </h2>
          <span className="shrink-0 text-xs font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded-full">
            {loading && !web.items.length ? '…' : total.toLocaleString('en-NG')}
          </span>
        </div>

        <button
          type="button"
          aria-controls="market-filters"
          aria-expanded={showFilters}
          onClick={() => setShowFilters(open => !open)}
          className="flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-ink-800 ring-1 ring-inset ring-ink-200 sm:hidden dark:text-ink-100 dark:ring-ink-700"
        >
          <SlidersHorizontal size={15} aria-hidden="true" />
          {showFilters ? 'Hide filters' : 'Filter & sort'}
        </button>
      </div>

      {selectedCondition !== 'All' && (
        <p className="text-sm text-ink-600 dark:text-ink-300">Showing only listings that specify this condition.</p>
      )}
      {web.retryAt && web.retryAt > Date.now() && (
        <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950">
          Marketplace checks have reached their daily write limit. You can still browse saved offers.
          {' '}New checks resume after {new Date(web.retryAt).toLocaleString('en-NG', {
            day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos',
          })} WAT.
        </p>
      )}
      {web.failed && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-950">
          Some offers couldn’t load. You can still browse the available listings.
          <Button size="sm" variant="outline" onClick={web.retry}>Retry</Button>
        </div>
      )}
      {results.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {results.slice(0, web.limit).map(entry => entry.kind === 'web' ? (
            <MarketLinkCard key={'web-' + entry.item.id} item={entry.item} />
          ) : (
            <MarketplaceCard
              key={'member-' + entry.item.id}
              item={entry.item}
              onSelect={onSelectItem}
              onOpenSellerBusiness={onOpenSellerBusiness}
            />
          ))}
        </div>
      )}
      {loading ? (
        <p role="status" className="text-center text-sm text-ink-500 dark:text-ink-300">Loading listings…</p>
      ) : !web.failed && !results.length ? (
        <div className="rounded-2xl border border-dashed border-ink-200 p-8 text-center dark:border-ink-700">
          <h3 className="mb-4 font-semibold text-ink-900 dark:text-white">
            {hasActiveFilters ? 'No listings match your search' : 'No marketplace listings yet'}
          </h3>
          {hasActiveFilters
            ? <Button variant="outline" onClick={resetFilters}>Clear filters</Button>
            : <Button onClick={onOpenPostAd}>Post a free ad</Button>}
        </div>
      ) : (!web.failed && web.more) || results.length > web.limit ? (
        <div className="flex justify-center">
          <Button variant="outline" onClick={web.loadMore}>Show more listings</Button>
        </div>
      ) : null}

      {/* Safety Modal Popup */}
      {showSafetyModal && (
        <div 
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowSafetyModal(false)}
        >
          <div 
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 max-w-md w-full rounded-2xl p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                <h3 className="font-bold text-base text-slate-900 dark:text-white">
                  Safe Trading on NaijaPages Marketplace
                </h3>
              </div>
              <button
                onClick={() => setShowSafetyModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-700 dark:text-slate-300">
              {MARKETPLACE_SAFETY_TIPS.map((tip, idx) => (
                <div key={idx} className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
                  <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 mb-1">
                    <span className="w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px]">
                      {idx + 1}
                    </span>
                    {tip.title}
                  </h4>
                  <p className="text-slate-600 dark:text-slate-400 pl-5">
                    {tip.desc}
                  </p>
                </div>
              ))}
            </div>

            <button
              onClick={() => setShowSafetyModal(false)}
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 rounded-xl text-xs cursor-pointer"
            >
              I Understand, Continue Browsing
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
