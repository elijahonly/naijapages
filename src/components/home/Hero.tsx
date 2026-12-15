import { ArrowUpRight, BookOpen, ShoppingBag } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useData } from '../../context/DataContext';
import { getStateByKey } from '../../lib/places';
import { paths } from '../../lib/router';
import { summariseByState, toMapStats } from '../../lib/stateStats';
import { NigeriaAtlas } from '../map/NigeriaAtlas';
import { SearchBox } from '../search/SearchBox';
import { Container } from '../ui/Container';
import { Link } from '../ui/Link';
import { POPULAR_PLACES } from './categoryMeta';
import { StateCard } from './StateCard';

export function Hero() {
  const { businesses, ready, error } = useData();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const summaries = useMemo(() => summariseByState(businesses), [businesses]);
  const stats = useMemo(() => toMapStats(summaries), [summaries]);
  const selected = selectedKey ? (getStateByKey(selectedKey) ?? null) : null;
  const loaded = ready && (!error || businesses.length > 0);

  return (
    <section data-hero aria-labelledby="hero-title" className="home-hero surface-dark relative isolate -mt-[4.3125rem] overflow-hidden text-white">
      <Container className="grid grid-cols-1 items-center gap-7 pb-8 pt-24 sm:pb-12 sm:pt-28 lg:grid-cols-[46%_54%] lg:gap-0 lg:pb-10 lg:pt-24">
        <div className="relative z-10 mx-auto w-full min-w-0 max-w-xl lg:mx-0 lg:pb-4">
          <p className="flex items-center gap-3 text-[11px] font-bold uppercase tracking-[0.18em] text-jade-300 sm:text-xs">
            <span aria-hidden="true" className="h-px w-8 bg-jade-300" />
            Nigeria’s business directory
          </p>
          <h1 id="hero-title" className="type-display mt-4 text-[clamp(2.45rem,11.1vw,4.9rem)] sm:mt-5 lg:text-[clamp(3.5rem,5.55vw,4.6rem)]">
            Find businesses<br />across <em className="text-jade-300">Nigeria.</em>
          </h1>
          <p className="mt-4 max-w-[27rem] text-[15px] leading-relaxed text-white/75 sm:mt-6 sm:text-[17px]">
            Discover shops and services in all 36 states and the FCT. Call or message businesses directly.
          </p>

          <SearchBox
            variant="home"
            inputId="hero-search"
            scope={selected}
            onClearScope={() => setSelectedKey(null)}
            placeholder={selected ? 'Search' : 'Business, service or place'}
            className="mt-6 max-w-lg sm:mt-8"
          />

          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs sm:gap-x-4 sm:text-sm">
            <span className="text-white/65">Popular</span>
            {POPULAR_PLACES.slice(0, 4).map((p) => (
              <Link key={p.stateKey} to={paths.state(p.stateKey)} className="rounded py-1 font-medium text-white/90 underline decoration-white/25 underline-offset-4 transition hover:text-jade-200 hover:decoration-jade-300">
                {p.label}
              </Link>
            ))}
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-3 text-[13px] font-semibold sm:mt-9 sm:gap-6 sm:text-sm">
            <Link to={paths.explore} className="flex items-center gap-2 rounded py-1 transition hover:text-jade-200">
              <BookOpen className="size-[18px] text-jade-300" aria-hidden="true" />
              Browse directory
              <ArrowUpRight className="hidden size-3.5 min-[380px]:block" aria-hidden="true" />
            </Link>
            <span aria-hidden="true" className="h-4 w-px bg-white/20" />
            <Link to={paths.marketplace} className="flex items-center gap-2 rounded py-1 transition hover:text-jade-200">
              <ShoppingBag className="size-[18px] text-jade-300" aria-hidden="true" />
              Marketplace
              <ArrowUpRight className="hidden size-3.5 min-[380px]:block" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <div className="relative mx-auto w-full max-w-[40rem] min-w-0 lg:pl-5">
          <div aria-hidden="true" className="atlas-grid" />
          <NigeriaAtlas
            className="h-[min(79vw,30rem)] w-full lg:h-[clamp(25rem,37vw,30rem)]"
            stats={stats}
            loaded={loaded}
            selectedKey={selectedKey}
            onSelect={setSelectedKey}
          />
          <StateCard
            selected={selected}
            summary={selected ? summaries.get(selected.key) : undefined}
            loaded={loaded}
            onSelect={setSelectedKey}
          />
        </div>
      </Container>
    </section>
  );
}
