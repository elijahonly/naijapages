import { useEffect } from 'react';

/**
 * Per-page search and social metadata.
 *
 * `buildHead` is pure (and unit-tested); `useSeo` applies it to <head> on the client. Googlebot renders JavaScript,
 * so these reach search results. Link-preview crawlers that do not run JavaScript (WhatsApp, Facebook) read the static
 * tags in index.html instead, which describe the site as a whole.
 */

export const SITE_NAME = 'NaijaPages';
export const SITE_URL = ((import.meta.env?.VITE_SITE_URL as string | undefined) || 'https://naijapages.com.ng').replace(/\/+$/, '');
export const DEFAULT_OG_IMAGE = `${SITE_URL}/og-image.jpg`;

export interface SeoInput {
  title: string;
  description: string;
  /** Path of the canonical page (no query string), e.g. `/states/lagos`. */
  path: string;
  /** Keep the page out of the index (search results, filtered views, 404s). Links are still followed. */
  noindex?: boolean;
  image?: string;
  jsonLd?: ReadonlyArray<Record<string, unknown>>;
}

export interface HeadSpec {
  title: string;
  canonical: string;
  meta: Array<{ key: 'name' | 'property'; name: string; content: string }>;
  jsonLd: string[];
}

const clamp = (text: string, max: number) => (text.length <= max ? text : text.slice(0, max - 1).replace(/\s+\S*$/, '') + '…');

export function buildHead(input: SeoInput): HeadSpec {
  const title = clamp(input.title, 70);
  const description = clamp(input.description, 200);
  const canonical = SITE_URL + (input.path === '/' ? '/' : input.path.replace(/\/+$/, ''));
  const image = input.image ?? DEFAULT_OG_IMAGE;

  return {
    title,
    canonical,
    meta: [
      { key: 'name', name: 'description', content: description },
      { key: 'name', name: 'robots', content: input.noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large' },
      { key: 'property', name: 'og:type', content: 'website' },
      { key: 'property', name: 'og:site_name', content: SITE_NAME },
      { key: 'property', name: 'og:locale', content: 'en_NG' },
      { key: 'property', name: 'og:title', content: title },
      { key: 'property', name: 'og:description', content: description },
      { key: 'property', name: 'og:url', content: canonical },
      { key: 'property', name: 'og:image', content: image },
      { key: 'name', name: 'twitter:card', content: 'summary_large_image' },
      { key: 'name', name: 'twitter:title', content: title },
      { key: 'name', name: 'twitter:description', content: description },
      { key: 'name', name: 'twitter:image', content: image },
    ],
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
  const key = JSON.stringify([input.title, input.description, input.path, input.noindex, input.image, input.jsonLd]);
  useEffect(() => {
    applyHead(buildHead(input));
    // `key` captures every field of `input`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
