import { useState } from 'react';
import { cn } from '../../lib/cn';
import { hashString } from '../../lib/daily';
import type { Business } from '../../types';

const TONES = ['from-adire-700 to-adire-900', 'from-jade-800 to-jade-950', 'from-brass-700 to-brass-900', 'from-ink-600 to-ink-900'];

interface BusinessThumbProps {
  business: Pick<Business, 'id' | 'name' | 'logoUrl' | 'coverImageUrl'>;
  /** `logo` prefers the logo and fills a square; `cover` prefers the cover photo and fills a wide frame. */
  variant?: 'logo' | 'cover';
  className?: string;
}

/**
 * The picture for a business. Uses the real logo or cover when there is one; otherwise a tile with the business's initial
 * (the tone is derived from its id, so it is stable). Never a stock photo and never a placeholder pretending to be one.
 */
export function BusinessThumb({ business, variant = 'logo', className }: BusinessThumbProps) {
  const [failed, setFailed] = useState(false);
  const src = variant === 'cover' ? business.coverImageUrl || business.logoUrl : business.logoUrl || business.coverImageUrl;
  const tone = TONES[hashString(business.id) % TONES.length];
  const initial = [...business.name.trim()][0]?.toUpperCase() ?? 'N';

  if (src && !failed) {
    return (
      <div className={cn('overflow-hidden bg-ink-100 dark:bg-ink-800', variant === 'logo' ? 'rounded-2xl' : '', className)}>
        <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      </div>
    );
  }
  return (
    <div aria-hidden="true" className={cn('relative grid place-items-center overflow-hidden bg-gradient-to-br text-ivory', tone, variant === 'logo' ? 'rounded-2xl' : '', className)}>
      <div className="stage-pattern absolute inset-0 opacity-[0.12]" />
      <span className={cn('type-title relative', variant === 'logo' ? 'text-3xl' : 'text-7xl')}>{initial}</span>
    </div>
  );
}
