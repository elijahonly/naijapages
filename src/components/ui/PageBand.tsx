import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { Container } from './Container';

/** Night indigo with a faint adire ring pattern. Shared by the homepage hero and every page band. */
export function StageBackdrop({ variant = 'band' }: { variant?: 'band' | 'hero' }) {
  const hero = variant === 'hero';
  return (
    <div aria-hidden="true" className="absolute inset-0 -z-10">
      <div className={cn('absolute inset-0', hero ? 'bg-[radial-gradient(85%_95%_at_74%_44%,#1d2962_0%,#111a3f_46%,#0a1022_100%)]' : 'bg-[radial-gradient(90%_140%_at_85%_0%,#1b2660_0%,#0f1738_55%,#0a1022_100%)]')} />
      <div
        className={cn(
          'stage-pattern absolute inset-0 opacity-[0.06]',
          hero
            ? '[-webkit-mask-image:radial-gradient(75%_85%_at_16%_30%,#000_15%,transparent_72%)] [mask-image:radial-gradient(75%_85%_at_16%_30%,#000_15%,transparent_72%)]'
            : '[-webkit-mask-image:linear-gradient(100deg,#000_10%,transparent_70%)] [mask-image:linear-gradient(100deg,#000_10%,transparent_70%)]',
        )}
      />
      {hero && (
        <>
          <div className="absolute right-[6%] top-[14%] h-[58%] w-[48%] rounded-full bg-brass-400/[0.07] blur-[110px]" />
          <div className="absolute inset-y-0 left-0 w-[58%] bg-gradient-to-r from-ink-950/70 via-ink-950/25 to-transparent" />
        </>
      )}
    </div>
  );
}

/**
 * The dark band every page opens with. It slides up under the transparent header (`data-hero` tells the header to stay
 * transparent while this is on screen), then the page continues on a light surface.
 */
export function PageBand({ children, className, innerClassName }: { children: ReactNode; className?: string; innerClassName?: string }) {
  return (
    <section data-hero className={cn('surface-dark relative isolate -mt-[4.25rem] overflow-hidden rounded-b-[2rem] bg-ink-950 text-ivory sm:rounded-b-[2.75rem]', className)}>
      <StageBackdrop />
      <Container className={cn('pb-10 pt-[6.25rem] sm:pb-14 sm:pt-[7rem]', innerClassName)}>{children}</Container>
    </section>
  );
}
