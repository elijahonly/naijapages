import { ChevronRight } from 'lucide-react';
import { cn } from '../../lib/cn';
import { Link } from './Link';

export interface Crumb {
  label: string;
  to?: string;
}

export function Breadcrumbs({ trail, className }: { trail: Crumb[]; className?: string }) {
  return (
    <nav aria-label="Breadcrumb" className={cn('text-sm', className)}>
      <ol className="flex flex-wrap items-center gap-1.5">
        {trail.map((c, i) => (
          <li key={c.label} className="flex items-center gap-1.5">
            {i > 0 && <ChevronRight className="h-3.5 w-3.5 opacity-50" aria-hidden="true" />}
            {c.to && i < trail.length - 1 ? (
              <Link to={c.to} className="rounded underline-offset-4 hover:underline">
                {c.label}
              </Link>
            ) : (
              <span aria-current={i === trail.length - 1 ? 'page' : undefined}>{c.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
