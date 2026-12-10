import { useMemo, useState } from 'react';
import { useData } from '../../context/DataContext';
import { STATES_DATA, ZONES } from '../../data/nigeriaData';
import { cn } from '../../lib/cn';
import { resolveState } from '../../lib/places';
import { paths } from '../../lib/router';
import { summariseByState } from '../../lib/stateStats';
import type { GeopoliticalZoneCode } from '../../types';
import { Container } from '../ui/Container';
import { Link } from '../ui/Link';
import { SectionHeading } from '../ui/SectionHeading';
import { POPULAR_PLACES } from './categoryMeta';

const ZONE_CODES = Object.keys(ZONES) as GeopoliticalZoneCode[];
const stateLabel = (name: string) => (name === 'FCT' ? 'Abuja (FCT)' : name);

/**
 * A second way into the country besides the hero map: the six regions, each with its states, capitals and what is listed.
 * It is also the plain-HTML alternative to the map, so every state is reachable with a keyboard or a screen reader.
 */
export function LocationsSection() {
  const { businesses } = useData();
  const summaries = useMemo(() => summariseByState(businesses), [businesses]);
  const [chosen, setChosen] = useState<GeopoliticalZoneCode | null>(null);

  const zoneStats = useMemo(
    () =>
      ZONE_CODES.map((code) => {
        const states = STATES_DATA.filter((s) => s.zone === code);
        const listings = states.reduce((n, s) => n + (summaries.get(s.key)?.count ?? 0), 0);
        return { code, name: ZONES[code].name, states: states.length, listings };
      }),
    [summaries],
  );

  const busiest = useMemo(() => [...zoneStats].sort((a, b) => b.listings - a.listings)[0], [zoneStats]);
  const active = chosen ?? (busiest && busiest.listings > 0 ? busiest.code : 'SW');

  const states = useMemo(
    () => STATES_DATA.filter((s) => s.zone === active).sort((a, b) => (summaries.get(b.key)?.count ?? 0) - (summaries.get(a.key)?.count ?? 0) || a.name.localeCompare(b.name)),
    [active, summaries],
  );

  // Where listings were added most recently, from real timestamps. Nothing is shown until there is data.
  const recent = useMemo(() => {
    const seen = new Map<string, string>();
    for (const b of [...businesses].filter((x) => x.createdAt).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))) {
      const s = resolveState(b.state);
      if (s && !seen.has(s.key)) seen.set(s.key, stateLabel(s.name));
      if (seen.size >= 5) break;
    }
    return [...seen];
  }, [businesses]);

  return (
    <section id="locations" aria-labelledby="locations-title" className="py-20 sm:py-28">
      <Container>
        <SectionHeading
          id="locations-title"
          title="Explore Nigeria by state"
          description="Thirty-six states and the Federal Capital Territory, grouped by region."
          action={
            <Link to={paths.states} className="text-sm font-semibold text-ink-900 underline decoration-ink-300 underline-offset-[6px] transition hover:decoration-jade-600 dark:text-white">
              See all 37 on one page
            </Link>
          }
        />

        <div className="mt-12 grid grid-cols-1 gap-10 lg:grid-cols-[17rem_1fr] lg:items-start lg:gap-14">
          <div role="group" aria-label="Region" className="scrollbar-none -mx-5 flex gap-2 overflow-x-auto px-5 pb-1 lg:mx-0 lg:flex-col lg:gap-1 lg:overflow-visible lg:px-0">
            {zoneStats.map((z) => {
              const on = z.code === active;
              return (
                <button
                  key={z.code}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setChosen(z.code)}
                  className={cn(
                    'flex shrink-0 items-baseline justify-between gap-4 rounded-2xl px-4 py-3 text-left transition-colors lg:w-full',
                    on ? 'bg-ink-900 text-white dark:bg-ivory dark:text-ink-950' : 'text-ink-700 hover:bg-ink-100 dark:text-ink-200 dark:hover:bg-ink-900',
                  )}
                >
                  <span className="type-subtitle whitespace-nowrap text-[1.35rem]">{z.name}</span>
                  <span className={cn('whitespace-nowrap text-xs tabular-nums', on ? 'text-white/70 dark:text-ink-700' : 'text-ink-500 dark:text-ink-300')}>
                    {z.listings > 0 ? `${z.listings} listed` : `${z.states} states`}
                  </span>
                </button>
              );
            })}
          </div>

          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label={`States in the ${ZONES[active].name} region`}>
            {states.map((s) => {
              const n = summaries.get(s.key)?.count ?? 0;
              return (
                <li key={s.key}>
                  <Link
                    to={paths.state(s.key)}
                    className="group flex h-full items-start justify-between gap-3 rounded-2xl border border-ink-200 bg-white p-4 transition-[border-color,box-shadow] hover:border-ink-400 hover:shadow-md dark:border-ink-800 dark:bg-ink-900 dark:hover:border-ink-600"
                  >
                    <span className="min-w-0">
                      <span className="type-subtitle block text-[1.45rem] leading-tight text-ink-950 dark:text-white">{stateLabel(s.name)}</span>
                      <span className="mt-1 block text-sm text-ink-500 dark:text-ink-300">Capital: {s.capital}</span>
                    </span>
                    {n > 0 && (
                      <span className="shrink-0 rounded-full bg-jade-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-jade-700 dark:bg-jade-950 dark:text-jade-300">
                        {n}
                        <span className="sr-only"> {n === 1 ? 'business' : 'businesses'}</span>
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="mt-12 grid grid-cols-1 gap-x-10 gap-y-4 border-t border-ink-200 pt-8 text-sm text-ink-600 sm:grid-cols-[auto_1fr] dark:border-ink-800 dark:text-ink-300">
          <p className="font-semibold text-ink-900 dark:text-white">Popular places</p>
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            {POPULAR_PLACES.map((p) => (
              <li key={p.stateKey}>
                <Link to={paths.state(p.stateKey)} className="underline decoration-ink-300 underline-offset-4 hover:decoration-jade-600">
                  {p.label}
                </Link>
              </li>
            ))}
          </ul>
          {recent.length > 0 && (
            <>
              <p className="font-semibold text-ink-900 dark:text-white">Recently added in</p>
              <ul className="flex flex-wrap gap-x-5 gap-y-2">
                {recent.map(([key, name]) => (
                  <li key={key}>
                    <Link to={paths.state(key)} className="underline decoration-ink-300 underline-offset-4 hover:decoration-jade-600">
                      {name}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </Container>
    </section>
  );
}
