import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

/** Used wherever a list can legitimately be empty. Say what is true, then offer the next step. */
export function EmptyState({ icon, title, children, actions, className }: { icon?: ReactNode; title: string; children?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn('mx-auto flex max-w-lg flex-col items-center rounded-3xl border border-dashed border-ink-200 px-6 py-12 text-center dark:border-ink-800', className)}>
      {icon && <div className="mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-ink-100 text-ink-600 dark:bg-ink-800 dark:text-ink-300">{icon}</div>}
      <h3 className="type-subtitle text-2xl text-ink-900 dark:text-white">{title}</h3>
      {children && <p className="mt-2 max-w-md text-sm leading-relaxed text-ink-600 dark:text-ink-300">{children}</p>}
      {actions && <div className="mt-6 flex flex-wrap items-center justify-center gap-3">{actions}</div>}
    </div>
  );
}
