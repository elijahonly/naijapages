import { useMemo, useState } from 'react';
import { SearchBox } from '../components/search/SearchBox';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Container } from '../components/ui/Container';
import { Link } from '../components/ui/Link';
import { PageBand } from '../components/ui/PageBand';
import { useData } from '../context/DataContext';
import { STATES_DATA, ZONES } from '../data/nigeriaData';
import { fold } from '../lib/text';
import { paths } from '../lib/router';
import { breadcrumbJsonLd, useSeo } from '../lib/seo';
import { summariseByState } from '../lib/stateStats';
import type { GeopoliticalZoneCode } from '../types';

const ZONE_CODES = Object.keys(ZONES) as GeopoliticalZoneCode[];
const stateLabel = (name: string) => (name === 'FCT' ? 'Abuja (FCT)' : name);

/** Every state and the FCT on one page, grouped by region, with a filter. The plain-HTML counterpart to the map. */
export function StatesPage() {
  const { businesses } = useData();
  const summaries = useMemo(() => summariseByState(businesses), [businesses]);
  const [query, setQuery] = useState('');

  useSeo({
    title: 'Explore Nigeria by state | NaijaPages',
    description: 'Browse businesses in all 36 states and the Federal Capital Territory of Nigeria, grouped by region, each with its capital and listings.',
    path: paths.states,
    jsonLd: [breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Locations', path: paths.states }])],
  });

  const q = fold(query);
  const visible = (code: GeopoliticalZoneCode) =>
    STATES_DATA.filter((s) => s.zone === code && (!q || fold(s.name).includes(q) || fold(s.capital).includes(q) || (s.key === 'fct' && 'abuja'.includes(q))));
  const total = ZONE_CODES.reduce((n, z) => n + visible(z).length, 0);

  return (
    <>
      <PageBand>
        <Breadcrumbs trail={[{ label: 'Home', to: paths.home }, { label: 'Locations' }]} className="text-ivory/65 [&_a:hover]:text-ivory" />
        <h1 className="type-display mt-6 max-w-3xl text-[clamp(2.4rem,5.4vw,4.5rem)]">Explore Nigeria by state</h1>
        <p className="mt-4 max-w-xl text-base text-ivory/70 sm:text-[17px]">Thirty-six states and the Federal Capital Territory, grouped by region. Choose one to see who is listed there.</p>
        <SearchBox variant="hero" className="mt-7 max-w-xl" />
      </PageBand>

      <Container className="py-12 sm:py-16">
        <div className="max-w-md">
          <label htmlFor="state-filter" className="text-sm font-semibold text-ink-900 dark:text-white">
            Find a state or capital
          </label>
          <input
            id="state-filter"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="For example Kano, Ikeja, Abuja"
            autoComplete="off"
            className="mt-2 h-12 w-full rounded-full bg-white px-5 text-base text-ink-900 ring-1 ring-inset ring-ink-200 outline-none placeholder:text-ink-400 focus:ring-2 focus:ring-jade-600 dark:bg-ink-900 dark:text-white dark:ring-ink-700 dark:focus:ring-brass-400"
          />
          <p role="status" className="mt-2 text-sm text-ink-500 dark:text-ink-300">
            {q ? `${total} ${total === 1 ? 'match' : 'matches'}` : '37 places'}
          </p>
        </div>

        <div className="mt-10 space-y-14">
          {ZONE_CODES.map((code) => {
            const states = visible(code);
            if (states.length === 0) return null;
            return (
              <section key={code} aria-labelledby={`zone-${code}`}>
                <h2 id={`zone-${code}`} className="type-title mb-5 text-[1.9rem] text-ink-950 dark:text-white">
                  {ZONES[code].name}
                </h2>
                <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
              </section>
            );
          })}
          {total === 0 && <p className="text-ink-600 dark:text-ink-300">No state or capital matches “{query}”.</p>}
        </div>
      </Container>
    </>
  );
}
