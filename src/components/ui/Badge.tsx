import { BadgeCheck } from 'lucide-react';
import { cn } from '../../lib/cn';

export function VerifiedBadge({ className, label = 'Verified' }: { className?: string; label?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full bg-jade-50 px-2 py-0.5 text-[11px] font-semibold text-jade-700 dark:bg-jade-950/70 dark:text-jade-300', className)}>
      <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </span>
  );
}
