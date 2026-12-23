import {
  ArrowUpRight, Building2, Car, Clock, Factory, MapPin, Shirt, Smartphone, Sofa, Tag, Tv,
  Wheat, Wrench, type LucideIcon,
} from 'lucide-react';
import { cn } from '../lib/cn';
import { marketPrice, type MarketLink } from '../services/marketWatch';
import type { MarketplaceCategory } from '../types';

/** One line icon per marketplace category, in the same family as the directory's. */
const MARKET_ICONS: Record<MarketplaceCategory, LucideIcon> = {
  'Phones & Tablets': Smartphone,
  Vehicles: Car,
  'Electronics & Appliances': Tv,
  'Fashion & Beauty': Shirt,
  'Home, Furniture & Living': Sofa,
  'Real Estate': Building2,
  'Agriculture & Food': Wheat,
  'Commercial & Industrial': Factory,
  Services: Wrench,
};
export const marketIcon = (key: string): LucideIcon => MARKET_ICONS[key as MarketplaceCategory] ?? Tag;

const seenFormat = new Intl.DateTimeFormat('en-NG', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos',
});

/** External sources supply a destination and listing details, without member profiles or photos. */
export function MarketLinkCard({ item, preview = false }: { item: MarketLink; preview?: boolean }) {
  const Icon = marketIcon(item.category);
  return (
    <a
      href={item.url}
      rel="noopener noreferrer nofollow"
      target="_blank"
      className={cn(
        'group relative flex min-w-0 flex-col overflow-hidden border border-slate-200 bg-white shadow-xs transition hover:border-jade-600 hover:shadow-lg focus-visible:ring-2 focus-visible:ring-jade-600 dark:border-slate-800 dark:bg-slate-900',
        preview ? 'h-full w-[72vw] max-w-[19rem] shrink-0 snap-start rounded-3xl sm:w-full sm:max-w-none' : 'rounded-xl',
      )}
    >
      <div className="flex items-center gap-3 bg-ink-100/60 p-4 dark:bg-ink-800">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white text-ink-700 shadow-sm dark:bg-ink-900 dark:text-ivory">
          <Icon size={22} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-ink-900 dark:text-white">{item.provider}</p>
          <p className="truncate text-xs text-ink-600 dark:text-ink-300">{item.category}</p>
        </div>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <p className="text-lg font-extrabold text-emerald-700 dark:text-emerald-400">{marketPrice(item.price)}</p>
        <h3 className="mt-1 break-words text-[15px] font-semibold leading-snug text-ink-950 group-hover:text-jade-700 dark:text-white dark:group-hover:text-jade-300">
          {item.title}
        </h3>
        <div className="mt-auto space-y-2 pt-4 text-xs text-ink-600 dark:text-ink-300">
          {item.area && <p className="flex items-center gap-1.5"><MapPin size={14} aria-hidden="true" />{item.area}</p>}
          {item.status === 'missing' && <p className="font-semibold text-amber-700 dark:text-amber-300">Rechecking availability</p>}
          <p className="flex items-center gap-1.5"><Clock size={14} aria-hidden="true" />Last seen {seenFormat.format(item.seen)}</p>
        </div>
        <span className="mt-4 flex items-center justify-between gap-2 border-t border-ink-100 pt-3 text-sm font-bold text-jade-700 dark:border-ink-700 dark:text-jade-300">
          View on {item.provider} <ArrowUpRight size={17} aria-hidden="true" />
          <span className="sr-only"> (opens in a new tab)</span>
        </span>
      </div>
    </a>
  );
}
