import { Building2, Plus, RotateCcw, SearchX, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BusinessCard } from '../components/BusinessCard';
import { FilterBar, type ResultsLayout } from '../components/explore/FilterBar';
import { Pagination } from '../components/Pagination';
import { SearchBox } from '../components/search/SearchBox';
import { SplitMapView } from '../components/SplitMapView';
import { NigeriaAtlas } from '../components/map/NigeriaAtlas';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Button } from '../components/ui/Button';
import { Container } from '../components/ui/Container';
import { EmptyState } from '../components/ui/EmptyState';
import { PageBand } from '../components/ui/PageBand';
import { Skeleton } from '../components/ui/Skeleton';
import { Link } from '../components/ui/Link';
import { useData } from '../context/DataContext';
import { useUi } from '../context/UiContext';
import { STATES_DATA, ZONES } from '../data/nigeriaData';
import { useLocalStorage } from '../hooks/useLocalStorage';
import { DEFAULT_FILTERS, type ExploreFilters, applyFilters, exploreUrl, filtersFromParams, hasActiveFilters, toBusinessFilterState } from '../lib/exploreQuery';
import { getStateByKey, resolveState } from '../lib/places';
import { navigate, paths, replaceQuery, useQueryParams, useRoute } from '../lib/router';
import { type DirectoryCategory, resolveCategory } from '../lib/search';
import { breadcrumbJsonLd, collectionJsonLd, useSeo } from '../lib/seo';
import { summariseByState, toMapStats, type StateSummary } from '../lib/stateStats';
import { filterAndSortBusinesses } from '../services/directory';
import type { StateInfo } from '../types';
import { NotFoundPage } from './NotFoundPage';

const STATE_ZONE_MAP = Object.fromEntries(STATES_DATA.map((s) => [s.name.toLowerCase(), s.zone]));
const stateLabel = (s: StateInfo) => (s.name === 'FCT' ? 'Abuja (FCT)' : s.name);

/** One page for three URLs: /explore (search), /states/:key and /categories/:key. The path fixes a filter; the query does the rest. */
export function ExplorePage() {
  const route = useRoute();
  if (route.name === 'state') {
    const info = getStateByKey(route.key);
    return info ? <ExploreView key={`s-${info.key}`} stateInfo={info} /> : <NotFoundPage />;
  }
  if (route.name === 'category') {
    const cat = resolveCategory(route.key);
    return cat ? <ExploreView key={`c-${cat.key}`} categoryInfo={cat} /> : <NotFoundPage />;
  }
  return <ExploreView />;
}

function ExploreView({ stateInfo, categoryInfo }: { stateInfo?: StateInfo; categoryInfo?: DirectoryCategory }) {
  const params = useQueryParams();
  const ui = useUi();
  const { businesses, ready, error, refresh } = useData();

  const preset = useMemo<Partial<ExploreFilters>>(() => ({ ...(stateInfo ? { state: stateInfo.name } : {}), ...(categoryInfo ? { category: categoryInfo.key } : {}) }), [stateInfo, categoryInfo]);
  const omit = useMemo(() => [...(stateInfo ? (['state'] as const) : []), ...(categoryInfo ? (['category'] as const) : [])], [stateInfo, categoryInfo]);
  const filters = useMemo(() => filtersFromParams(params, preset), [params, preset]);
  const lockedState = Boolean(stateInfo);
  const lockedCategory = Boolean(categoryInfo);

  const update = (patch: Partial<ExploreFilters>) => replaceQuery(applyFilters(new URLSearchParams(window.location.search), { ...filters, ...patch, ...preset }, omit));
  const reset = () => replaceQuery(applyFilters(new URLSearchParams(window.location.search), { ...DEFAULT_FILTERS, sort: filters.sort, ...preset }, omit));
  const canReset = hasActiveFilters(filters, omit);

  const [layout, setLayout] = useLocalStorage<ResultsLayout>('naijapages_results_layout', 'split');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const [selected, setSelected] = useState<(typeof businesses)[number] | null>(null);

  const signature = JSON.stringify(filters);
  useEffect(() => setPage(1), [signature]);

  const filterState = useMemo(() => toBusinessFilterState(filters, ui.bookmarks), [filters, ui.bookmarks]);
  const filtered = useMemo(() => filterAndSortBusinesses(businesses, filterState, STATE_ZONE_MAP), [businesses, filterState]);
  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (lockedCategory) return counts;
    for (const b of filterAndSortBusinesses(businesses, { ...filterState, selectedCategory: 'All' }, STATE_ZONE_MAP)) {
      const k = b.category.toLowerCase();
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return counts;
  }, [businesses, filterState, lockedCategory]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const shown = useMemo(() => filtered.slice((page - 1) * pageSize, page * pageSize), [filtered, page, pageSize]);

  // Keep the pinned business valid as results change.
  useEffect(() => {
    if (shown.length === 0) setSelected((s) => (s === null ? s : null));
    else setSelected((s) => (s && filtered.some((b) => b.id === s.id) ? s : shown[0]));
  }, [shown, filtered]);

  const goToPage = useCallback(
    (next: number) => {
      setPage(next);
      document.getElementById('results')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    },
    [],
  );

  // ---- Page identity ---------------------------------------------------------------------------------------------
  const summaries = useMemo(() => stateInfo ? summariseByState(businesses) : new Map<string, StateSummary>(), [businesses, stateInfo]);
  const stats = useMemo(() => toMapStats(summaries), [summaries]);
  const summary = stateInfo ? summaries.get(stateInfo.key) : undefined;
  const extraParams = [...params.keys()].some((k) => k !== 'b' && k !== 'atlas');
  const heading = stateInfo ? `Businesses in ${stateLabel(stateInfo)}` : categoryInfo ? categoryInfo.label : 'Explore businesses';
  const seoPath = stateInfo ? paths.state(stateInfo.key) : categoryInfo ? paths.category(categoryInfo.key) : paths.explore;
  const description = stateInfo
    ? `Find businesses in ${stateLabel(stateInfo)}, Nigeria. Browse by category or area in the ${ZONES[stateInfo.zone].name} region, then call or message a business directly on NaijaPages.`
    : categoryInfo
      ? `Browse ${categoryInfo.label.toLowerCase()} businesses across all 36 states and the FCT of Nigeria. Call or message them directly on NaijaPages.`
      : 'Search the NaijaPages directory: businesses and services across all 36 states and the FCT of Nigeria, with direct phone and WhatsApp contact.';
  const trail = [
    { label: 'Home', to: paths.home },
    ...(stateInfo ? [{ label: 'Locations', to: paths.states }, { label: stateLabel(stateInfo) }] : categoryInfo ? [{ label: 'Explore', to: paths.explore }, { label: categoryInfo.label }] : [{ label: 'Explore' }]),
  ];

  useSeo({
    title: stateInfo ? `${heading} | NaijaPages` : categoryInfo ? `${categoryInfo.label} businesses in Nigeria | NaijaPages` : 'Explore businesses across Nigeria | NaijaPages',
    description,
    path: seoPath,
    // Filtered and searched views are for people, not for the index; the clean pages above carry the ranking.
    noindex: extraParams,
    jsonLd:
      stateInfo || categoryInfo
        ? [
            collectionJsonLd({ name: heading, description, path: seoPath, about: stateInfo ? { type: 'State', name: stateInfo.name } : undefined }),
            breadcrumbJsonLd(trail.map((c, i) => ({ name: c.label, path: c.to ?? (i === trail.length - 1 ? seoPath : paths.home) }))),
          ]
        : undefined,
  });

  // ---- Active filter chips ---------------------------------------------------------------------------------------
  const chips: Array<{ label: string; clear: () => void }> = [];
  if (filters.q) chips.push({ label: `“${filters.q}”`, clear: () => update({ q: '' }) });
  if (!lockedCategory && filters.category !== 'All') chips.push({ label: DEFAULT_LABEL(filters.category), clear: () => update({ category: 'All' }) });
  if (!lockedState && filters.state) chips.push({ label: filters.state === 'FCT' ? 'Abuja (FCT)' : filters.state, clear: () => update({ state: '', lga: '' }) });
  if (filters.lga) chips.push({ label: filters.lga, clear: () => update({ lga: '' }) });
  if (!filters.state && filters.zone !== 'ALL') chips.push({ label: `${ZONES[filters.zone].name} region`, clear: () => update({ zone: 'ALL' }) });
  if (filters.verified) chips.push({ label: 'Verified', clear: () => update({ verified: false }) });
  if (filters.whatsapp) chips.push({ label: 'WhatsApp', clear: () => update({ whatsapp: false }) });
  if (filters.rated) chips.push({ label: '4.5 and up', clear: () => update({ rated: false }) });
  if (filters.saved) chips.push({ label: 'Saved', clear: () => update({ saved: false }) });

  const empty = filtered.length === 0;
  const loading = !ready && businesses.length === 0;

  return (
    <>
      <PageBand innerClassName={stateInfo ? 'state-hero pb-9 sm:pb-10' : undefined}>
        {stateInfo && <div aria-hidden="true" className="home-hero absolute inset-0 -z-10" />}
        <Breadcrumbs trail={trail} className="text-ivory/65 [&_a:hover]:text-ivory" />
        <div className={stateInfo ? 'mt-4 grid items-center gap-5 lg:grid-cols-[1.25fr_1fr] lg:gap-10' : 'mt-6'}>
          <div className="relative z-10 min-w-0 max-w-2xl">
            {stateInfo && <p className="mb-2 text-xs font-bold uppercase tracking-[0.16em] text-jade-300">{ZONES[stateInfo.zone].name} region</p>}
            <h1 className="type-display text-[clamp(2.4rem,5.4vw,4.5rem)]">{heading}</h1>
            <p className="mt-4 text-base text-ivory/70 sm:text-[17px]">
              {stateInfo && (
                <>
                  Capital: <span className="text-ivory/90">{stateInfo.capital}</span>.{' '}
                  {summary ? `${summary.count.toLocaleString('en-NG')} ${summary.count === 1 ? 'business' : 'businesses'} listed${summary.verified ? `, ${summary.verified.toLocaleString('en-NG')} verified` : ''}.` : ready ? 'No businesses are listed here yet.' : ''}
                </>
              )}
              {categoryInfo && 'Businesses in this category, across every state.'}
              {!stateInfo && !categoryInfo && 'Search by name, category or place. Try “pharmacy in Ikeja”.'}
            </p>
            <SearchBox
              key={`${filters.q}|${stateInfo?.key ?? ''}`}
              variant={stateInfo ? 'home' : 'hero'}
              placeholder={stateInfo ? 'Search' : undefined}
              inputId="explore-search"
              initialValue={filters.q}
              scope={stateInfo ?? null}
              onClearScope={() => navigate(exploreUrl({ q: filters.q }))}
              className="mt-7"
            />
          </div>
          {stateInfo && (
            <div className="relative mx-auto w-full min-w-0 max-w-xl">
              <div aria-hidden="true" className="atlas-grid" />
              <NigeriaAtlas
                stateInfo={stateInfo}
                stats={stats}
                loaded={ready}
                className="h-[clamp(14rem,64vw,19rem)] w-full lg:h-[clamp(18rem,25vw,22rem)]"
              />
            </div>
          )}
        </div>
      </PageBand>

      <FilterBar
        filters={filters}
        lockedState={lockedState}
        lockedCategory={lockedCategory}
        onChange={update}
        onReset={reset}
        canReset={canReset}
        categoryCounts={categoryCounts}
        layout={layout}
        onLayoutChange={setLayout}
      />

      <Container as="section" id="results" tabIndex={-1} aria-label="Results" className="scroll-mt-40 py-8 sm:py-10">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <h2 aria-live="polite" className="text-lg font-semibold text-ink-900 dark:text-white">
            {loading ? 'Loading businesses' : `${filtered.length} ${filtered.length === 1 ? 'business' : 'businesses'}`}
            {!loading && totalPages > 1 && <span className="font-normal text-ink-500 dark:text-ink-300">, page {page} of {totalPages}</span>}
          </h2>
          {chips.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Active filters">
              {chips.map((c) => (
                <li key={c.label}>
                  <button
                    type="button"
                    onClick={c.clear}
                    className="group inline-flex items-center gap-1.5 rounded-full bg-jade-50 py-1 pl-3 pr-2 text-[13px] font-semibold text-jade-800 hover:bg-jade-100 dark:bg-jade-950 dark:text-jade-200"
                  >
                    {c.label}
                    <X className="h-3.5 w-3.5 opacity-60 group-hover:opacity-100" aria-hidden="true" />
                    <span className="sr-only">Remove filter</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {stateInfo && !loading && (
          <p className="mt-4 max-w-3xl text-[15px] leading-relaxed text-ink-600 dark:text-ink-300">
            {stateInfo.name === 'FCT' ? 'Abuja, the Federal Capital Territory,' : `${stateInfo.name} State`} is in Nigeria’s {ZONES[stateInfo.zone].name} region and its capital is {stateInfo.capital}. Browse by category or area, then call or message a business directly.
          </p>
        )}
        {categoryInfo && !loading && <WhereListed categoryKey={categoryInfo.key} />}

        <div className="mt-6">
          {loading ? (
            <ul className="space-y-4" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <li key={i}>
                  <Skeleton className="h-44 w-full rounded-3xl" />
                </li>
              ))}
            </ul>
          ) : error && businesses.length === 0 ? (
            <EmptyState icon={<SearchX className="h-6 w-6" />} title="We couldn’t load the directory" actions={<Button leading={<RotateCcw className="h-4 w-4" />} onClick={() => void refresh()}>Try again</Button>}>
              Please check your connection and try again.
            </EmptyState>
          ) : empty ? (
            <ResultsEmpty
              noBusinessesAtAll={businesses.length === 0}
              saved={filters.saved}
              place={stateInfo?.name ?? filters.state}
              category={categoryInfo?.label}
              canReset={canReset}
              onReset={reset}
              onList={ui.openAddBusiness}
            />
          ) : layout === 'split' ? (
            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
              <ul className="space-y-4 lg:col-span-7">
                {shown.map((b) => (
                  <li key={b.id}>
                    <CardFor business={b} selected={selected?.id === b.id} onSelect={() => setSelected(b)} />
                  </li>
                ))}
              </ul>
              <div className="hidden lg:col-span-5 lg:block">
                <SplitMapView selectedBusiness={selected} activeState={filters.state} onViewDetails={ui.openBusiness} />
              </div>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {shown.map((b) => (
                <li key={b.id}>
                  <CardFor business={b} selected={false} onSelect={() => undefined} />
                </li>
              ))}
            </ul>
          )}
        </div>

        {!loading && !empty && <Pagination currentPage={page} totalItems={filtered.length} pageSize={pageSize} onPageChange={goToPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />}
      </Container>
    </>
  );
}

const DEFAULT_LABEL = (key: string) => resolveCategory(key)?.label ?? key;

function CardFor({ business, selected, onSelect }: { business: Parameters<typeof BusinessCard>[0]['business']; selected: boolean; onSelect: () => void }) {
  const ui = useUi();
  return (
    <BusinessCard
      business={business}
      isSelected={selected}
      isBookmarked={ui.bookmarks.includes(business.id)}
      onSelect={onSelect}
      onViewDetails={() => ui.openBusiness(business)}
      onToggleBookmark={() => ui.toggleBookmark(business.id)}
      onShare={() => ui.openShare(business)}
      onOpenQr={() => ui.openQr(business)}
    />
  );
}

/** On a category page: the states where it actually has listings, as links. Real counts only. */
function WhereListed({ categoryKey }: { categoryKey: string }) {
  const { businesses } = useData();
  const rows = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of businesses) {
      if (b.category.toLowerCase() !== categoryKey.toLowerCase()) continue;
      const s = resolveState(b.state);
      if (s) counts.set(s.key, (counts.get(s.key) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [businesses, categoryKey]);
  if (rows.length === 0) return null;
  return (
    <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[15px] text-ink-600 dark:text-ink-300">
      <span className="font-semibold text-ink-900 dark:text-white">Listed in</span>
      {rows.map(([key, n]) => {
        const s = getStateByKey(key)!;
        return (
          <Link key={key} to={exploreUrl({ category: categoryKey, state: s.name })} className="underline decoration-ink-300 underline-offset-4 hover:decoration-jade-600">
            {stateLabel(s)} <span className="tabular-nums text-ink-500 dark:text-ink-300">({n})</span>
          </Link>
        );
      })}
    </p>
  );
}

function ResultsEmpty({ noBusinessesAtAll, saved, place, category, canReset, onReset, onList }: { noBusinessesAtAll: boolean; saved: boolean; place?: string; category?: string; canReset: boolean; onReset: () => void; onList: () => void }) {
  const list = (
    <Button variant="brass" leading={<Plus className="h-4 w-4" />} onClick={onList}>
      List your business
    </Button>
  );
  if (saved) {
    return (
      <EmptyState icon={<Building2 className="h-6 w-6" />} title="No saved businesses yet" actions={canReset ? <Button variant="outline" onClick={onReset}>Clear filters</Button> : undefined}>
        Tap the bookmark on a business to keep it here for later.
      </EmptyState>
    );
  }
  if (noBusinessesAtAll) {
    return (
      <EmptyState icon={<Building2 className="h-6 w-6" />} title="No businesses listed yet" actions={list}>
        NaijaPages only publishes genuine businesses submitted by registered members and reviewed by our team. Be the first to add yours.
      </EmptyState>
    );
  }
  if (!canReset) {
    return (
      <EmptyState icon={<Building2 className="h-6 w-6" />} title={`No businesses ${category ? `in ${category} ` : ''}${place ? `in ${place} ` : ''}yet`.replace(/\s+/g, ' ').trim()} actions={list}>
        Nothing has been listed here so far. If you run a business like this, you could be the first.
      </EmptyState>
    );
  }
  return (
    <EmptyState
      icon={<SearchX className="h-6 w-6" />}
      title="No businesses match these filters"
      actions={
        <>
          <Button variant="outline" leading={<RotateCcw className="h-4 w-4" />} onClick={onReset}>
            Clear filters
          </Button>
          {list}
        </>
      }
    >
      Try removing a filter, or searching a nearby area.
    </EmptyState>
  );
}

