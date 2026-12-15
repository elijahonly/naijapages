import { ArrowUpRight, ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useData } from '../../context/DataContext';
import { cn } from '../../lib/cn';
import { paths } from '../../lib/router';
import { DIRECTORY_CATEGORIES } from '../../lib/search';
import { Container } from '../ui/Container';
import { Link } from '../ui/Link';
import { categoryIcon } from './categoryMeta';

/** What people usually look for first. Used until real listing counts say otherwise. */
const DEFAULT_ORDER = ['Food', 'Health', 'Hotels', 'Retail', 'Auto', 'Education', 'Finance', 'Services', 'Beauty', 'Artisans', 'Tech'];
const FIRST_SCREEN = 8;

const ICON_TONES: Record<string, string> = {
  Food: 'bg-orange-50 text-orange-700',
  Health: 'bg-rose-50 text-rose-700',
  Hotels: 'bg-sky-50 text-sky-700',
  Retail: 'bg-violet-50 text-violet-700',
  Finance: 'bg-teal-50 text-teal-700',
  Auto: 'bg-blue-50 text-blue-700',
  Services: 'bg-indigo-50 text-indigo-700',
  Beauty: 'bg-pink-50 text-pink-700',
};

export function CategoryIndex() {
  const { businesses } = useData();
  const [expanded, setExpanded] = useState(false);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of businesses) {
      const k = b.category?.toLowerCase();
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [businesses]);

  const ordered = useMemo(
    () =>
      [...DIRECTORY_CATEGORIES].sort(
        (a, b) =>
          (counts.get(b.key.toLowerCase()) ?? 0) - (counts.get(a.key.toLowerCase()) ?? 0) ||
          DEFAULT_ORDER.indexOf(a.key) - DEFAULT_ORDER.indexOf(b.key),
      ),
    [counts],
  );
  const shown = expanded ? ordered : ordered.slice(0, FIRST_SCREEN);

  return (
    <section id="categories" aria-labelledby="categories-title" className="border-b border-ink-200/70 bg-white py-10 sm:py-14 dark:border-ink-800 dark:bg-ink-950">
      <Container>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 id="categories-title" className="type-title text-[clamp(1.8rem,3vw,2.5rem)] text-ink-950 dark:text-white">Browse by category</h2>
          {ordered.length > FIRST_SCREEN && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              aria-controls="category-list"
              className="flex items-center gap-2 rounded py-2 text-sm font-bold text-jade-700 hover:text-jade-900 dark:text-jade-200 dark:hover:text-white"
            >
              {expanded ? 'Show fewer categories' : `All ${ordered.length} categories`}
              <ChevronDown className={cn('size-4 transition-transform', expanded && 'rotate-180')} aria-hidden="true" />
            </button>
          )}
        </div>

        <ul id="category-list" className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 lg:gap-4">
          {shown.map((c) => {
            const Icon = categoryIcon(c.key);
            const n = counts.get(c.key.toLowerCase()) ?? 0;
            return (
              <li key={c.key}>
                <Link
                  to={paths.category(c.key)}
                  className="group flex h-full flex-col items-start gap-3 rounded-2xl border border-ink-200/90 p-4 transition hover:-translate-y-0.5 hover:border-jade-400 hover:shadow-md sm:flex-row sm:items-center dark:border-ink-800 dark:bg-ink-900 dark:hover:border-jade-400"
                >
                  <span className={cn('grid size-11 shrink-0 place-items-center rounded-xl', ICON_TONES[c.key] ?? 'bg-jade-50 text-jade-700')}>
                    <Icon className="size-[21px]" aria-hidden="true" />
                  </span>
                  <span className="flex-1">
                    <span className="block text-sm font-bold text-ink-950 dark:text-white">{c.label}</span>
                    {n > 0 && (
                      <span className="mt-1 block text-xs tabular-nums text-ink-600 dark:text-ink-300">
                        {n.toLocaleString('en-NG')} {n === 1 ? 'business' : 'businesses'}
                      </span>
                    )}
                  </span>
                  <ArrowUpRight className="hidden size-4 shrink-0 text-ink-400 transition group-hover:text-jade-600 sm:block" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      </Container>
    </section>
  );
}
