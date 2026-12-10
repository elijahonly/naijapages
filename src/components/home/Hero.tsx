import { ArrowRight, ShoppingBag } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useData } from '../../context/DataContext';
import { getStateByKey } from '../../lib/places';
import { paths } from '../../lib/router';
import { summariseByState, toMapStats } from '../../lib/stateStats';
import { NigeriaAtlas } from '../map/NigeriaAtlas';
import { SearchBox } from '../search/SearchBox';
import { Container } from '../ui/Container';
import { StageBackdrop } from '../ui/PageBand';
import { Link } from '../ui/Link';
import { POPULAR_PLACES } from './categoryMeta';
import { StateCard } from './StateCard';

/**
 * The first thing anyone sees: a sculpted map of Nigeria, one sentence about what NaijaPages is for, and search.
 * Everything on the map comes from the real directory; with no listings it is a calm, even relief.
 */
export function Hero() {
  const { businesses, marketplaceItems } = useData();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const adCount = useMemo(() => marketplaceItems.filter((i) => !i.status || i.status === 'active').length, [marketplaceItems]);

  const summaries = useMemo(() => summariseByState(businesses), [businesses]);
  const stats = useMemo(() => toMapStats(summaries), [summaries]);
  const selected = selectedKey ? (getStateByKey(selectedKey) ?? null) : null;

  return (
    <section data-hero aria-labelledby="hero-title" className="surface-dark relative isolate -mt-[4.25rem] overflow-hidden rounded-b-[2rem] bg-ink-950 text-ivory sm:rounded-b-[3rem]">
      <StageBackdrop variant="hero" />

      <Container className="grid grid-cols-1 pb-6 pt-[5.5rem] sm:pt-28 lg:min-h-[clamp(780px,100svh,1040px)] lg:grid-cols-12 lg:items-center lg:pb-16 lg:pt-28">
        <div className="relative z-10 lg:col-span-5">
          <h1 id="hero-title" className="type-display text-[clamp(2.7rem,5.6vw,5rem)] text-ivory">
            Discover Nigeria, one place at a time.
          </h1>
          <p className="mt-5 max-w-md text-base leading-relaxed text-ivory/70 sm:text-[17px]">
            Find businesses, services and places across all 36 states and the FCT, then call or message them directly.
          </p>

          <SearchBox variant="hero" inputId="hero-search" scope={selected} onClearScope={() => setSelectedKey(null)} className="mt-7 max-w-xl sm:mt-8 lg:max-w-[28rem]" />

          <p className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-ivory/65">
            <span>Popular</span>
            {POPULAR_PLACES.slice(0, 4).map((p) => (
              <Link key={p.stateKey} to={paths.state(p.stateKey)} className="rounded text-ivory/90 underline decoration-ivory/25 underline-offset-4 transition hover:decoration-brass-300">
                {p.label}
              </Link>
            ))}
          </p>

          {/* The second way in: the marketplace. A glass card rather than a button, so search keeps the hero's one brass action. */}
          <Link
            to={paths.marketplace}
            className="market-sheen group mt-7 flex max-w-xl items-center gap-4 rounded-2xl bg-white/[0.06] p-3 pr-5 ring-1 ring-inset ring-white/[0.12] backdrop-blur-md transition-[background-color,box-shadow] duration-300 hover:bg-white/[0.1] hover:ring-brass-400/50 sm:mt-8 lg:max-w-[28rem]"
          >
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-brass-400/15 text-brass-300 ring-1 ring-inset ring-brass-300/25 transition-colors group-hover:bg-brass-400 group-hover:text-ink-950">
              <ShoppingBag className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-ivory">Shop the NaijaPages Marketplace</span>
              <span className="mt-0.5 block truncate text-[13px] text-ivory/60">
                {adCount > 0 ? (
                  <>
                    {adCount.toLocaleString('en-NG')} {adCount === 1 ? 'ad' : 'ads'} for sale
                    <span className="hidden sm:inline">: phones, cars, fashion and more</span>
                  </>
                ) : (
                  'Phones, cars, fashion and more'
                )}
              </span>
            </span>
            <ArrowRight className="h-4 w-4 shrink-0 text-ivory/55 transition group-hover:translate-x-0.5 group-hover:text-brass-300" aria-hidden="true" />
          </Link>
        </div>
      </Container>

      {/* The map. On wide screens it bleeds off the right edge, behind the text column; on phones it sits under the search. */}
      <div className="relative z-0 mx-auto h-[min(94vw,430px)] w-full px-2 sm:px-6 lg:absolute lg:bottom-[7.75rem] lg:right-0 lg:top-[4.25rem] lg:mt-0 lg:h-auto lg:w-[58%] lg:px-0">
        <NigeriaAtlas className="h-full w-full" stats={stats} selectedKey={selectedKey} onSelect={setSelectedKey} />
      </div>

      <div className="relative z-10 pb-8 pt-3 lg:pointer-events-none lg:absolute lg:inset-x-0 lg:bottom-8 lg:pb-0 lg:pt-0">
        <Container className="lg:flex lg:justify-end">
          <StateCard
            selected={selected}
            summary={selected ? summaries.get(selected.key) : undefined}
            anyListings={summaries.size > 0}
            onSelect={setSelectedKey}
            className="lg:pointer-events-auto lg:max-w-[46rem]"
          />
        </Container>
      </div>
    </section>
  );
}
