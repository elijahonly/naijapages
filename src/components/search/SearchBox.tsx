import { ArrowRight, MapPin, Search, Store, X } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useData } from '../../context/DataContext';
import { useUi } from '../../context/UiContext';
import { ZONES } from '../../data/nigeriaData';
import { cn } from '../../lib/cn';
import { buildSearchUrl, exploreUrl } from '../../lib/exploreQuery';
import { countByStateKey } from '../../lib/places';
import { navigate, paths } from '../../lib/router';
import { buildSuggestions, type Suggestion } from '../../lib/search';
import type { StateInfo } from '../../types';
import { categoryIcon } from '../home/categoryMeta';

export type SearchVariant = 'home' | 'hero' | 'overlay' | 'inline';

interface SearchBoxProps {
  variant?: SearchVariant;
  /** A state chosen on the map. Plain searches are limited to it until the chip is dismissed. */
  scope?: StateInfo | null;
  onClearScope?: () => void;
  autoFocus?: boolean;
  initialValue?: string;
  placeholder?: string;
  /** Called after the search has navigated or opened something (the overlay uses it to close itself). */
  onDone?: () => void;
  inputId?: string;
  className?: string;
}

const shell: Record<SearchVariant, string> = {
  home: 'h-[3.75rem] bg-white text-ink-950 shadow-xl focus-within:ring-4 focus-within:ring-jade-300/60',
  hero:
    'h-[3.75rem] bg-white/[0.08] text-ivory ring-1 ring-white/15 backdrop-blur-xl shadow-[0_10px_40px_-12px_rgb(0_0_0/0.6)] ' +
    'focus-within:bg-white/[0.12] focus-within:ring-brass-400/80 focus-within:shadow-[0_0_0_6px_rgb(220_171_69/0.14),0_10px_40px_-12px_rgb(0_0_0/0.6)]',
  overlay:
    'h-14 bg-white/[0.07] text-ivory ring-1 ring-white/15 focus-within:ring-brass-400/80 focus-within:shadow-[0_0_0_5px_rgb(220_171_69/0.14)]',
  inline:
    'h-12 bg-white text-ink-900 ring-1 ring-ink-200 focus-within:ring-jade-600 focus-within:shadow-[0_0_0_4px_rgb(13_125_93/0.12)] ' +
    'dark:bg-ink-900 dark:text-white dark:ring-ink-700 dark:focus-within:ring-brass-400',
};

const placeholderColour: Record<SearchVariant, string> = {
  home: 'placeholder:text-ink-500',
  hero: 'placeholder:text-ivory/50',
  overlay: 'placeholder:text-ivory/50',
  inline: 'placeholder:text-ink-400',
};

/**
 * Search that understands Nigeria: names without tone marks, "pharmacy in Ikeja", categories by everyday words, states
 * and LGAs. It works on the directory already loaded in the page, so suggestions are instant.
 */
export function SearchBox({ variant = 'hero', scope, onClearScope, autoFocus, initialValue = '', placeholder, onDone, inputId, className }: SearchBoxProps) {
  const uid = useId();
  const listId = `${uid}-list`;
  const { businesses } = useData();
  const ui = useUi();
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const [value, setValue] = useState(initialValue);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const counts = useMemo(() => countByStateKey(businesses), [businesses]);
  const groups = useMemo(() => buildSuggestions(value, businesses), [value, businesses]);
  const flat = groups.all;
  const showList = open && value.trim().length >= 2;
  const rowCount = flat.length + 1; // the final row is always "search for what I typed"

  useEffect(() => setActive(-1), [value]);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  const finish = useCallback(() => {
    setOpen(false);
    onDone?.();
  }, [onDone]);

  const submitText = useCallback(
    (text: string) => {
      navigate(buildSearchUrl(text, scope));
      finish();
    },
    [scope, finish],
  );

  const choose = useCallback(
    (s: Suggestion) => {
      if (s.kind === 'business') {
        finish();
        ui.openBusiness(s.business);
      } else if (s.kind === 'category') {
        navigate(scope ? exploreUrl({ category: s.category.key, state: scope.name }) : paths.category(s.category.key));
        finish();
      } else if (s.match.kind === 'state') {
        navigate(paths.state(s.match.state.key));
        finish();
      } else {
        navigate(exploreUrl({ state: s.match.state.name, lga: s.match.lga }));
        finish();
      }
    },
    [scope, finish, ui],
  );

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (value.trim().length < 2) return;
      e.preventDefault();
      setOpen(true);
      setActive((a) => (e.key === 'ArrowDown' ? (a + 1) % rowCount : (a - 1 + rowCount) % rowCount));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (showList && active >= 0 && active < flat.length) choose(flat[active]);
      else submitText(value);
    } else if (e.key === 'Escape' && showList) {
      e.stopPropagation(); // close the list first; a second Escape closes the surrounding overlay
      setOpen(false);
      setActive(-1);
    } else if (e.key === 'Backspace' && value === '' && scope && onClearScope) {
      onClearScope();
    }
  };

  const activeId = showList && active >= 0 ? `${uid}-opt-${active}` : undefined;
  const home = variant === 'home';
  const dark = variant === 'hero' || variant === 'overlay';

  const Row = ({ s, index }: { s: Suggestion; index: number }) => {
    const isActive = active === index;
    let icon = <Store className="h-4 w-4" />;
    let title = '';
    let detail = '';
    if (s.kind === 'business') {
      const Icon = categoryIcon(s.business.category);
      icon = <Icon className="h-4 w-4" />;
      title = s.business.name;
      detail = [s.business.lga, s.business.state].filter(Boolean).join(', ');
    } else if (s.kind === 'category') {
      const Icon = categoryIcon(s.category.key);
      icon = <Icon className="h-4 w-4" />;
      title = s.category.label;
      detail = 'Browse category';
    } else {
      icon = <MapPin className="h-4 w-4" />;
      if (s.match.kind === 'state') {
        title = s.match.state.name === 'FCT' ? 'Abuja (FCT)' : s.match.state.name;
        const n = counts.get(s.match.state.key) ?? 0;
        detail = `${ZONES[s.match.state.zone].name} · ${n > 0 ? `${n} ${n === 1 ? 'business' : 'businesses'}` : 'State page'}`;
      } else {
        title = s.match.lga;
        detail = `${s.match.state.name} State`;
      }
    }
    return (
      <li
        id={`${uid}-opt-${index}`}
        role="option"
        aria-selected={isActive}
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => choose(s)}
        onMouseMove={() => setActive(index)}
        className={cn(
          'flex cursor-pointer items-center gap-3 rounded-2xl px-3 py-2.5',
          dark ? (isActive ? 'bg-white/10' : '') : isActive ? 'bg-ink-100 dark:bg-ink-800' : '',
        )}
      >
        <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl', dark ? 'bg-white/[0.07] text-brass-300' : 'bg-ink-100 text-ink-600 dark:bg-ink-800 dark:text-ink-300')}>{icon}</span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-[15px] font-semibold', dark ? 'text-ivory' : 'text-ink-900 dark:text-white')}>{title}</span>
          <span className={cn('block truncate text-xs', dark ? 'text-ink-300' : 'text-ink-500 dark:text-ink-300')}>{detail}</span>
        </span>
      </li>
    );
  };

  let cursor = 0;
  const section = (label: string, items: Suggestion[]) =>
    items.length === 0 ? null : (
      <li role="presentation" key={label}>
        <ul role="group" aria-label={label} className="py-1">
          <li role="presentation" className={cn('px-3 pb-1 pt-2 text-xs font-semibold', dark ? 'text-ink-400' : 'text-ink-500')}>
            {label}
          </li>
          {items.map((s) => (
            <Row key={s.key} s={s} index={cursor++} />
          ))}
        </ul>
      </li>
    );

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (!(showList && active >= 0 && active < flat.length)) submitText(value);
        }}
        className={cn('flex items-center gap-2 rounded-full pl-5 pr-1.5 transition-[background-color,box-shadow] duration-200', shell[variant])}
      >
        <Search className={cn('h-5 w-5 shrink-0', home && scope && 'max-sm:hidden', home ? 'text-jade-700' : dark ? 'text-ivory/60' : 'text-ink-400')} aria-hidden="true" />
        {scope && (
          <button
            type="button"
            onClick={onClearScope}
            aria-label={`Searching in ${scope.name}. Remove this limit`}
            className={cn(
              'group inline-flex shrink-0 items-center gap-1 rounded-full py-1 pl-3 pr-2 text-[13px] font-semibold',
              home ? 'bg-jade-50 text-jade-800 hover:bg-jade-100 max-sm:-ml-2 max-sm:max-w-[38%]' : dark ? 'bg-brass-400/20 text-brass-200 hover:bg-brass-400/30' : 'bg-jade-50 text-jade-800 hover:bg-jade-100 dark:bg-jade-950 dark:text-jade-200',
            )}
          >
            <span className="truncate">in {scope.name === 'FCT' ? 'Abuja' : scope.name}</span>
            <X className="h-3.5 w-3.5 shrink-0 opacity-70 group-hover:opacity-100" aria-hidden="true" />
          </button>
        )}
        <input
          ref={inputRef}
          id={inputId}
          data-autofocus={autoFocus ? '' : undefined}
          type="text"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          aria-label="Search businesses, services or places"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          value={value}
          placeholder={placeholder ?? (scope ? `Search in ${scope.name}` : 'Try “pharmacy in Ikeja”')}
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className={cn('min-w-0 flex-1 bg-transparent py-2 text-base outline-none sm:text-[17px]', placeholderColour[variant])}
        />
        {value && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setValue('');
              inputRef.current?.focus();
            }}
            className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-full', dark ? 'text-ivory/60 hover:bg-white/10' : home ? 'text-ink-600 hover:bg-ink-100' : 'text-ink-400 hover:bg-ink-100 dark:hover:bg-ink-800')}
          >
            <X className="h-4 w-4" />
          </button>
        )}
        <button
          type="submit"
          aria-label="Search"
          className={cn(
            'grid shrink-0 place-items-center rounded-full transition active:scale-95',
            home ? 'h-12 min-w-12 bg-jade-600 text-white hover:bg-jade-700 sm:px-6' : variant === 'inline' ? 'h-9 w-9 bg-ink-900 text-white hover:bg-ink-800 dark:bg-ivory dark:text-ink-950' : 'h-12 w-12 bg-brass-400 text-ink-950 hover:bg-brass-300',
          )}
        >
          {home ? (
            <>
              <span className="hidden text-[15px] font-bold sm:inline">Search</span>
              <ArrowRight className="size-5 sm:hidden" aria-hidden="true" />
            </>
          ) : <ArrowRight className="size-5" aria-hidden="true" />}
        </button>
      </form>

      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Search suggestions"
          className={cn(
            'absolute left-0 right-0 top-full z-50 mt-3 max-h-[min(26rem,60svh)] overflow-y-auto rounded-3xl p-2 shadow-2xl',
            dark ? 'bg-ink-900/95 ring-1 ring-white/10 backdrop-blur-2xl' : 'bg-white ring-1 ring-ink-200 dark:bg-ink-900 dark:ring-ink-700',
          )}
        >
          {section('Places', groups.places)}
          {section('Categories', groups.categories)}
          {section('Businesses', groups.businesses)}
          <li
            id={`${uid}-opt-${flat.length}`}
            role="option"
            aria-selected={active === flat.length}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => submitText(value)}
            onMouseMove={() => setActive(flat.length)}
            className={cn(
              'flex cursor-pointer items-center gap-3 rounded-2xl px-3 py-3 text-[15px]',
              flat.length > 0 && 'mt-1 border-t',
              dark ? 'border-white/10 text-ivory' : 'border-ink-100 text-ink-900 dark:border-ink-800 dark:text-white',
              active === flat.length && (dark ? 'bg-white/10' : 'bg-ink-100 dark:bg-ink-800'),
            )}
          >
            <Search className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
            <span className="min-w-0 truncate">
              Search for <span className="font-semibold">“{value.trim()}”</span> {scope ? `in ${scope.name}` : 'across Nigeria'}
            </span>
          </li>
        </ul>
      )}
    </div>
  );
}

