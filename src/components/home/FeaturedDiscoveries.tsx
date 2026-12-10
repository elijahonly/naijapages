import { Bookmark, MapPin, Star } from 'lucide-react';
import { useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useUi } from '../../context/UiContext';
import { FEATURED_BUSINESS_COUNT } from '../../lib/config';
import { cn } from '../../lib/cn';
import { pickDaily, useDayKey } from '../../lib/daily';
import { exploreUrl } from '../../lib/exploreQuery';
import { formatStateLabel, ratingSummary } from '../../lib/format';
import { categoryByKey } from '../../lib/search';
import type { Business } from '../../types';
import { VerifiedBadge } from '../ui/Badge';
import { BusinessThumb } from '../ui/BusinessThumb';
import { Container } from '../ui/Container';
import { Link } from '../ui/Link';
import { SectionHeading } from '../ui/SectionHeading';

const SHOWN = 6;

function FeaturedCard({ business }: { business: Business }) {
  const ui = useUi();
  const saved = ui.bookmarks.includes(business.id);
  const rating = ratingSummary(business);
  const category = categoryByKey(business.category)?.label ?? business.category;

  return (
    <article className="group relative flex h-full min-w-[78vw] snap-start flex-col overflow-hidden rounded-3xl sm:w-full bg-white ring-1 ring-ink-200/90 transition-[box-shadow,transform] duration-300 hover:-translate-y-0.5 hover:shadow-xl sm:min-w-0 dark:bg-ink-900 dark:ring-ink-800">
      <button type="button" onClick={() => ui.openBusiness(business)} className="flex flex-1 flex-col text-left">
        <div className="relative">
          <BusinessThumb business={business} variant="cover" className="aspect-[4/3] w-full" />
          {business.isVerified && (
            <span className="absolute left-3 top-3">
              <VerifiedBadge className="bg-white/90 shadow-sm backdrop-blur dark:bg-ink-950/80" />
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col p-5">
          <p className="text-[13px] font-semibold text-jade-700 dark:text-jade-300">{category}</p>
          <h3 className="type-subtitle mt-1 line-clamp-2 text-[1.5rem] leading-snug text-ink-950 dark:text-white">{business.name}</h3>
          <p className="mt-2 flex items-start gap-1.5 text-sm text-ink-600 dark:text-ink-300">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" aria-hidden="true" />
            {business.lga ? `${business.lga}, ` : ''}
            {formatStateLabel(business.state)}
          </p>
          <div className="mt-auto flex items-center justify-between pt-5">
            <span className="inline-flex items-center gap-1 text-sm font-semibold text-ink-700 dark:text-ink-100">
              {rating.hasRating ? (
                <>
                  <Star className="h-4 w-4 fill-brass-400 text-brass-500" aria-hidden="true" />
                  {rating.label}
                  <span className="font-normal text-ink-500 dark:text-ink-300">({business.reviewsCount})</span>
                </>
              ) : (
                <span className="font-medium text-ink-500 dark:text-ink-300">New on NaijaPages</span>
              )}
            </span>
            <span className="text-sm font-semibold text-ink-900 underline decoration-ink-300 underline-offset-4 group-hover:decoration-jade-600 dark:text-white">View business</span>
          </div>
        </div>
      </button>
      <button
        type="button"
        aria-pressed={saved}
        aria-label={saved ? `Remove ${business.name} from saved` : `Save ${business.name}`}
        onClick={() => ui.toggleBookmark(business.id)}
        className={cn(
          'absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full backdrop-blur transition',
          saved ? 'bg-brass-400 text-ink-950' : 'bg-white/90 text-ink-700 hover:bg-white dark:bg-ink-950/80 dark:text-ink-100',
        )}
      >
        <Bookmark className={cn('h-[18px] w-[18px]', saved && 'fill-current')} aria-hidden="true" />
      </button>
    </article>
  );
}

/**
 * Verified businesses, picked afresh each day (Nigerian time) so the same few never crowd the page. Rendered only when there
 * is something real to show: no verified listings, no section.
 */
export function FeaturedDiscoveries() {
  const { businesses } = useData();
  const today = useDayKey();

  const picks = useMemo(() => {
    const pool = businesses.filter((b) => b.isVerified);
    return pickDaily(pool, (b) => b.id, FEATURED_BUSINESS_COUNT, today, 'biz:nationwide').slice(0, SHOWN);
  }, [businesses, today]);

  if (picks.length === 0) return null;

  return (
    <section aria-labelledby="featured-title" className="bg-ink-100/60 py-20 sm:py-28 dark:bg-ink-900/40">
      <Container>
        <SectionHeading
          id="featured-title"
          title="Featured today"
          description="Verified businesses, chosen fresh every day at midnight, Nigerian time."
          action={
            <Link to={exploreUrl({ verified: true })} className="text-sm font-semibold text-ink-900 underline decoration-ink-300 underline-offset-[6px] transition hover:decoration-jade-600 dark:text-white">
              All verified businesses
            </Link>
          }
        />
        <ul className="scrollbar-none -mx-5 mt-12 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-6 sm:overflow-visible sm:px-0 lg:grid-cols-3">
          {picks.map((b) => (
            <li key={b.id} className="flex">
              <FeaturedCard business={b} />
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}
