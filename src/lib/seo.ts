import { useEffect } from 'react';
import type { Business, MarketplaceItem } from '../types';

/**
 * Per-page search and social metadata.
 *
 * `buildHead`, `businessSeo`, and `marketplaceItemSeo` are pure (and unit-tested); `useSeo` applies them to <head>
 * on the client. For non-JS crawlers (WhatsApp, Facebook, X/Twitter, LinkedIn, Telegram) and initial Googlebot HTML,
 * the Cloudflare Worker edge route injects the exact same per-post metadata and JSON-LD directly into index.html.
 */

export const SITE_NAME = 'NaijaPages';
export const SITE_URL = ((import.meta.env?.VITE_SITE_URL as string | undefined) || 'https://naijapages.com.ng').replace(/\/+$/, '');
export const DEFAULT_OG_IMAGE = `${SITE_URL}/og-image.jpg`;

export interface SeoInput {
  title: string;
  description: string;
  /** Path of the canonical page (no query string), e.g. `/states/lagos` or `/business/ngb_first-bank-of-nigeria-ltd`. */
  path: string;
  /** Keep the page out of the index (search results, filtered views, 404s). Links are still followed. */
  noindex?: boolean;
  /** OpenGraph type (defaults to `website`). */
  ogType?: 'website' | 'article' | 'product';
  image?: string;
  imageAlt?: string;
  jsonLd?: ReadonlyArray<Record<string, unknown>>;
}

export interface HeadSpec {
  title: string;
  canonical: string;
  meta: Array<{ key: 'name' | 'property'; name: string; content: string }>;
  jsonLd: string[];
}

const clamp = (text: string, max: number) => {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : clean.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
};

export function resolveAbsoluteImageUrl(image: string | undefined, siteUrl = SITE_URL): string {
  const raw = image?.trim();
  if (!raw) return `${siteUrl.replace(/\/+$/, '')}/og-image.jpg`;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('/')) return `${siteUrl.replace(/\/+$/, '')}${raw}`;
  return `${siteUrl.replace(/\/+$/, '')}/og-image.jpg`;
}

export function buildHead(input: SeoInput): HeadSpec {
  const title = clamp(input.title, 70);
  const description = clamp(input.description, 165);
  const canonical = SITE_URL + (input.path === '/' ? '/' : input.path.replace(/\/+$/, ''));
  const image = resolveAbsoluteImageUrl(input.image);
  const ogType = input.ogType ?? 'website';

  const meta: HeadSpec['meta'] = [
    { key: 'name', name: 'description', content: description },
    { key: 'name', name: 'robots', content: input.noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large' },
    { key: 'property', name: 'og:type', content: ogType },
    { key: 'property', name: 'og:site_name', content: SITE_NAME },
    { key: 'property', name: 'og:locale', content: 'en_NG' },
    { key: 'property', name: 'og:title', content: title },
    { key: 'property', name: 'og:description', content: description },
    { key: 'property', name: 'og:url', content: canonical },
    { key: 'property', name: 'og:image', content: image },
    ...(input.imageAlt ? [{ key: 'property' as const, name: 'og:image:alt', content: clamp(input.imageAlt, 140) }] : []),
    { key: 'name', name: 'twitter:card', content: 'summary_large_image' },
    { key: 'name', name: 'twitter:title', content: title },
    { key: 'name', name: 'twitter:description', content: description },
    { key: 'name', name: 'twitter:image', content: image },
  ];

  return {
    title,
    canonical,
    meta,
    // `<` is escaped so a name containing "</script>" can never break out of the JSON-LD block.
    jsonLd: (input.jsonLd ?? []).map((block) => JSON.stringify(block).replace(/</g, '\\u003c')),
  };
}

// ---- Structured data ------------------------------------------------------------------------------------------------

export function websiteJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    url: `${SITE_URL}/`,
    inLanguage: 'en-NG',
    description: 'Discover businesses, services and places across all 36 states and the FCT of Nigeria.',
    potentialAction: {
      '@type': 'SearchAction',
      target: { '@type': 'EntryPoint', urlTemplate: `${SITE_URL}/explore?q={search_term_string}` },
      'query-input': 'required name=search_term_string',
    },
  };
}

export function organizationJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: SITE_NAME,
    url: `${SITE_URL}/`,
    logo: `${SITE_URL}/favicon.svg`,
    areaServed: { '@type': 'Country', name: 'Nigeria' },
  };
}

export function breadcrumbJsonLd(trail: ReadonlyArray<{ name: string; path: string }>): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: SITE_URL + (item.path === '/' ? '/' : item.path),
    })),
  };
}

/** A listing page for a place or category. Deliberately not LocalBusiness: those belong on a business's own page. */
export function collectionJsonLd(input: { name: string; description: string; path: string; about?: { type: string; name: string } }): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: input.name,
    description: input.description,
    url: SITE_URL + input.path,
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${SITE_URL}/` },
    ...(input.about ? { about: { '@type': input.about.type, name: input.about.name, containedInPlace: { '@type': 'Country', name: 'Nigeria' } } } : {}),
  };
}

const CATEGORY_SCHEMA_TYPE: Record<string, string> = {
  finance: 'FinancialService',
  health: 'MedicalBusiness',
  food: 'Restaurant',
  hotels: 'Hotel',
  auto: 'AutoRepair',
  education: 'EducationalOrganization',
  retail: 'Store',
  beauty: 'BeautySalon',
  artisans: 'HomeAndConstructionBusiness',
  tech: 'ProfessionalService',
  services: 'ProfessionalService',
};

export function schemaTypeForCategory(category: string): string {
  return CATEGORY_SCHEMA_TYPE[category.trim().toLowerCase()] ?? 'LocalBusiness';
}

function formatLocationPhrase(business: Pick<Business, 'state' | 'lga'>): string {
  const st = business.state.trim();
  const lga = business.lga?.trim();
  if (!st || st.toLowerCase() === 'nigeria') return 'Nigeria';
  const stateDisplay = st.toUpperCase() === 'FCT' ? 'Abuja (FCT)' : st;
  if (lga && lga.toLowerCase() !== st.toLowerCase()) return `${lga}, ${stateDisplay}`;
  return `${stateDisplay}, Nigeria`;
}

function stateKeyForSlug(state: string): string | null {
  const s = state.trim().toLowerCase();
  if (!s || s === 'nigeria') return null;
  if (s === 'fct' || s === 'abuja') return 'fct';
  return s.replace(/\s+state$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || null;
}

export function businessJsonLd(business: Business, siteUrl = SITE_URL): Record<string, unknown> {
  const base = siteUrl.replace(/\/+$/, '');
  const canonicalUrl = `${base}/business/${encodeURIComponent(business.id)}`;
  const sameAs = [
    business.website,
    business.socials?.linkedin,
    business.socials?.instagram,
    business.socials?.facebook,
    business.socials?.twitter,
    business.socials?.tiktok,
  ].filter((u): u is string => Boolean(u && /^https?:\/\//i.test(u)));

  const address: Record<string, unknown> = {
    '@type': 'PostalAddress',
    addressCountry: 'NG',
  };
  if (business.address?.trim()) address.streetAddress = business.address.trim();
  if (business.lga?.trim()) address.addressLocality = business.lga.trim();
  if (business.state?.trim() && business.state.trim().toLowerCase() !== 'nigeria') {
    address.addressRegion = business.state.trim().toUpperCase() === 'FCT' ? 'FCT' : business.state.trim();
  }

  const image = business.coverImageUrl || business.logoUrl;
  const block: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': schemaTypeForCategory(business.category),
    '@id': canonicalUrl,
    name: business.name,
    url: canonicalUrl,
    address,
    areaServed: { '@type': 'Country', name: 'Nigeria' },
  };

  if (business.description?.trim()) block.description = clamp(business.description, 300);
  if (image) block.image = resolveAbsoluteImageUrl(image, base);
  if (business.phone?.trim()) block.telephone = business.phone.trim();
  if (business.email?.trim()) block.email = business.email.trim();
  if (business.openingHours?.trim()) block.openingHours = business.openingHours.trim();
  if (business.googleMapUrl?.trim()) block.hasMap = business.googleMapUrl.trim();
  if (business.yearEstablished) block.foundingDate = String(business.yearEstablished);
  if (sameAs.length > 0) block.sameAs = Array.from(new Set(sameAs));
  if (business.reviewsCount > 0 && business.rating > 0) {
    block.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: Number(business.rating.toFixed(1)),
      reviewCount: business.reviewsCount,
      bestRating: 5,
      worstRating: 1,
    };
  }
  return block;
}

export function businessSeo(business: Business): SeoInput {
  const path = `/business/${encodeURIComponent(business.id)}`;
  const location = formatLocationPhrase(business);
  const titleCandidate = `${business.name} — ${location} | ${SITE_NAME}`;
  const title = titleCandidate.length <= 65 ? titleCandidate : `${business.name} | ${SITE_NAME}`;

  const rawDesc = business.description?.trim();
  const baseDesc = rawDesc && rawDesc.length >= 45
    ? rawDesc
    : `${business.name} is a ${business.isVerified ? 'verified ' : ''}${business.category.toLowerCase()} business in ${location}. View contact details, website, and directions on ${SITE_NAME}.`;

  const stateKey = stateKeyForSlug(business.state);
  const trail: Array<{ name: string; path: string }> = [{ name: 'Home', path: '/' }];
  if (stateKey) {
    trail.push({ name: 'Locations', path: '/states' });
    trail.push({ name: business.state.toUpperCase() === 'FCT' ? 'Abuja (FCT)' : business.state, path: `/states/${stateKey}` });
  } else {
    trail.push({ name: 'Explore', path: '/explore' });
  }
  trail.push({ name: business.name, path });

  return {
    title,
    description: clamp(baseDesc, 160),
    path,
    ogType: 'website',
    image: business.coverImageUrl || business.logoUrl || undefined,
    imageAlt: `${business.name} — ${business.category} in ${location}`,
    jsonLd: [businessJsonLd(business), breadcrumbJsonLd(trail)],
  };
}

function schemaConditionForItem(condition: MarketplaceItem['condition']): string {
  switch (condition) {
    case 'Brand New':
      return 'https://schema.org/NewCondition';
    case 'Refurbished':
      return 'https://schema.org/RefurbishedCondition';
    default:
      return 'https://schema.org/UsedCondition';
  }
}

export function marketplaceItemJsonLd(item: MarketplaceItem, siteUrl = SITE_URL): Record<string, unknown> {
  const base = siteUrl.replace(/\/+$/, '');
  const canonicalUrl = `${base}/marketplace/${encodeURIComponent(item.id)}`;
  const images = [item.imageUrl, ...(item.additionalImages ?? [])]
    .filter((u): u is string => Boolean(u))
    .map((u) => resolveAbsoluteImageUrl(u, base));

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': canonicalUrl,
    name: item.title,
    description: clamp(item.description || `${item.title} (${item.condition}) for sale in ${item.lga}, ${item.state}, Nigeria.`, 300),
    category: item.category,
    image: images.length > 1 ? Array.from(new Set(images)) : images[0] ?? `${base}/og-image.jpg`,
    itemCondition: schemaConditionForItem(item.condition),
    offers: {
      '@type': 'Offer',
      url: canonicalUrl,
      priceCurrency: 'NGN',
      price: item.price,
      itemCondition: schemaConditionForItem(item.condition),
      availability: 'https://schema.org/InStock',
      seller: {
        '@type': 'Organization',
        name: item.businessName,
        ...(item.businessId ? { url: `${base}/business/${encodeURIComponent(item.businessId)}` } : {}),
      },
    },
  };
}

export function marketplaceItemSeo(item: MarketplaceItem): SeoInput {
  const path = `/marketplace/${encodeURIComponent(item.id)}`;
  const priceLabel = `₦${item.price.toLocaleString('en-NG')}`;
  const loc = item.locationHub ? `${item.locationHub}, ${item.state}` : `${item.lga}, ${item.state}`;
  const titleCandidate = `${item.title} (${priceLabel}) | ${SITE_NAME}`;
  const title = titleCandidate.length <= 65 ? titleCandidate : `${item.title} | ${SITE_NAME}`;
  const desc = item.description?.trim()
    ? `${priceLabel} — ${item.condition} in ${loc}. ${item.description.trim()}`
    : `Buy ${item.title} (${item.condition}) for ${priceLabel} in ${loc}, Nigeria from ${item.businessName} on ${SITE_NAME} Marketplace.`;

  return {
    title,
    description: clamp(desc, 160),
    path,
    ogType: 'product',
    image: item.imageUrl || undefined,
    imageAlt: `${item.title} — ${priceLabel} in ${loc}`,
    jsonLd: [
      marketplaceItemJsonLd(item),
      breadcrumbJsonLd([
        { name: 'Home', path: '/' },
        { name: 'Marketplace', path: '/marketplace' },
        { name: item.title, path },
      ]),
    ],
  };
}

// ---- Applying to the document ---------------------------------------------------------------------------------------

function upsert<T extends HTMLElement>(selector: string, create: () => T): T {
  let el = document.head.querySelector<T>(selector);
  if (!el) {
    el = create();
    document.head.appendChild(el);
  }
  return el;
}

export function applyHead(head: HeadSpec): void {
  document.title = head.title;

  const canonical = upsert<HTMLLinkElement>('link[rel="canonical"]', () => {
    const l = document.createElement('link');
    l.rel = 'canonical';
    return l;
  });
  canonical.href = head.canonical;

  for (const m of head.meta) {
    const el = upsert<HTMLMetaElement>(`meta[${m.key}="${m.name}"]`, () => {
      const e = document.createElement('meta');
      e.setAttribute(m.key, m.name);
      return e;
    });
    el.content = m.content;
  }

  document.head.querySelectorAll('script[data-seo="jsonld"]').forEach((n) => n.remove());
  for (const json of head.jsonLd) {
    const s = document.createElement('script');
    s.type = 'application/ld+json';
    s.dataset.seo = 'jsonld';
    s.textContent = json;
    document.head.appendChild(s);
  }
}

/** Declares the head for the current page. Pass a stable `jsonLd` (memoised) or none, or it reapplies every render. */
export function useSeo(input: SeoInput): void {
  const key = JSON.stringify([input.title, input.description, input.path, input.noindex, input.ogType, input.image, input.imageAlt, input.jsonLd]);
  useEffect(() => {
    applyHead(buildHead(input));
    // `key` captures every field of `input`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
