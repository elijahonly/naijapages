import type { ElementType, ReactNode } from 'react';
import { cn } from '../../lib/cn';

/** The page gutter and maximum width used by every section, so edges line up down the whole page. */
export function Container({ as: Tag = 'div', className, children, ...rest }: { as?: ElementType; className?: string; children: ReactNode } & Record<string, unknown>) {
  return (
    <Tag className={cn('mx-auto w-full max-w-[1240px] px-5 sm:px-8 lg:px-10', className)} {...rest}>
      {children}
    </Tag>
  );
}
