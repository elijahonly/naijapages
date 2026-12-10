import { X } from 'lucide-react';
import { useRef } from 'react';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useModal } from '../../hooks/useModal';
import { navigate, paths } from '../../lib/router';
import { POPULAR_PLACES, categoryIcon } from '../home/categoryMeta';
import { DIRECTORY_CATEGORIES } from '../../lib/search';
import { SearchBox } from './SearchBox';

/** Quick search from anywhere (the navigation's search button, or press "/"). */
export function SearchOverlay({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useModal(onClose);
  useFocusTrap(ref);

  const go = (to: string) => {
    onClose();
    navigate(to);
  };

  return (
    <div className="surface-dark fixed inset-0 z-[70] flex items-start justify-center px-4 pt-[10svh] sm:pt-[14svh]">
      <div className="absolute inset-0 bg-ink-950/70 backdrop-blur-sm animate-fade-in" onClick={onClose} aria-hidden="true" />
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Search NaijaPages" className="relative w-full max-w-2xl animate-sheet-up text-ivory">
        <div className="mb-3 flex items-center justify-between px-2">
          <p className="type-subtitle text-2xl">What are you looking for?</p>
          <button type="button" onClick={onClose} aria-label="Close search" className="grid h-9 w-9 place-items-center rounded-full text-ivory/70 hover:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        </div>
        <SearchBox variant="overlay" autoFocus onDone={onClose} inputId="quick-search" />

        <div className="mt-6 grid gap-6 px-2 sm:grid-cols-2">
          <section aria-labelledby="qs-places">
            <h2 id="qs-places" className="mb-2 text-xs font-semibold text-ink-300">
              Popular places
            </h2>
            <ul className="flex flex-wrap gap-2">
              {POPULAR_PLACES.map((p) => (
                <li key={p.stateKey}>
                  <button type="button" onClick={() => go(paths.state(p.stateKey))} className="rounded-full bg-white/[0.07] px-3.5 py-1.5 text-sm text-ivory ring-1 ring-inset ring-white/10 hover:bg-white/[0.13]">
                    {p.label}
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="qs-cats">
            <h2 id="qs-cats" className="mb-2 text-xs font-semibold text-ink-300">
              Categories
            </h2>
            <ul className="flex flex-wrap gap-2">
              {DIRECTORY_CATEGORIES.slice(0, 8).map((c) => {
                const Icon = categoryIcon(c.key);
                return (
                  <li key={c.key}>
                    <button type="button" onClick={() => go(paths.category(c.key))} className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3.5 py-1.5 text-sm text-ivory ring-1 ring-inset ring-white/10 hover:bg-white/[0.13]">
                      <Icon className="h-3.5 w-3.5 text-brass-300" aria-hidden="true" />
                      {c.label.split(' & ')[0]}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
