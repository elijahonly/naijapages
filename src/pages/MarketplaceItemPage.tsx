import {
  AlertTriangle,
  Building2,
  Check,
  ExternalLink,
  Flag,
  MapPin,
  MessageCircle,
  Phone,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Container } from '../components/ui/Container';
import { Link } from '../components/ui/Link';
import { PageBand } from '../components/ui/PageBand';
import { Skeleton } from '../components/ui/Skeleton';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useUi } from '../context/UiContext';
import { MARKETPLACE_SAFETY_TIPS } from '../data/marketplaceData';
import { formatTelUrl } from '../data/nigeriaData';
import { marketplaceItemLink, paths } from '../lib/router';
import { marketplaceItemSeo, useSeo } from '../lib/seo';
import { fetchMarketplaceItemById } from '../services/directory';
import type { MarketplaceItem } from '../types';
import { NotFoundPage } from './NotFoundPage';

export function MarketplaceItemPage({ id }: { id: string }) {
  const { marketplaceItems, ready } = useData();
  const ui = useUi();
  const { currentUser } = useAuth();

  const cached = useMemo(() => marketplaceItems.find((m) => m.id === id) ?? null, [marketplaceItems, id]);
  const [fetched, setFetched] = useState<MarketplaceItem | null>(null);
  const [fetchDone, setFetchDone] = useState(false);

  useEffect(() => {
    setFetched(null);
    setFetchDone(false);
    if (cached) {
      setFetchDone(true);
      return;
    }
    const ctrl = new AbortController();
    void fetchMarketplaceItemById(id, ctrl.signal)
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

  const item = cached ?? fetched;
  const loading = !item && !fetchDone && !ready;

  if (!loading && !item) {
    return <NotFoundPage />;
  }

  if (loading || !item) {
    return (
      <>
        <PageBand>
          <Skeleton className="h-5 w-48 bg-white/15" />
          <Skeleton className="mt-6 h-12 w-3/4 max-w-xl bg-white/15" />
        </PageBand>
        <Container className="py-10">
          <Skeleton className="h-72 w-full rounded-3xl" />
        </Container>
      </>
    );
  }

  return (
    <MarketplaceItemContent
      item={item}
      allItems={marketplaceItems}
      onShare={() => ui.toast(`Link copied for "${item.title}"`)}
      onReport={() => ui.openReport({ type: 'ad', id: item.id, title: item.title })}
      isOwner={Boolean(currentUser && item.ownerId === currentUser.uid)}
    />
  );
}

function MarketplaceItemContent({
  item,
  allItems,
  onShare,
  onReport,
  isOwner,
}: {
  item: MarketplaceItem;
  allItems: MarketplaceItem[];
  onShare: () => void;
  onReport: () => void;
  isOwner: boolean;
}) {
  const seo = useMemo(() => marketplaceItemSeo(item), [item]);
  useSeo(seo);

  const [activeImage, setActiveImage] = useState(0);
  const [copied, setCopied] = useState(false);

  const images = useMemo(
    () =>
      item.additionalImages && item.additionalImages.length > 0
        ? [item.imageUrl, ...item.additionalImages.filter((u) => u !== item.imageUrl)]
        : [item.imageUrl],
    [item.imageUrl, item.additionalImages],
  );

  const formattedPrice = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 0,
  }).format(item.price);

  const prefilledWhatsappMsg = `Hello ${item.businessName}, I am contacting you from NaijaPages Marketplace about your listing: "${item.title}" priced at ${formattedPrice}. Is it still available?`;
  const whatsappUrl = item.whatsapp
    ? `https://wa.me/${item.whatsapp.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(prefilledWhatsappMsg)}`
    : item.phone
      ? `https://wa.me/${item.phone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(prefilledWhatsappMsg)}`
      : null;
  const telUrl = formatTelUrl(item.phone);

  const related = useMemo(
    () =>
      allItems
        .filter((m) => m.id !== item.id && (m.category === item.category || m.state === item.state))
        .slice(0, 4),
    [allItems, item.id, item.category, item.state],
  );

  const handleCopyLink = () => {
    const url = marketplaceItemLink(item.id);
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
    onShare();
  };

  return (
    <>
      <PageBand>
        <Breadcrumbs
          trail={[
            { label: 'Home', to: paths.home },
            { label: 'Marketplace', to: paths.marketplace },
            { label: item.title },
          ]}
          className="text-ivory/65 [&_a:hover]:text-ivory"
        />

        <div className="mt-6 flex flex-wrap items-center gap-2 text-xs font-bold">
          <span className="rounded-full bg-jade-600/30 px-3 py-1 text-jade-200 ring-1 ring-jade-400/30">
            {item.category}
          </span>
          <span className="rounded-full bg-white/10 px-3 py-1 text-ivory">{item.condition}</span>
          {item.isNegotiable && (
            <span className="rounded-full bg-brass-400/20 px-3 py-1 text-brass-200 ring-1 ring-brass-400/30">
              Negotiable
            </span>
          )}
        </div>

        <h1 className="type-display mt-3 max-w-4xl text-[clamp(2rem,4.5vw,3.4rem)] leading-tight text-ivory">
          {item.title}
        </h1>

        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-ivory/80">
          <span className="text-2xl font-black text-brass-300 sm:text-3xl">{formattedPrice}</span>
          <span className="flex items-center gap-1.5 text-sm">
            <MapPin className="h-4 w-4 text-jade-400" aria-hidden="true" />
            {item.locationHub ? `${item.locationHub}, ` : ''}
            {item.lga}, {item.state} State
          </span>
        </div>
      </PageBand>

      <Container className="py-10">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <article className="space-y-6 lg:col-span-7">
            <div className="overflow-hidden rounded-3xl bg-ink-900 ring-1 ring-ink-200/90 dark:ring-ink-800">
              <div className="aspect-4/3 w-full">
                <img
                  src={images[activeImage] || item.imageUrl}
                  alt={item.title}
                  className="h-full w-full object-contain"
                />
              </div>
              {images.length > 1 && (
                <div className="flex gap-2 overflow-x-auto bg-white p-3 dark:bg-ink-900">
                  {images.map((img, idx) => (
                    <button
                      key={img}
                      type="button"
                      onClick={() => setActiveImage(idx)}
                      className={`h-16 w-16 shrink-0 overflow-hidden rounded-xl border-2 transition ${
                        activeImage === idx ? 'border-jade-600' : 'border-transparent opacity-70 hover:opacity-100'
                      }`}
                    >
                      <img src={img} alt={`${item.title} photo ${idx + 1}`} className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {item.attributes && Object.keys(item.attributes).length > 0 && (
              <section className="rounded-3xl bg-white p-6 ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800">
                <h2 className="text-sm font-bold uppercase tracking-wider text-ink-500 dark:text-ink-400">
                  Specifications
                </h2>
                <dl className="mt-4 grid grid-cols-2 gap-4 text-sm">
                  {Object.entries(item.attributes).map(([key, val]) => (
                    <div key={key}>
                      <dt className="text-xs text-ink-500 dark:text-ink-400">{key}</dt>
                      <dd className="mt-0.5 font-semibold text-ink-900 dark:text-white">{val}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            <section className="rounded-3xl bg-white p-6 ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800">
              <h2 className="text-lg font-bold text-ink-900 dark:text-white">Description</h2>
              <p className="mt-3 whitespace-pre-line text-[15px] leading-relaxed text-ink-700 dark:text-ink-200">
                {item.description}
              </p>
            </section>

            <div className="flex items-start gap-3 rounded-3xl bg-amber-50 p-5 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:ring-amber-900/60">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <div className="text-xs leading-relaxed text-amber-900 dark:text-amber-200">
                <p className="font-bold">Buyer Safety Notice</p>
                <p className="mt-1">
                  Never pay in advance before physical inspection. Meet sellers at public, well-lit locations.
                </p>
              </div>
            </div>
          </article>

          <aside className="space-y-6 lg:col-span-5">
            <div className="space-y-3 rounded-3xl bg-white p-6 ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800">
              <p className="text-3xl font-black text-jade-700 dark:text-jade-400">{formattedPrice}</p>
              <p className="text-xs text-ink-500 dark:text-ink-400">Posted {item.postedDate}</p>

              <div className="space-y-2.5 pt-2">
                {whatsappUrl && (
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex w-full items-center justify-center gap-2 rounded-full bg-jade-600 px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-jade-700"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden="true" />
                    Chat with Seller on WhatsApp
                  </a>
                )}
                {telUrl && (
                  <a
                    href={telUrl}
                    className="flex w-full items-center justify-center gap-2 rounded-full bg-ink-900 px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-ink-800 dark:bg-ivory dark:text-ink-950"
                  >
                    <Phone className="h-4 w-4" aria-hidden="true" />
                    Call Seller: {item.phone}
                  </a>
                )}
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="flex w-full items-center justify-center gap-2 rounded-full border border-ink-200 px-5 py-2.5 text-sm font-semibold text-ink-800 transition-colors hover:bg-ink-50 dark:border-ink-700 dark:text-ink-200 dark:hover:bg-ink-800"
                >
                  {copied ? <Check className="h-4 w-4 text-jade-600" /> : <Share2 className="h-4 w-4" />}
                  {copied ? 'Link Copied' : 'Share Listing Link'}
                </button>
              </div>
            </div>

            <div className="space-y-3 rounded-3xl bg-white p-6 ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800">
              <div className="flex items-center gap-3">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-jade-600 text-white">
                  <Building2 className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="flex items-center gap-1 font-bold text-ink-900 dark:text-white">
                    <span className="truncate">{item.businessName}</span>
                    {item.isVerifiedSeller && <ShieldCheck className="h-4 w-4 shrink-0 text-jade-600" aria-hidden="true" />}
                  </p>
                  <p className="text-xs text-ink-500 dark:text-ink-400">
                    {item.isVerifiedSeller ? 'Verified Business Seller' : 'Community Seller'}
                  </p>
                </div>
              </div>

              {item.businessId && (
                <Link
                  to={paths.business(item.businessId)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-full bg-jade-50 px-4 py-2.5 text-xs font-bold text-jade-800 transition-colors hover:bg-jade-100 dark:bg-jade-950 dark:text-jade-200"
                >
                  View Seller&apos;s Business Page
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              )}

              {!isOwner && (
                <button
                  type="button"
                  onClick={onReport}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-ink-300 py-2 text-xs font-semibold text-ink-500 transition-colors hover:border-rose-400 hover:text-rose-600 dark:border-ink-700 dark:text-ink-400"
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  Report this listing
                </button>
              )}
            </div>

            <div className="rounded-3xl bg-white p-6 ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800">
              <h2 className="flex items-center gap-1.5 text-sm font-bold text-ink-900 dark:text-white">
                <ShieldCheck className="h-4 w-4 text-jade-600" aria-hidden="true" />
                Safe Trading Guidelines
              </h2>
              <ul className="mt-3 space-y-2 text-xs text-ink-600 dark:text-ink-300">
                {MARKETPLACE_SAFETY_TIPS.map((tip) => (
                  <li key={tip.title}>
                    <strong className="text-ink-900 dark:text-white">{tip.title}:</strong> {tip.desc}
                  </li>
                ))}
              </ul>
            </div>

            {related.length > 0 && (
              <nav
                aria-label="More marketplace listings"
                className="rounded-3xl bg-white p-6 ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800"
              >
                <h2 className="text-sm font-bold uppercase tracking-wider text-ink-500 dark:text-ink-400">
                  Similar Listings
                </h2>
                <ul className="mt-4 space-y-3">
                  {related.map((m) => (
                    <li key={m.id} className="border-b border-ink-100 pb-3 last:border-b-0 last:pb-0 dark:border-ink-800">
                      <Link
                        to={paths.marketplaceItem(m.id)}
                        className="block text-sm font-semibold text-ink-900 hover:text-jade-700 hover:underline dark:text-white dark:hover:text-jade-400"
                      >
                        {m.title}
                      </Link>
                      <p className="mt-0.5 text-xs font-semibold text-jade-700 dark:text-jade-400">
                        ₦{m.price.toLocaleString('en-NG')} · {m.lga}, {m.state}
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
