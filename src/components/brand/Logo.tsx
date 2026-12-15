import { useId } from 'react';
import { cn } from '../../lib/cn';
import { NIGERIA_OUTLINE } from './nigeriaOutline';

/** Three equal vertical bands clipped to Nigeria's outline. Header and footer share a page. */
export function NigeriaMark({ className }: { className?: string }) {
  const flag = useId();
  return (
    <svg viewBox={NIGERIA_OUTLINE.viewBox} aria-hidden="true" focusable="false" className={cn('w-auto', className ?? 'h-6')}>
      <defs>
        <linearGradient id={flag}>
          <stop offset="0%" stopColor="#008751" />
          <stop offset="33.333%" stopColor="#008751" />
          <stop offset="33.333%" stopColor="#fff" />
          <stop offset="66.667%" stopColor="#fff" />
          <stop offset="66.667%" stopColor="#008751" />
        </linearGradient>
      </defs>
      <path d={NIGERIA_OUTLINE.path} fill={`url(#${flag})`} stroke="#008751" strokeWidth="0.9" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <NigeriaMark className="h-8" />
      <span className="font-display text-[1.55rem] font-semibold leading-none tracking-tight">NaijaPages</span>
    </span>
  );
}
