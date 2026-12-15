import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { Container } from './Container';

/** Night indigo with a faint adire ring pattern on the inner pages. */
function StageBackdrop() {
  return (
    <div aria-hidden="true" className="absolute inset-0 -z-10">
      <div className="absolute inset-0 bg-[radial-gradient(90%_140%_at_85%_0%,#1b2660_0%,#0f1738_55%,#0a1022_100%)]" />
      <div className="stage-pattern absolute inset-0 opacity-[0.06] [-webkit-mask-image:linear-gradient(100deg,#000_10%,transparent_70%)] [mask-image:linear-gradient(100deg,#000_10%,transparent_70%)]" />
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
