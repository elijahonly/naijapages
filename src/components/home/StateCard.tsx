import { ArrowUpRight, BadgeCheck, MapPin } from 'lucide-react';
import { STATES_DATA, ZONES } from '../../data/nigeriaData';
import { useUi } from '../../context/UiContext';
import { cn } from '../../lib/cn';
import { exploreUrl } from '../../lib/exploreQuery';
import { paths } from '../../lib/router';
import type { StateSummary } from '../../lib/stateStats';
import type { StateInfo } from '../../types';
import { ButtonLink } from '../ui/Button';
import { Link } from '../ui/Link';

interface StateCardProps {
  selected: StateInfo | null;
  summary: StateSummary | undefined;
  anyListings: boolean;
  onSelect: (key: string | null) => void;
  className?: string;
}

const label = (s: StateInfo) => (s.name === 'FCT' ? 'Abuja (FCT)' : s.name);

/**
 * Under the map. Stacked on phones, a single horizontal bar on desktop so it never covers the country.
 * With nothing selected it explains how to use the map and offers a plain state picker (the accessible, mobile-friendly
 * alternative). With a state selected it shows what the directory really holds there.
 */
export function StateCard({ selected, summary, anyListings, onSelect, className }: StateCardProps) {
  const ui = useUi();
  const count = summary?.count ?? 0;

  const picker = (
    <label className="relative block">
      <span className="sr-only">Choose a state</span>
      <select
        value={selected?.key ?? ''}
        onChange={(e) => onSelect(e.target.value || null)}
        className="h-11 w-full cursor-pointer appearance-none rounded-full bg-white/10 pl-4 pr-9 text-sm font-medium text-ivory ring-1 ring-inset ring-white/15 hover:bg-white/15 lg:w-[12.5rem] [&>option]:bg-ink-900 [&>option]:text-ivory"
      >
        <option value="">{selected ? 'Back to all Nigeria' : 'Choose a state'}</option>
        {STATES_DATA.map((s) => (
          <option key={s.key} value={s.key}>
            {label(s)}
          </option>
        ))}
      </select>
      <svg aria-hidden="true" viewBox="0 0 12 12" className="pointer-events-none absolute right-3.5 top-1/2 h-3 w-3 -translate-y-1/2 text-ivory/60">
        <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </label>
  );

  return (
    <div className={cn('glass w-full rounded-3xl p-5 text-ivory shadow-2xl sm:p-6 lg:flex lg:items-center lg:gap-8 lg:px-8 lg:py-5', className)}>
      <div key={selected?.key ?? 'none'} className="animate-fade-in lg:w-[12.5rem] lg:shrink-0">
        <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink-300">
          <MapPin className="h-3.5 w-3.5 text-brass-300" aria-hidden="true" />
          {selected ? `${ZONES[selected.zone].name} region` : 'Explore by state'}
        </p>
        {selected ? (
          <>
            <h2 className="type-title mt-1 text-[2.4rem] leading-none text-ivory lg:text-[2.6rem]">{label(selected)}</h2>
            <p className="mt-1.5 text-sm text-ink-300">
              Capital: <span className="text-ivory/90">{selected.capital}</span>
            </p>
          </>
        ) : (
          <p className="type-subtitle mt-1.5 text-[1.5rem] leading-tight">Choose a state to see what is there.</p>
        )}
      </div>

      <div key={`facts-${selected?.key ?? 'none'}`} className="mt-4 animate-fade-in lg:mt-0 lg:min-w-0 lg:flex-1 lg:border-l lg:border-white/10 lg:pl-8">
        {selected ? (
          count > 0 ? (
            <>
              <p className="flex flex-wrap items-baseline gap-x-2 text-ivory">
                <span className="type-title text-4xl tabular-nums">{count}</span>
                <span className="text-[15px]">{count === 1 ? 'business listed' : 'businesses listed'}</span>
                {summary && summary.verified > 0 && (
                  <span className="inline-flex items-center gap-1 text-[13px] text-jade-300">
                    <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    {summary.verified} verified
                  </span>
                )}
              </p>
              {summary && summary.categories.length > 0 && (
                <ul className="mt-2.5 flex flex-wrap gap-2" aria-label={`Popular categories in ${selected.name}`}>
                  {summary.categories.slice(0, 3).map((c) => (
                    <li key={c.key}>
                      <Link
                        to={exploreUrl({ state: selected.name, category: c.key })}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3 py-1 text-[13px] text-ivory ring-1 ring-inset ring-white/10 transition hover:bg-white/15"
                      >
                        {c.label.split(' & ')[0]}
                        <span className="tabular-nums text-ink-300">{c.count}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p className="text-[15px] leading-relaxed text-ivory/85">
              No businesses are listed in {selected.name} yet.{' '}
              <button type="button" onClick={ui.openAddBusiness} className="font-semibold text-brass-200 underline decoration-brass-200/40 underline-offset-4 hover:decoration-brass-200">
                Be the first to list one.
              </button>
            </p>
          )
        ) : (
          <p className="text-sm leading-relaxed text-ink-300">
            Hover or tap the map, or use the arrow keys.
            {anyListings && ' States with listings are lit in green.'}
          </p>
        )}
      </div>

      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center lg:mt-0 lg:shrink-0 lg:flex-col lg:items-stretch">
        {selected && (
          <ButtonLink to={paths.state(selected.key)} variant="brass" className="sm:flex-1 lg:flex-none" trailing={<ArrowUpRight className="h-4 w-4" aria-hidden="true" />}>
            Explore {selected.name === 'FCT' ? 'Abuja' : selected.name}
          </ButtonLink>
        )}
        <div className="sm:flex-1 lg:flex-none">{picker}</div>
      </div>
    </div>
  );
}
