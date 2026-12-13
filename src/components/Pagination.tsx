import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import React from 'react';
import { cn } from '../lib/cn';

interface PaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}

export const PAGE_SIZES = [12, 24, 36, 48] as const;

const step =
  'grid h-10 w-10 place-items-center rounded-full text-ink-700 ring-1 ring-inset ring-ink-200 transition-colors hover:enabled:bg-ink-100 disabled:opacity-40 dark:text-ink-100 dark:ring-ink-700 dark:hover:enabled:bg-ink-800';

export const Pagination: React.FC<PaginationProps> = ({ currentPage, totalItems, pageSize, onPageChange, onPageSizeChange }) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalItems === 0) return null;

  const startItem = (currentPage - 1) * pageSize + 1;
  const endItem = Math.min(currentPage * pageSize, totalItems);

  // A window of page numbers with ellipses, so the control stays one line long.
  const pages: Array<number | '…'> =
    totalPages <= 7
      ? Array.from({ length: totalPages }, (_, i) => i + 1)
      : currentPage <= 4
        ? [1, 2, 3, 4, 5, '…', totalPages]
        : currentPage >= totalPages - 3
          ? [1, '…', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages]
          : [1, '…', currentPage - 1, currentPage, currentPage + 1, '…', totalPages];

  const go = (page: number) => {
    if (page >= 1 && page <= totalPages && page !== currentPage) onPageChange(page);
  };

  return (
    <nav aria-label="Pagination" className="mt-10 flex flex-col items-center justify-between gap-5 border-t border-ink-200 pt-6 text-sm dark:border-ink-800 sm:flex-row">
      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-ink-600 dark:text-ink-300">
        <p>
          Showing <b className="font-semibold text-ink-900 dark:text-white">{startItem}</b> to <b className="font-semibold text-ink-900 dark:text-white">{endItem}</b> of{' '}
          <b className="font-semibold text-ink-900 dark:text-white">{totalItems}</b>
        </p>
        <label className="flex items-center gap-2">
          <span>Per page</span>
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="h-9 cursor-pointer rounded-full bg-white px-3 font-semibold text-ink-900 ring-1 ring-inset ring-ink-200 dark:bg-ink-900 dark:text-white dark:ring-ink-700"
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <button type="button" onClick={() => go(1)} disabled={currentPage === 1} className={cn(step, 'hidden sm:grid')} aria-label="First page">
          <ChevronsLeft className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => go(currentPage - 1)} disabled={currentPage === 1} className={step} aria-label="Previous page">
          <ChevronLeft className="h-4 w-4" />
        </button>
        {pages.map((p, i) =>
          p === '…' ? (
            <span key={`gap-${i}`} aria-hidden="true" className="px-1 text-ink-400">
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => go(p)}
              aria-current={p === currentPage ? 'page' : undefined}
              aria-label={`Page ${p}`}
              className={cn(
                'h-10 min-w-10 rounded-full px-3 text-sm font-semibold tabular-nums transition-colors',
                p === currentPage ? 'bg-ink-900 text-white dark:bg-ivory dark:text-ink-950' : 'text-ink-700 ring-1 ring-inset ring-ink-200 hover:bg-ink-100 dark:text-ink-100 dark:ring-ink-700 dark:hover:bg-ink-800',
              )}
            >
              {p}
            </button>
          ),
        )}
        <button type="button" onClick={() => go(currentPage + 1)} disabled={currentPage === totalPages} className={step} aria-label="Next page">
          <ChevronRight className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => go(totalPages)} disabled={currentPage === totalPages} className={cn(step, 'hidden sm:grid')} aria-label="Last page">
          <ChevronsRight className="h-4 w-4" />
        </button>
      </div>
    </nav>
  );
};
