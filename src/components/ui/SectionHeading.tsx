import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

/**
 * The heading block used by every homepage section: a display title, one quiet sentence, an optional action at the right.
 * `eyebrow` is a short label above the title, for a section that needs to announce what it is at a glance.
 */
export function SectionHeading({
  id,
  eyebrow,
  title,
  description,
  action,
  className,
  tone = 'auto',
}: {
  id?: string;
  eyebrow?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  tone?: 'auto' | 'dark';
}) {
  return (
    <div className={cn('flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-10', className)}>
      <div className="max-w-xl">
        {eyebrow && <div className={cn('mb-4 text-sm font-semibold', tone === 'dark' ? 'text-brass-300' : 'text-ink-700 dark:text-ink-200')}>{eyebrow}</div>}
        <h2 id={id} className={cn('type-title text-[clamp(2rem,4.2vw,3.25rem)]', tone === 'dark' ? 'text-ivory' : 'text-ink-950 dark:text-white')}>
          {title}
        </h2>
        {description && <p className={cn('mt-3 text-base leading-relaxed sm:text-[17px]', tone === 'dark' ? 'text-ivory/70' : 'text-ink-600 dark:text-ink-300')}>{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
