import { Check, ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

/** A native <select> dressed as a pill. Native, so it is accessible everywhere and shows the OS picker on phones. */
export function SelectPill({ label, value, onChange, children, className }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode; className?: string }) {
  return (
    <label className={cn('relative inline-flex', className)}>
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 max-w-[13rem] cursor-pointer appearance-none rounded-full bg-white pl-4 pr-9 text-sm font-medium text-ink-800 ring-1 ring-inset ring-ink-200 transition hover:ring-ink-300 dark:bg-ink-900 dark:text-ink-100 dark:ring-ink-700 dark:hover:ring-ink-600"
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden="true" />
    </label>
  );
}

export function TogglePill({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-medium transition-colors',
        pressed
          ? 'bg-jade-600 text-white hover:bg-jade-700'
          : 'bg-white text-ink-800 ring-1 ring-inset ring-ink-200 hover:ring-ink-300 dark:bg-ink-900 dark:text-ink-100 dark:ring-ink-700 dark:hover:ring-ink-600',
      )}
    >
      {pressed && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
      {children}
    </button>
  );
}
