import { Columns2, LayoutGrid, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { STATES_DATA, ZONES } from '../../data/nigeriaData';
import { cn } from '../../lib/cn';
import { type ExploreFilters, type SortKey } from '../../lib/exploreQuery';
import { resolveState } from '../../lib/places';
import { DIRECTORY_CATEGORIES } from '../../lib/search';
import type { GeopoliticalZoneCode } from '../../types';
import { Container } from '../ui/Container';
import { SelectPill, TogglePill } from '../ui/Controls';

export type ResultsLayout = 'split' | 'grid';

interface FilterBarProps {
  filters: ExploreFilters;
  lockedState: boolean;
  lockedCategory: boolean;
  onChange: (patch: Partial<ExploreFilters>) => void;
  onReset: () => void;
  canReset: boolean;
  /** Listings per category within the current filters, so a chip never leads to an empty page. */
  categoryCounts: ReadonlyMap<string, number>;
  layout: ResultsLayout;
  onLayoutChange: (layout: ResultsLayout) => void;
}

const SORTS: Array<[SortKey, string]> = [
  ['rating', 'Highest rated'],
  ['newest', 'Newest first'],
  ['reviews', 'Most reviewed'],
  ['verified', 'Verified first'],
  ['name', 'A to Z'],
];

/** Sticky strip under the header: category chips, then every other way to narrow or order the results. */
export function FilterBar({ filters, lockedState, lockedCategory, onChange, onReset, canReset, categoryCounts, layout, onLayoutChange }: FilterBarProps) {
  const [open, setOpen] = useState(false);
  const lgas = filters.state ? (resolveState(filters.state)?.lgas ?? []) : [];
  const activeCount = [filters.verified, filters.whatsapp, filters.rated, filters.saved, !lockedState && filters.state, filters.lga, filters.zone !== 'ALL' && !filters.state].filter(Boolean).length;

  const chip = (active: boolean) =>
    cn(
      'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-medium transition-colors',
      active ? 'bg-ink-900 text-white dark:bg-ivory dark:text-ink-950' : 'bg-white text-ink-700 ring-1 ring-inset ring-ink-200 hover:ring-ink-300 dark:bg-ink-900 dark:text-ink-200 dark:ring-ink-700',
    );

  return (
    <div className="sticky top-[4.25rem] z-30 border-b border-ink-200/70 bg-ink-50/90 backdrop-blur-xl dark:border-ink-800 dark:bg-ink-950/85">
      <Container className="py-3">
        <div className="flex items-center gap-3">
          {!lockedCategory ? (
            <div role="group" aria-label="Category" className="scrollbar-none -mx-1 flex flex-1 gap-2 overflow-x-auto px-1 pr-8 [-webkit-mask-image:linear-gradient(to_right,#000_calc(100%-2.5rem),transparent)] [mask-image:linear-gradient(to_right,#000_calc(100%-2.5rem),transparent)]">
              <button type="button" aria-pressed={filters.category === 'All'} onClick={() => onChange({ category: 'All' })} className={chip(filters.category === 'All')}>
                All
              </button>
              {DIRECTORY_CATEGORIES.map((c) => {
                const n = categoryCounts.get(c.key.toLowerCase()) ?? 0;
                const on = filters.category === c.key;
                return (
                  <button key={c.key} type="button" aria-pressed={on} onClick={() => onChange({ category: on ? 'All' : c.key })} className={chip(on)}>
                    {c.label.split(' & ')[0]}
                    {n > 0 && <span className={cn('text-xs tabular-nums', on ? 'opacity-70' : 'text-ink-500 dark:text-ink-300')}>{n}</span>}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="flex-1 text-sm text-ink-600 dark:text-ink-300">Refine this category with the filters.</p>
          )}
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-ink-800 ring-1 ring-inset ring-ink-300 hover:bg-ink-100 lg:hidden dark:text-ink-100 dark:ring-ink-700 dark:hover:bg-ink-800"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            Filters{activeCount > 0 ? ` (${activeCount})` : ''}
          </button>
        </div>

        <div className={cn('mt-3 flex-wrap items-center gap-2', open ? 'flex' : 'hidden lg:flex')}>
          {!lockedState && (
            <SelectPill label="State" value={filters.state} onChange={(v) => onChange({ state: v, lga: '', zone: 'ALL' })}>
              <option value="">All states</option>
              {STATES_DATA.map((s) => (
                <option key={s.key} value={s.name}>
                  {s.name === 'FCT' ? 'Abuja (FCT)' : s.name}
                </option>
              ))}
            </SelectPill>
          )}
          {lgas.length > 0 && (
            <SelectPill label="Area" value={filters.lga} onChange={(v) => onChange({ lga: v })}>
              <option value="">All areas</option>
              {lgas.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </SelectPill>
          )}
          {!filters.state && (
            <SelectPill label="Region" value={filters.zone} onChange={(v) => onChange({ zone: v as GeopoliticalZoneCode | 'ALL' })}>
              <option value="ALL">All regions</option>
              {(Object.keys(ZONES) as GeopoliticalZoneCode[]).map((z) => (
                <option key={z} value={z}>
                  {ZONES[z].name}
                </option>
              ))}
            </SelectPill>
          )}
          <TogglePill pressed={filters.verified} onClick={() => onChange({ verified: !filters.verified })}>
            Verified
          </TogglePill>
          <TogglePill pressed={filters.whatsapp} onClick={() => onChange({ whatsapp: !filters.whatsapp })}>
            WhatsApp
          </TogglePill>
          <TogglePill pressed={filters.rated} onClick={() => onChange({ rated: !filters.rated })}>
            4.5 and up
          </TogglePill>
          <TogglePill pressed={filters.saved} onClick={() => onChange({ saved: !filters.saved })}>
            Saved
          </TogglePill>

          <span className="hidden flex-1 lg:block" />

          <SelectPill label="Sort by" value={filters.sort} onChange={(v) => onChange({ sort: v as SortKey })}>
            {SORTS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectPill>

          <div role="group" aria-label="Layout" className="hidden h-10 items-center rounded-full bg-white p-1 ring-1 ring-inset ring-ink-200 lg:inline-flex dark:bg-ink-900 dark:ring-ink-700">
            {(
              [
                ['split', 'List with map', Columns2],
                ['grid', 'Grid', LayoutGrid],
              ] as const
            ).map(([value, label, Icon]) => (
              <button
                key={value}
                type="button"
                aria-pressed={layout === value}
                aria-label={label}
                title={label}
                onClick={() => onLayoutChange(value)}
                className={cn('grid h-8 w-8 place-items-center rounded-full transition-colors', layout === value ? 'bg-ink-900 text-white dark:bg-ivory dark:text-ink-950' : 'text-ink-500 hover:text-ink-900 dark:text-ink-300 dark:hover:text-white')}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </button>
            ))}
          </div>

          {canReset && (
            <button type="button" onClick={onReset} className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-jade-700 hover:bg-jade-50 dark:text-jade-300 dark:hover:bg-jade-950">
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Clear filters
            </button>
          )}
        </div>
      </Container>
    </div>
  );
}
