import { ArrowRight, ChevronDown, MapPin, MousePointerClick } from 'lucide-react';
import { STATES_DATA } from '../../data/nigeriaData';
import { paths } from '../../lib/router';
import type { StateSummary } from '../../lib/stateStats';
import type { StateInfo } from '../../types';
import { Link } from '../ui/Link';

interface StateCardProps {
  selected: StateInfo | null;
  summary: StateSummary | undefined;
  loaded: boolean;
  onSelect: (key: string | null) => void;
}

const label = (s: StateInfo) => (s.name === 'FCT' ? 'Abuja (FCT)' : s.name);

/** A native picker previews a state without navigating on change, including during keyboard use. */
export function StateCard({ selected, summary, loaded, onSelect }: StateCardProps) {
  const count = summary?.count ?? 0;

  return (
    <div className="relative mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-[13px] text-white/80 xl:text-sm">
      {!selected && (
        <p className="flex items-center gap-2">
          <MousePointerClick className="size-4 text-jade-300" aria-hidden="true" />
          <span className="pointer-coarse:hidden">Double-click a state to open its directory</span>
          <span className="hidden pointer-coarse:inline">Double-tap a state to open its directory</span>
        </p>
      )}
      <label className="relative">
        <span className="sr-only">Choose a state</span>
        <MapPin className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-jade-300" aria-hidden="true" />
        <select
          value={selected?.key ?? ''}
          onChange={(e) => onSelect(e.target.value || null)}
          className="h-11 cursor-pointer appearance-none rounded-full bg-white/[0.06] pl-9 pr-9 font-medium text-white ring-1 ring-inset ring-white/20 hover:bg-white/10 [&>option]:bg-ink-900 [&>option]:text-white"
        >
          <option value="">{selected ? 'All Nigeria' : 'Choose a state'}</option>
          {STATES_DATA.map((s) => <option key={s.key} value={s.key}>{label(s)}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2" aria-hidden="true" />
      </label>
      {selected && (
        <>
          {loaded && <span className="hidden sm:inline">{count.toLocaleString('en-NG')} {count === 1 ? 'business' : 'businesses'}</span>}
          <Link
            to={paths.state(selected.key)}
            aria-label={`Open directory for ${label(selected)}`}
            className="flex h-11 items-center gap-2 rounded-full bg-jade-200 px-4 font-bold text-jade-950 transition hover:bg-jade-100"
          >
            Open directory <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </>
      )}
    </div>
  );
}
