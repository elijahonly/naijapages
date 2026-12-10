import { cn } from '../../lib/cn';

/** A quiet placeholder block. Honours reduced motion through the global animation rule. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('skeleton rounded-xl bg-ink-200/70 dark:bg-ink-800', className)} />;
}
