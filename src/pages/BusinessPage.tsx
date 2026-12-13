import {
  Bookmark,
  Building2,
  Clock,
  ExternalLink,
  Flag,
  Globe,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  QrCode,
  Share2,
  ShieldCheck,
  Star,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { VerifiedBadge } from '../components/ui/Badge';
import { BusinessThumb } from '../components/ui/BusinessThumb';
import { Button } from '../components/ui/Button';
import { Container } from '../components/ui/Container';
import { Link } from '../components/ui/Link';
import { PageBand } from '../components/ui/PageBand';
import { Skeleton } from '../components/ui/Skeleton';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useUi } from '../context/UiContext';
import { formatTelUrl, formatWhatsAppUrl } from '../data/nigeriaData';
import { formatStateLabel, hasDistinctStreetAddress, ratingSummary } from '../lib/format';
import { resolveState } from '../lib/places';
import { paths } from '../lib/router';
import { categoryByKey } from '../lib/search';
import { businessSeo, useSeo } from '../lib/seo';
import { fetchDirectoryBusinessById } from '../services/directory';
import type { Business } from '../types';
import { NotFoundPage } from './NotFoundPage';

export function BusinessPage({ id }: { id: string }) {
  const { businesses, marketplaceItems, ready } = useData();
  const ui = useUi();
  const { currentUser } = useAuth();

  const cached = useMemo(() => businesses.find((b) => b.id === id) ?? null, [businesses, id]);
  const [fetched, setFetched] = useState<Business | null>(null);
  const [fetchDone, setFetchDone] = useState(false);

  useEffect(() => {
    setFetched(null);
    setFetchDone(false);
    if (cached) {
      setFetchDone(true);
      return;
    }
    const ctrl = new AbortController();
    void fetchDirectoryBusinessById(id, ctrl.signal)
      .then((item) => {
        if (!ctrl.signal.aborted) {
          setFetched(item);
          setFetchDone(true);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setFetched(null);
          setFetchDone(true);
        }
      });
    return () => ctrl.abort();
  }, [id, cached]);

  const business = cached ?? fetched;
  const loading = !business && !fetchDone && !ready;

  if (!loading && !business) {
    return <NotFoundPage />;
  }

  if (loading || !business) {
    return (
      <>
        <PageBand>
          <Skeleton className="h-5 w-48 bg-white/15" />
          <Skeleton className="mt-6 h-12 w-3/4 max-w-xl bg-white/15" />
          <Skeleton className="mt-4 h-5 w-1/2 max-w-md bg-white/10" />
        </PageBand>
        <Container className="py-10">
          <Skeleton className="h-64 w-full rounded-3xl" />
        </Container>
      </>
    );
  }

  return (
    <BusinessPageContent
      business={business}
      allBusinesses={businesses}
      marketplaceItems={marketplaceItems}
      isBookmarked={ui.bookmarks.includes(business.id)}
      onToggleBookmark={() => ui.toggleBookmark(business.id)}
      onShare={() => ui.openShare(business)}
      onOpenQr={() => ui.openQr(business)}
      onReport={() => ui.openReport({ type: 'business', id: business.id, title: business.name })}
      isOwner={Boolean(currentUser && business.ownerId === currentUser.uid)}
    />
  );
}

function BusinessPageContent({
  business,
  allBusinesses,
  marketplaceItems,
  isBookmarked,
  onToggleBookmark,
  onShare,
  onOpenQr,
  onReport,
  isOwner,
}: {
  business: Business;
  allBusinesses: Business[];
  marketplaceItems: ReturnType<typeof useData>['marketplaceItems'];
  isBookmarked: boolean;
  onToggleBookmark: () => void;
  onShare: () => void;
  onOpenQr: () => void;
  onReport: () => void;
  isOwner: boolean;
}) {
  const seo = useMemo(() => businessSeo(business), [business]);
  useSeo(seo);

  const stateInfo = useMemo(() => resolveState(business.state), [business.state]);
  const categoryInfo = useMemo(() => categoryByKey(business.category), [business.category]);
  const categoryLabel = categoryInfo?.label ?? business.category;
  const rating = ratingSummary(business);

  const whatsappUrl = business.whatsapp
    ? formatWhatsAppUrl(business.whatsapp, business.name)
    : business.originType !== 'bot_discovered' && business.phone
      ? formatWhatsAppUrl(business.phone, business.name)
      : null;

  const trail = [
    { label: 'Home', to: paths.home },
    ...(stateInfo
      ? [
          { label: 'Locations', to: paths.states },
          { label: stateInfo.name === 'FCT' ? 'Abuja (FCT)' : stateInfo.name, to: paths.state(stateInfo.key) },
        ]
      : [{ label: 'Explore', to: paths.explore }]),
    { label: business.name },
  ];

  const socialEntries = useMemo(() => {
    const s = business.socials ?? {};
    return [
      { label: 'LinkedIn', url: s.linkedin },
      { label: 'Instagram', url: s.instagram },
      { label: 'Facebook', url: s.facebook },
      { label: 'X (Twitter)', url: s.twitter },
      { label: 'TikTok', url: s.tiktok },
    ].filter((entry): entry is { label: string; url: string } => Boolean(entry.url));
  }, [business.socials]);

  const sellerAds = useMemo(
    () => marketplaceItems.filter((m) => m.businessId === business.id).slice(0, 6),
    [marketplaceItems, business.id],
  );

  const relatedBusinesses = useMemo(() => {
    const sameCatState = allBusinesses.filter(
      (b) =>
        b.id !== business.id &&
        b.category.toLowerCase() === business.category.toLowerCase() &&
        b.state.toLowerCase() === business.state.toLowerCase(),
    );
    const pool =
      sameCatState.length >= 6
        ? sameCatState
        : [
            ...sameCatState,
            ...allBusinesses.filter(
              (b) =>
                b.id !== business.id &&
                !sameCatState.some((x) => x.id === b.id) &&
                b.category.toLowerCase() === business.category.toLowerCase(),
            ),
          ];
    return pool.slice(0, 6);
  }, [allBusinesses, business.id, business.category, business.state]);

  return (
    <>
      <PageBand>
        <Breadcrumbs trail={trail} className="text-ivory/65 [&_a:hover]:text-ivory" />

        <div className="mt-6 flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-4 sm:gap-5">
            <BusinessThumb
              business={business}
              variant="logo"
              className="h-16 w-16 shrink-0 ring-2 ring-white/15 sm:h-20 sm:w-20"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                <Link
                  to={paths.category(business.category)}
                  className="rounded-full bg-white/10 px-3 py-1 text-ivory hover:bg-white/20"
                >
                  {categoryLabel}
                </Link>
                {business.isVerified && <VerifiedBadge />}
                {business.yearEstablished && (
                  <span className="rounded-full bg-white/10 px-2.5 py-1 text-ivory/80">
                    Est. {business.yearEstablished}
                  </span>
                )}
              </div>

              <h1 className="type-display mt-3 text-[clamp(2rem,4.5vw,3.5rem)] leading-tight text-ivory">
                {business.name}
              </h1>

              <p className="mt-2.5 flex items-center gap-1.5 text-sm text-ivory/75 sm:text-base">
                <MapPin className="h-4 w-4 shrink-0 text-brass-300" aria-hidden="true" />
                <span>
                  {business.lga ? `${business.lga}, ` : ''}
                  {formatStateLabel(business.state)}
                </span>
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 rounded-2xl bg-white/10 px-4 py-3 text-ivory backdrop-blur-xs">
            <Star className="h-5 w-5 fill-brass-400 text-brass-400" aria-hidden="true" />
            <div>
              <p className="text-base font-bold leading-none">{rating.label}</p>
              <p className="mt-1 text-xs text-ivory/70">
                {rating.hasRating ? `${business.reviewsCount} reviews` : 'No ratings yet'}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-7 flex flex-wrap items-center gap-2.5">
          {whatsappUrl && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center gap-2 rounded-full bg-jade-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-jade-500"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              Chat on WhatsApp
            </a>
          )}
          {business.phone && (
            <a
              href={formatTelUrl(business.phone)}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-ivory px-5 text-sm font-semibold text-ink-950 transition-colors hover:bg-white"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              {business.phone}
            </a>
          )}
          {business.website && (
            <a
              href={business.website}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center gap-2 rounded-full bg-white/10 px-5 text-sm font-semibold text-ivory ring-1 ring-white/20 transition-colors hover:bg-white/20"
            >
              <Globe className="h-4 w-4" aria-hidden="true" />
              Visit Website
              <ExternalLink className="h-3.5 w-3.5 opacity-75" aria-hidden="true" />
            </a>
          )}
          {business.googleMapUrl && (
            <a
              href={business.googleMapUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center gap-2 rounded-full bg-white/10 px-5 text-sm font-semibold text-ivory ring-1 ring-white/20 transition-colors hover:bg-white/20"
            >
              <Navigation className="h-4 w-4" aria-hidden="true" />
              Directions
            </a>
          )}
          <Button
            variant="ghost"
            className="h-11 rounded-full bg-white/10 px-4 text-ivory hover:bg-white/20 hover:text-ivory"
            leading={<QrCode className="h-4 w-4" />}
            onClick={onOpenQr}
          >
            QR Code
          </Button>
          <Button
            variant="ghost"
            className="h-11 rounded-full bg-white/10 px-4 text-ivory hover:bg-white/20 hover:text-ivory"
            leading={<Share2 className="h-4 w-4" />}
            onClick={onShare}
          >
            Share
          </Button>
          <Button
            variant="ghost"
            className="h-11 rounded-full bg-white/10 px-4 text-ivory hover:bg-white/20 hover:text-ivory"
            leading={<Bookmark className={`h-4 w-4 ${isBookmarked ? 'fill-current text-brass-300' : ''}`} />}
            onClick={onToggleBookmark}
          >
            {isBookmarked ? 'Saved' : 'Save'}
          </Button>
        </div>
      </PageBand>

      <Container className="py-10">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Primary listing details */}
          <article className="space-y-6 lg:col-span-8">
            <section className="rounded-3xl bg-white p-6 ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800">
              <h2 className="text-lg font-bold text-ink-900 dark:text-white">About {business.name}</h2>
              <p className="mt-3 text-[15px] leading-relaxed text-ink-700 dark:text-ink-200">
                {business.description ||
                  `${business.name} is a ${categoryLabel.toLowerCase()} business operating in ${formatStateLabel(business.state)}, Nigeria.`}
              </p>

              {business.sourceAttribution && (
                <p className="mt-4 rounded-xl bg-ink-50 px-4 py-2.5 text-xs text-ink-600 dark:bg-ink-800/70 dark:text-ink-300">
                  Data attribution: <span className="font-semibold">{business.sourceAttribution}</span>
                </p>
              )}

              {business.tags && business.tags.length > 0 && (
                <ul className="mt-4 flex flex-wrap gap-2" aria-label="Business tags">
                  {business.tags.map((tag) => (
                    <li
                      key={tag}
                      className="rounded-full bg-ink-100 px-3 py-1 text-xs font-medium text-ink-700 dark:bg-ink-800 dark:text-ink-200"
                    >
                      #{tag}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-3xl bg-white p-5 ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800">
                <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-500 dark:text-ink-400">
                  <Clock className="h-4 w-4 text-jade-600 dark:text-jade-400" aria-hidden="true" />
                  Working Hours
                </h3>
                <p className="mt-2.5 text-sm font-semibold text-ink-900 dark:text-white">
                  {business.openingHours || 'Opening hours not yet published'}
                </p>
                {!business.openingHours && (
                  <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">
                    Confirm directly with the business before visiting on public holidays.
                  </p>
                )}
              </div>

              <div className="rounded-3xl bg-white p-5 ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800">
                <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-500 dark:text-ink-400">
                  <Building2 className="h-4 w-4 text-jade-600 dark:text-jade-400" aria-hidden="true" />
                  Location & Jurisdiction
                </h3>
                <p className="mt-2.5 text-sm font-semibold text-ink-900 dark:text-white">
                  {business.lga ? `${business.lga}, ` : ''}
                  {formatStateLabel(business.state)}
                </p>
                {hasDistinctStreetAddress(business.address, business.lga, business.state) && (
                  <p className="mt-1 text-xs text-ink-600 dark:text-ink-300">{business.address}</p>
                )}
              </div>
            </section>

            {socialEntries.length > 0 && (
              <section className="rounded-3xl bg-white p-6 ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800">
                <h2 className="text-sm font-bold uppercase tracking-wider text-ink-500 dark:text-ink-400">
                  Official Online Channels
                </h2>
                <div className="mt-3 flex flex-wrap gap-2.5">
                  {socialEntries.map((s) => (
                    <a
                      key={s.label}
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full bg-ink-100 px-4 py-2 text-xs font-semibold text-ink-900 transition-colors hover:bg-jade-600 hover:text-white dark:bg-ink-800 dark:text-ink-100"
                    >
                      {s.label}
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ))}
                </div>
              </section>
            )}

            {sellerAds.length > 0 && (
              <section className="rounded-3xl bg-white p-6 ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800">
                <h2 className="text-lg font-bold text-ink-900 dark:text-white">
                  Marketplace Listings from {business.name}
                </h2>
                <ul className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {sellerAds.map((ad) => (
                    <li key={ad.id}>
                      <Link
                        to={paths.marketplaceItem(ad.id)}
                        className="flex gap-3 rounded-2xl p-3 ring-1 ring-ink-200 transition-colors hover:bg-ink-50 dark:ring-ink-800 dark:hover:bg-ink-800/50"
                      >
                        <img
                          src={ad.imageUrl}
                          alt={ad.title}
                          loading="lazy"
                          className="h-16 w-16 shrink-0 rounded-xl object-cover"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-ink-900 dark:text-white">{ad.title}</p>
                          <p className="mt-0.5 text-sm font-bold text-jade-700 dark:text-jade-400">
                            ₦{ad.price.toLocaleString('en-NG')}
                          </p>
                          <p className="text-xs text-ink-500 dark:text-ink-400">{ad.condition}</p>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </article>

          {/* Sidebar: quick facts + internal SEO links */}
          <aside className="space-y-6 lg:col-span-4">
            <div className="rounded-3xl bg-white p-6 ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800">
              <h2 className="text-sm font-bold uppercase tracking-wider text-ink-500 dark:text-ink-400">
                Verification & Contact
              </h2>
              <dl className="mt-4 space-y-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-500 dark:text-ink-400">Status</dt>
                  <dd className="flex items-center gap-1 font-semibold text-jade-700 dark:text-jade-400">
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    {business.isVerified ? 'Verified Listing' : 'Public Listing'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-500 dark:text-ink-400">Category</dt>
                  <dd>
                    <Link
                      to={paths.category(business.category)}
                      className="font-semibold text-ink-900 underline decoration-ink-300 underline-offset-4 hover:decoration-jade-600 dark:text-white"
                    >
                      {categoryLabel}
                    </Link>
                  </dd>
                </div>
                {stateInfo && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-500 dark:text-ink-400">State</dt>
                    <dd>
                      <Link
                        to={paths.state(stateInfo.key)}
                        className="font-semibold text-ink-900 underline decoration-ink-300 underline-offset-4 hover:decoration-jade-600 dark:text-white"
                      >
                        {stateInfo.name === 'FCT' ? 'Abuja (FCT)' : stateInfo.name}
                      </Link>
                    </dd>
                  </div>
                )}
                {business.email && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-500 dark:text-ink-400">Email</dt>
                    <dd className="truncate font-semibold text-ink-900 dark:text-white">
                      <a href={`mailto:${business.email}`} className="hover:underline">
                        {business.email}
                      </a>
                    </dd>
                  </div>
                )}
                {business.cacNumber && business.isVerified && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-500 dark:text-ink-400">CAC Number</dt>
                    <dd className="font-mono font-semibold text-ink-900 dark:text-white">{business.cacNumber}</dd>
                  </div>
                )}
              </dl>

              {!isOwner && (
                <button
                  type="button"
                  onClick={onReport}
                  className="mt-5 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-ink-300 py-2 text-xs font-semibold text-ink-500 transition-colors hover:border-rose-400 hover:text-rose-600 dark:border-ink-700 dark:text-ink-400"
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  Report inaccurate listing
                </button>
              )}
            </div>

            {relatedBusinesses.length > 0 && (
              <nav
                aria-label="Related businesses"
                className="rounded-3xl bg-white p-6 ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800"
              >
                <h2 className="text-sm font-bold uppercase tracking-wider text-ink-500 dark:text-ink-400">
                  More {categoryLabel} Businesses
                </h2>
                <ul className="mt-4 space-y-3">
                  {relatedBusinesses.map((rel) => (
                    <li key={rel.id} className="border-b border-ink-100 pb-3 last:border-b-0 last:pb-0 dark:border-ink-800">
                      <Link
                        to={paths.business(rel.id)}
                        className="block font-semibold text-ink-900 hover:text-jade-700 hover:underline dark:text-white dark:hover:text-jade-400"
                      >
                        {rel.name}
                      </Link>
                      <p className="mt-0.5 text-xs text-ink-500 dark:text-ink-400">
                        {rel.lga ? `${rel.lga}, ` : ''}
                        {formatStateLabel(rel.state)}
                      </p>
                    </li>
                  ))}
                </ul>
              </nav>
            )}
          </aside>
        </div>
      </Container>
    </>
  );
}
