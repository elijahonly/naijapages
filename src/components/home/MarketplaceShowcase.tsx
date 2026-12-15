import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  Car,
  Factory,
  MapPin,
  Plus,
  Shirt,
  ShoppingBag,
  Smartphone,
  Sofa,
  Tag,
  Tv,
  Wheat,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useData } from '../../context/DataContext';
import { useUi } from '../../context/UiContext';
import { MARKETPLACE_CATEGORIES, marketplaceCategorySlug } from '../../data/marketplaceData';
import { cn } from '../../lib/cn';
import { formatStateLabel } from '../../lib/format';
import { paths } from '../../lib/router';
import { timeAgo } from '../../services/content';
import type { MarketplaceCategory, MarketplaceItem } from '../../types';
import { Button, ButtonLink } from '../ui/Button';
import { Container } from '../ui/Container';
import { Link } from '../ui/Link';
import { SectionHeading } from '../ui/SectionHeading';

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
const marketIcon = (key: string): LucideIcon => MARKET_ICONS[key as MarketplaceCategory] ?? Tag;

const CATEGORIES = MARKETPLACE_CATEGORIES.filter((c) => c.key !== 'All');
/** Ads are shown in whole rows of four (two on tablets): 4 or 8 of the newest. Fewer than four end with an invitation. */
const ROW = 4;
/** With 1, 2 or 3 ads, how wide the invitation to sell is, so it finishes the row. */
const INVITE_SPAN: Record<number, string> = { 1: 'sm:col-span-1 lg:col-span-3', 2: 'sm:col-span-2 lg:col-span-2', 3: 'sm:col-span-1 lg:col-span-1' };

const naira = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 });

const marketplaceCategoryUrl = (key: string) => `${paths.marketplace}?category=${marketplaceCategorySlug(key)}`;

function AdCard({ item, onOpen }: { item: MarketplaceItem; onOpen: (item: MarketplaceItem) => void }) {
  const [broken, setBroken] = useState(false);
  const Icon = marketIcon(item.category);
  const place = item.locationHub || [item.lga, formatStateLabel(item.state)].filter(Boolean).join(', ');

  return (
    <article className="group relative flex h-full w-[72vw] max-w-[19rem] shrink-0 snap-start flex-col overflow-hidden rounded-3xl bg-white ring-1 ring-ink-200/90 transition-[box-shadow,transform] duration-300 hover:-translate-y-0.5 hover:shadow-xl has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-jade-600 sm:w-full sm:min-w-0 sm:max-w-none sm:shrink dark:bg-ink-900 dark:ring-ink-800 dark:has-[:focus-visible]:ring-brass-400">
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-ink-100 dark:bg-ink-800">
        {item.imageUrl && !broken ? (
          <img
            src={item.imageUrl}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setBroken(true)}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
          />
        ) : (
          <span className="grid h-full w-full place-items-center text-ink-300 dark:text-ink-600">
            <Icon className="h-10 w-10" aria-hidden="true" />
          </span>
        )}
        {item.condition && (
          <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-1 text-xs font-semibold text-ink-800 shadow-sm backdrop-blur dark:bg-ink-950/80 dark:text-ink-100">
            {item.condition}
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <p className="flex items-baseline gap-2">
          <span className="type-subtitle text-[1.45rem] leading-none text-ink-950 dark:text-white">{naira.format(item.price)}</span>
          {item.isNegotiable && <span className="text-xs font-semibold text-ink-500 dark:text-ink-300">Negotiable</span>}
        </p>
        <h4 className="mt-2 line-clamp-2 text-[15px] font-medium leading-snug text-ink-700 dark:text-ink-200">
          {/* The title is the card's one control; its hit area stretches over the whole card. */}
          <button type="button" onClick={() => onOpen(item)} className="text-left after:absolute after:inset-0 after:content-[''] focus-visible:outline-none">
            {item.title}
          </button>
        </h4>
        <p className="mt-auto flex items-center gap-1.5 pt-4 text-[13px] text-ink-500 dark:text-ink-300">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-ink-400" aria-hidden="true" />
          <span className="truncate">{place}</span>
          {item.createdAt ? <span className="ml-auto shrink-0 pl-2">{timeAgo(item.createdAt)}</span> : null}
        </p>
      </div>
    </article>
  );
}

function SellCard({ onPost }: { onPost: () => void }) {
  return (
    <button
      type="button"
      onClick={onPost}
      className="group flex min-h-[19rem] w-[72vw] max-w-[19rem] shrink-0 snap-start flex-col items-start justify-end rounded-3xl border-2 border-dashed border-ink-300 p-6 text-left transition-colors duration-300 hover:border-brass-400 hover:bg-brass-50/70 sm:w-full sm:min-w-0 sm:max-w-none sm:shrink dark:border-ink-700 dark:hover:border-brass-400/70 dark:hover:bg-brass-950/25"
    >
      <span className="grid h-12 w-12 place-items-center rounded-full bg-ink-950 text-ivory transition-colors group-hover:bg-brass-400 group-hover:text-ink-950 dark:bg-ivory dark:text-ink-950">
        <Plus className="h-5 w-5" aria-hidden="true" />
      </span>
      <span className="type-subtitle mt-5 text-[1.6rem] leading-tight text-ink-950 dark:text-white">Got something to sell?</span>
      <span className="mt-2 text-sm leading-relaxed text-ink-600 dark:text-ink-300">Post a free ad with photos and your price. Buyers call or WhatsApp you directly.</span>
    </button>
  );
}

/**
 * The marketplace, after the business categories: what can be bought and sold, how much of each is on offer
 * now, and the newest real ads. Nothing here is invented. With no ads yet, the section says so and invites the first one.
 */
export function MarketplaceShowcase() {
  const { marketplaceItems, ready, error } = useData();
  const ui = useUi();

  const live = useMemo(() => marketplaceItems.filter((i) => !i.status || i.status === 'active'), [marketplaceItems]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of live) m.set(i.category, (m.get(i.category) ?? 0) + 1);
    return m;
  }, [live]);
  const latest = useMemo(() => {
    const shown = live.length >= ROW * 2 ? ROW * 2 : live.length >= ROW ? ROW : live.length;
    return [...live].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, shown);
  }, [live]);
  const hasAds = latest.length > 0;

  return (
    <section id="marketplace" aria-labelledby="marketplace-title" className="scroll-mt-24 py-16 sm:py-20">
      <Container>
        <SectionHeading
          id="marketplace-title"
          eyebrow={
            <span className="inline-flex items-center gap-2 rounded-full bg-ink-950 py-1.5 pl-2 pr-3.5 text-[13px] text-ivory dark:bg-white/10">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-brass-400 text-ink-950">
                <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              NaijaPages Marketplace
            </span>
          }
          title="Buy and sell across Nigeria"
          description="Phones, cars, fashion, property and more, from people and businesses in every state. Posting is free, and you deal with the seller directly."
          action={
            <div className="flex flex-wrap gap-3 sm:flex-col sm:items-end lg:flex-row">
              <ButtonLink to={paths.marketplace} variant="primary" size="lg" trailing={<ArrowRight className="h-4 w-4" aria-hidden="true" />}>
                Browse marketplace
              </ButtonLink>
              {hasAds && (
                <Button variant="brass" size="lg" leading={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={ui.openPostAd}>
                  Post a free ad
                </Button>
              )}
            </div>
          }
        />

        <ul className="mt-10 grid grid-cols-2 gap-3 sm:mt-12 sm:grid-cols-3 sm:gap-4 [&>li:last-child:nth-child(odd)]:col-span-2 sm:[&>li:last-child:nth-child(odd)]:col-span-1">
          {CATEGORIES.map((c) => {
            const Icon = marketIcon(c.key);
            const n = counts.get(c.key) ?? 0;
            return (
              <li key={c.key}>
                <Link
                  to={marketplaceCategoryUrl(c.key)}
                  className="group relative flex h-full items-center gap-3 rounded-2xl bg-white p-3.5 max-[440px]:flex-col max-[440px]:items-start ring-1 ring-ink-200/90 transition-[box-shadow,transform] duration-300 hover:-translate-y-0.5 hover:shadow-lg hover:ring-brass-400/70 sm:flex-col sm:items-start sm:gap-0 sm:p-5 dark:bg-ink-900 dark:ring-ink-800 dark:hover:ring-brass-400/60"
                >
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-ink-100 text-ink-700 transition-colors duration-300 group-hover:bg-ink-950 group-hover:text-brass-300 sm:h-12 sm:w-12 dark:bg-ink-800 dark:text-ink-200 dark:group-hover:bg-brass-400 dark:group-hover:text-ink-950">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1 sm:mt-5 sm:w-full">
                    <span className="block text-[15px] font-semibold leading-snug text-ink-950 sm:type-subtitle sm:text-[1.45rem] sm:leading-tight dark:text-white">{c.label}</span>
                    <span className="mt-1 hidden text-sm text-ink-500 sm:line-clamp-1 dark:text-ink-300">{c.description}</span>
                    {n > 0 && (
                      <span className="mt-1 block text-[13px] font-semibold tabular-nums text-jade-700 sm:mt-3 dark:text-jade-300">
                        {n.toLocaleString('en-NG')} for sale
                      </span>
                    )}
                  </span>
                  <ArrowUpRight className="absolute right-4 top-4 hidden h-4 w-4 -translate-x-1 text-ink-400 opacity-0 transition group-hover:translate-x-0 group-hover:opacity-100 sm:block" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>

        {!ready ? (
          <div aria-hidden="true" className="mt-14 grid grid-cols-1 gap-5 sm:mt-16 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className={i > 0 ? 'hidden sm:block' : undefined}>
                <div className="skeleton aspect-[4/3] rounded-3xl bg-ink-100 dark:bg-ink-800" />
                <div className="skeleton mt-4 h-5 w-1/2 rounded-full bg-ink-100 dark:bg-ink-800" />
                <div className="skeleton mt-3 h-4 w-3/4 rounded-full bg-ink-100 dark:bg-ink-800" />
              </div>
            ))}
          </div>
        ) : hasAds ? (
          <div className="mt-14 sm:mt-16">
            <div className="flex items-end justify-between gap-4">
              <h3 className="type-subtitle text-[1.75rem] leading-tight text-ink-950 dark:text-white">Just listed</h3>
              <Link
                to={paths.marketplace}
                className="shrink-0 text-sm font-semibold text-ink-900 underline decoration-ink-300 underline-offset-[6px] transition hover:decoration-jade-600 dark:text-white"
              >
                {live.length > latest.length ? `See all ${live.length.toLocaleString('en-NG')} ads` : 'Go to the marketplace'}
              </Link>
            </div>
            <ul className="scrollbar-none -mx-5 mt-6 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-5 sm:overflow-visible sm:px-0 lg:grid-cols-4">
              {latest.map((item) => (
                <li key={item.id} className="flex min-w-0">
                  <AdCard item={item} onOpen={ui.openProduct} />
                </li>
              ))}
              {latest.length < ROW && (
                <li className={cn('flex min-w-0', INVITE_SPAN[latest.length])}>
                  <SellCard onPost={ui.openPostAd} />
                </li>
              )}
            </ul>
          </div>
        ) : error ? null : (
          <div className="surface-dark relative isolate mt-12 overflow-hidden rounded-[2rem] bg-ink-950 px-6 py-10 text-ivory sm:mt-14 sm:rounded-[2.5rem] sm:px-12 sm:py-14">
            <div aria-hidden="true" className="absolute inset-0 -z-10">
              <div className="absolute inset-0 bg-[radial-gradient(70%_120%_at_0%_100%,#1d2962_0%,#0a1022_70%)]" />
              <div className="stage-pattern absolute inset-0 opacity-[0.06] [-webkit-mask-image:linear-gradient(290deg,#000,transparent_65%)] [mask-image:linear-gradient(290deg,#000,transparent_65%)]" />
            </div>
            <div className="flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
              <div className="max-w-xl">
                <h3 className="type-title text-[clamp(1.9rem,3.6vw,2.75rem)] text-ivory">Be the first to sell here.</h3>
                <p className="mt-3 text-base leading-relaxed text-ivory/70 sm:text-[17px]">
                  There are no ads yet. Post one free, with photos, a price and where you are, and buyers can call or WhatsApp you directly.
                </p>
              </div>
              <Button variant="brass" size="lg" leading={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={ui.openPostAd} className="self-start lg:self-auto">
                Post a free ad
              </Button>
            </div>
          </div>
        )}
      </Container>
    </section>
  );
}
