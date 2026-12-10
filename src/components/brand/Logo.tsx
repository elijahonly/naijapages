import { cn } from '../../lib/cn';
import { NIGERIA_OUTLINE } from './nigeriaOutline';

/** Nigeria's real outline with a brass dot at Abuja, then the wordmark. Colours follow `currentColor`. */
export function NigeriaMark({ className }: { className?: string }) {
  const [cx, cy] = NIGERIA_OUTLINE.capital;
  return (
    <svg viewBox={NIGERIA_OUTLINE.viewBox} aria-hidden="true" focusable="false" className={cn('h-6 w-auto', className)}>
      <path d={NIGERIA_OUTLINE.path} fill="currentColor" />
      <circle cx={cx} cy={cy} r="6" className="fill-brass-400" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <NigeriaMark className="h-[1.35rem]" />
      <span className="type-subtitle text-[1.45rem] leading-none tracking-tight">NaijaPages</span>
    </span>
  );
}
