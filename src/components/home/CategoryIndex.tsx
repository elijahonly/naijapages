import { ArrowUpRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useData } from '../../context/DataContext';
import { cn } from '../../lib/cn';
import { paths } from '../../lib/router';
import { DIRECTORY_CATEGORIES } from '../../lib/search';
import { Container } from '../ui/Container';
import { Link } from '../ui/Link';
import { SectionHeading } from '../ui/SectionHeading';
import { categoryIcon } from './categoryMeta';

/** What people usually look for first. Used until real listing counts say otherwise. */
const DEFAULT_ORDER = ['Food', 'Health', 'Hotels', 'Retail', 'Auto', 'Education', 'Finance', 'Services', 'Beauty', 'Artisans', 'Tech'];
const FIRST_SCREEN = 8;

/** Categories as a quiet, scannable index: line icon, name, how many businesses are in it. No cards, no colour wall. */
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
    <section id="categories" aria-labelledby="categories-title" className="py-20 sm:py-28">
      <Container>
        <SectionHeading
          id="categories-title"
          title="Browse businesses by category"
          description="Every business on NaijaPages belongs to one of these. Pick one to see who is listed, state by state."
          action={
            <Link to={paths.explore} className="text-sm font-semibold text-ink-900 underline decoration-ink-300 underline-offset-[6px] transition hover:decoration-jade-600 dark:text-white">
              View all businesses
            </Link>
          }
        />

        <ul className="mt-12 grid grid-cols-1 gap-x-16 border-t border-ink-200 md:grid-cols-2 dark:border-ink-800">
          {shown.map((c) => {
            const Icon = categoryIcon(c.key);
            const n = counts.get(c.key.toLowerCase()) ?? 0;
            return (
              <li key={c.key} className="border-b border-ink-200 dark:border-ink-800">
                <Link
                  to={paths.category(c.key)}
                  className="group -mx-3 flex items-center gap-4 rounded-2xl px-3 py-5 transition-colors hover:bg-ink-100/70 dark:hover:bg-ink-900"
                >
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-ink-100 text-ink-700 transition-colors group-hover:bg-jade-600 group-hover:text-white dark:bg-ink-800 dark:text-ink-200">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="type-subtitle min-w-0 flex-1 text-[1.45rem] leading-tight text-ink-950 sm:text-[1.65rem] dark:text-white">{c.label}</span>
                  {n > 0 && (
                    <span className="text-sm tabular-nums text-ink-500 dark:text-ink-300">
                      {n}
                      <span className="sr-only"> {n === 1 ? 'business' : 'businesses'}</span>
                    </span>
                  )}
                  <ArrowUpRight className="h-4 w-4 shrink-0 -translate-x-1 text-ink-400 opacity-0 transition group-hover:translate-x-0 group-hover:opacity-100" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>

        {ordered.length > FIRST_SCREEN && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className={cn('mt-8 rounded-full px-5 py-2.5 text-sm font-semibold ring-1 ring-inset ring-ink-300 text-ink-800 transition hover:bg-ink-100 dark:text-ink-100 dark:ring-ink-700 dark:hover:bg-ink-800')}
          >
            {expanded ? 'Show fewer categories' : `Show all ${ordered.length} categories`}
          </button>
        )}
      </Container>
    </section>
  );
}
