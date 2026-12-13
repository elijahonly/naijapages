/**
 * Pure Edge SEO HTML injection, Schema.org JSON-LD builders, and XML Sitemap generators.
 *
 * Guarantees every existing business listing, marketplace ad, state page, category page,
 * and every future post ever created in D1 automatically serves crawlable HTML metadata,
 * OpenGraph/Twitter social cards, structured JSON-LD, and live sitemap entries.
 */

export const SITE_NAME = 'NaijaPages';
export const SITEMAP_PAGE_SIZE = 5000;

export interface SeoBusinessRecord {
  id: string;
  name: string;
  category: string;
  state: string;
  lga: string;
  address: string;
  phone: string;
  email?: string;
  website?: string;
  googleMapUrl?: string;
  yearEstablished?: number;
  socials?: {
    instagram?: string;
    twitter?: string;
    facebook?: string;
    linkedin?: string;
    tiktok?: string;
  };
  openingHours?: string;
  description?: string;
  rating: number;
  reviewsCount: number;
  logoUrl?: string;
  coverImageUrl?: string;
  isVerified: boolean;
}

export interface SeoMarketplaceRecord {
  id: string;
  businessId?: string;
  businessName: string;
  title: string;
  category: string;
  price: number;
  condition: string;
  description: string;
  imageUrl: string;
  additionalImages?: string[];
  state: string;
  lga: string;
  locationHub?: string;
}

export interface EdgeSeoMeta {
  title: string;
  description: string;
  canonical: string;
  robots: string;
  ogType: 'website' | 'product';
  image: string;
  imageAlt: string;
  jsonLd: Record<string, unknown>[];
  noscriptHtml?: string;
}

export interface StateMetaEntry {
  key: string;
  name: string;
  capital: string;
  zoneName: string;
}

export interface CategoryMetaEntry {
  key: string;
  label: string;
}

export const SEO_STATES: readonly StateMetaEntry[] = [
  { key: 'abia', name: 'Abia', capital: 'Umuahia', zoneName: 'South East' },
  { key: 'adamawa', name: 'Adamawa', capital: 'Yola', zoneName: 'North East' },
  { key: 'akwa-ibom', name: 'Akwa Ibom', capital: 'Uyo', zoneName: 'South South' },
  { key: 'anambra', name: 'Anambra', capital: 'Awka', zoneName: 'South East' },
  { key: 'bauchi', name: 'Bauchi', capital: 'Bauchi', zoneName: 'North East' },
  { key: 'bayelsa', name: 'Bayelsa', capital: 'Yenagoa', zoneName: 'South South' },
  { key: 'benue', name: 'Benue', capital: 'Makurdi', zoneName: 'North Central' },
  { key: 'borno', name: 'Borno', capital: 'Maiduguri', zoneName: 'North East' },
  { key: 'cross-river', name: 'Cross River', capital: 'Calabar', zoneName: 'South South' },
  { key: 'delta', name: 'Delta', capital: 'Asaba', zoneName: 'South South' },
  { key: 'ebonyi', name: 'Ebonyi', capital: 'Abakaliki', zoneName: 'South East' },
  { key: 'edo', name: 'Edo', capital: 'Benin City', zoneName: 'South South' },
  { key: 'ekiti', name: 'Ekiti', capital: 'Ado-Ekiti', zoneName: 'South West' },
  { key: 'enugu', name: 'Enugu', capital: 'Enugu', zoneName: 'South East' },
  { key: 'fct', name: 'FCT', capital: 'Abuja', zoneName: 'North Central' },
  { key: 'gombe', name: 'Gombe', capital: 'Gombe', zoneName: 'North East' },
  { key: 'imo', name: 'Imo', capital: 'Owerri', zoneName: 'South East' },
  { key: 'jigawa', name: 'Jigawa', capital: 'Dutse', zoneName: 'North West' },
  { key: 'kaduna', name: 'Kaduna', capital: 'Kaduna', zoneName: 'North West' },
  { key: 'kano', name: 'Kano', capital: 'Kano', zoneName: 'North West' },
  { key: 'katsina', name: 'Katsina', capital: 'Katsina', zoneName: 'North West' },
  { key: 'kebbi', name: 'Kebbi', capital: 'Birnin Kebbi', zoneName: 'North West' },
  { key: 'kogi', name: 'Kogi', capital: 'Lokoja', zoneName: 'North Central' },
  { key: 'kwara', name: 'Kwara', capital: 'Ilorin', zoneName: 'North Central' },
  { key: 'lagos', name: 'Lagos', capital: 'Ikeja', zoneName: 'South West' },
  { key: 'nasarawa', name: 'Nasarawa', capital: 'Lafia', zoneName: 'North Central' },
  { key: 'niger', name: 'Niger', capital: 'Minna', zoneName: 'North Central' },
  { key: 'ogun', name: 'Ogun', capital: 'Abeokuta', zoneName: 'South West' },
  { key: 'ondo', name: 'Ondo', capital: 'Akure', zoneName: 'South West' },
  { key: 'osun', name: 'Osun', capital: 'Osogbo', zoneName: 'South West' },
  { key: 'oyo', name: 'Oyo', capital: 'Ibadan', zoneName: 'South West' },
  { key: 'plateau', name: 'Plateau', capital: 'Jos', zoneName: 'North Central' },
  { key: 'rivers', name: 'Rivers', capital: 'Port Harcourt', zoneName: 'South South' },
  { key: 'sokoto', name: 'Sokoto', capital: 'Sokoto', zoneName: 'North West' },
  { key: 'taraba', name: 'Taraba', capital: 'Jalingo', zoneName: 'North East' },
  { key: 'yobe', name: 'Yobe', capital: 'Damaturu', zoneName: 'North East' },
  { key: 'zamfara', name: 'Zamfara', capital: 'Gusau', zoneName: 'North West' },
];

export const SEO_CATEGORIES: readonly CategoryMetaEntry[] = [
  { key: 'tech', label: 'Tech' },
  { key: 'food', label: 'Food' },
  { key: 'hotels', label: 'Hotels' },
  { key: 'health', label: 'Health' },
  { key: 'finance', label: 'Finance' },
  { key: 'retail', label: 'Retail' },
  { key: 'auto', label: 'Auto' },
  { key: 'education', label: 'Education' },
  { key: 'beauty', label: 'Beauty' },
  { key: 'services', label: 'Professional Services' },
  { key: 'artisans', label: 'Artisans' },
];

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

export function normalizeSiteUrl(raw?: string): string {
  const val = (raw || 'https://naijapages.com.ng').trim();
  return val.replace(/\/+$/, '');
}

export function clampText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : clean.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function formatIsoDate(epochMs?: number | null): string | undefined {
  if (!epochMs || !Number.isFinite(epochMs) || epochMs <= 0) return undefined;
  try {
    return new Date(epochMs).toISOString().slice(0, 10);
  } catch {
    return undefined;
  }
}

export function resolveAbsoluteImageUrl(image: string | undefined, siteUrl: string): string {
  const base = normalizeSiteUrl(siteUrl);
  const raw = image?.trim();
  if (!raw) return `${base}/og-image.jpg`;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('/')) return `${base}${raw}`;
  return `${base}/og-image.jpg`;
}

function formatLocationPhrase(state: string, lga: string): string {
  const st = state.trim();
  const cleanLga = lga.trim();
  if (!st || st.toLowerCase() === 'nigeria') return 'Nigeria';
  const stateDisplay = st.toUpperCase() === 'FCT' ? 'Abuja (FCT)' : st;
  if (cleanLga && cleanLga.toLowerCase() !== st.toLowerCase()) return `${cleanLga}, ${stateDisplay}`;
  return `${stateDisplay}, Nigeria`;
}

function stateKeyForSlug(state: string): string | null {
  const s = state.trim().toLowerCase();
  if (!s || s === 'nigeria') return null;
  if (s === 'fct' || s === 'abuja') return 'fct';
  return s.replace(/\s+state$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || null;
}

export function buildDynamicRobotsTxt(siteUrl: string): string {
  const base = normalizeSiteUrl(siteUrl);
  return `User-agent: *\nAllow: /\nDisallow: /admin.html\nDisallow: /api/\n\nSitemap: ${base}/sitemap.xml\n`;
}

export function buildSitemapIndexXml(
  siteUrl: string,
  businessPages: number,
  marketplacePages: number,
  lastmodDate?: string,
): string {
  const base = normalizeSiteUrl(siteUrl);
  const lastmodTag = lastmodDate ? `<lastmod>${escapeXml(lastmodDate)}</lastmod>` : '';
  const locs: string[] = [`${base}/sitemaps/static.xml`];
  for (let p = 1; p <= businessPages; p += 1) {
    locs.push(`${base}/sitemaps/businesses-${p}.xml`);
  }
  for (let p = 1; p <= marketplacePages; p += 1) {
    locs.push(`${base}/sitemaps/marketplace-${p}.xml`);
  }
  const items = locs.map((loc) => `  <sitemap><loc>${escapeXml(loc)}</loc>${lastmodTag}</sitemap>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items}\n</sitemapindex>\n`;
}

export function buildUrlSetXml(
  siteUrl: string,
  entries: ReadonlyArray<{ path: string; lastmod?: string; changefreq?: string; priority?: string }>,
): string {
  const base = normalizeSiteUrl(siteUrl);
  const urls = entries.map((e) => {
    const loc = `${base}${e.path === '/' ? '/' : e.path}`;
    const lastmod = e.lastmod ? `<lastmod>${escapeXml(e.lastmod)}</lastmod>` : '';
    const changefreq = e.changefreq ? `<changefreq>${escapeXml(e.changefreq)}</changefreq>` : '';
    const priority = e.priority ? `<priority>${escapeXml(e.priority)}</priority>` : '';
    return `  <url><loc>${escapeXml(loc)}</loc>${lastmod}${changefreq}${priority}</url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

export function buildStaticSitemapEntries(): Array<{ path: string; changefreq: string; priority: string }> {
  return [
    { path: '/', changefreq: 'daily', priority: '1.0' },
    { path: '/explore', changefreq: 'daily', priority: '0.9' },
    { path: '/states', changefreq: 'weekly', priority: '0.8' },
    { path: '/marketplace', changefreq: 'daily', priority: '0.9' },
    { path: '/about', changefreq: 'monthly', priority: '0.5' },
    { path: '/contact', changefreq: 'monthly', priority: '0.5' },
    ...SEO_STATES.map((s) => ({ path: `/states/${s.key}`, changefreq: 'weekly', priority: '0.8' })),
    ...SEO_CATEGORIES.map((c) => ({ path: `/categories/${c.key}`, changefreq: 'weekly', priority: '0.8' })),
  ];
}

export function buildBusinessHeadMeta(business: SeoBusinessRecord, siteUrl: string): EdgeSeoMeta {
  const base = normalizeSiteUrl(siteUrl);
  const path = `/business/${encodeURIComponent(business.id)}`;
  const canonical = `${base}${path}`;
  const location = formatLocationPhrase(business.state, business.lga);
  const titleCandidate = `${business.name} — ${location} | ${SITE_NAME}`;
  const title = clampText(titleCandidate.length <= 65 ? titleCandidate : `${business.name} | ${SITE_NAME}`, 70);

  const rawDesc = business.description?.trim();
  const description = clampText(
    rawDesc && rawDesc.length >= 45
      ? rawDesc
      : `${business.name} is a ${business.isVerified ? 'verified ' : ''}${business.category.toLowerCase()} business in ${location}. View contact details, website, and directions on ${SITE_NAME}.`,
    160,
  );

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

  const image = resolveAbsoluteImageUrl(business.coverImageUrl || business.logoUrl, base);
  const entityLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': CATEGORY_SCHEMA_TYPE[business.category.trim().toLowerCase()] ?? 'LocalBusiness',
    '@id': canonical,
    name: business.name,
    url: canonical,
    description: clampText(business.description || description, 300),
    image,
    address,
    areaServed: { '@type': 'Country', name: 'Nigeria' },
  };
  if (business.phone?.trim()) entityLd.telephone = business.phone.trim();
  if (business.email?.trim()) entityLd.email = business.email.trim();
  if (business.openingHours?.trim()) entityLd.openingHours = business.openingHours.trim();
  if (business.googleMapUrl?.trim()) entityLd.hasMap = business.googleMapUrl.trim();
  if (business.yearEstablished) entityLd.foundingDate = String(business.yearEstablished);
  if (sameAs.length > 0) entityLd.sameAs = Array.from(new Set(sameAs));
  if (business.reviewsCount > 0 && business.rating > 0) {
    entityLd.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: Number(business.rating.toFixed(1)),
      reviewCount: business.reviewsCount,
      bestRating: 5,
      worstRating: 1,
    };
  }

  const stateKey = stateKeyForSlug(business.state);
  const trail: Array<{ name: string; path: string }> = [{ name: 'Home', path: '/' }];
  if (stateKey) {
    trail.push({ name: 'Locations', path: '/states' });
    trail.push({ name: business.state.toUpperCase() === 'FCT' ? 'Abuja (FCT)' : business.state, path: `/states/${stateKey}` });
  } else {
    trail.push({ name: 'Explore', path: '/explore' });
  }
  trail.push({ name: business.name, path });

  const breadcrumbLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((t, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: t.name,
      item: `${base}${t.path === '/' ? '/' : t.path}`,
    })),
  };

  const noscriptParts = [
    `<article>`,
    `<h1>${escapeHtml(business.name)}</h1>`,
    `<p>${escapeHtml(description)}</p>`,
    `<p><strong>Category:</strong> ${escapeHtml(business.category)} | <strong>Location:</strong> ${escapeHtml(location)}</p>`,
    business.address ? `<p><strong>Address:</strong> ${escapeHtml(business.address)}</p>` : '',
    business.phone ? `<p><strong>Phone:</strong> ${escapeHtml(business.phone)}</p>` : '',
    business.website ? `<p><strong>Website:</strong> <a href="${escapeHtml(business.website)}">${escapeHtml(business.website)}</a></p>` : '',
    `<p><a href="/explore">Explore more Nigerian businesses on NaijaPages</a></p>`,
    `</article>`,
  ].filter(Boolean);

  return {
    title,
    description,
    canonical,
    robots: 'index, follow, max-image-preview:large',
    ogType: 'website',
    image,
    imageAlt: clampText(`${business.name} — ${business.category} in ${location}`, 140),
    jsonLd: [entityLd, breadcrumbLd],
    noscriptHtml: noscriptParts.join('\n'),
  };
}

function schemaConditionForItem(condition: string): string {
  switch (condition) {
    case 'Brand New':
      return 'https://schema.org/NewCondition';
    case 'Refurbished':
      return 'https://schema.org/RefurbishedCondition';
    default:
      return 'https://schema.org/UsedCondition';
  }
}

export function buildMarketplaceHeadMeta(item: SeoMarketplaceRecord, siteUrl: string): EdgeSeoMeta {
  const base = normalizeSiteUrl(siteUrl);
  const path = `/marketplace/${encodeURIComponent(item.id)}`;
  const canonical = `${base}${path}`;
  const priceLabel = `₦${item.price.toLocaleString('en-NG')}`;
  const loc = item.locationHub ? `${item.locationHub}, ${item.state}` : `${item.lga}, ${item.state}`;
  const titleCandidate = `${item.title} (${priceLabel}) | ${SITE_NAME}`;
  const title = clampText(titleCandidate.length <= 65 ? titleCandidate : `${item.title} | ${SITE_NAME}`, 70);
  const description = clampText(
    item.description?.trim()
      ? `${priceLabel} — ${item.condition} in ${loc}. ${item.description.trim()}`
      : `Buy ${item.title} (${item.condition}) for ${priceLabel} in ${loc}, Nigeria from ${item.businessName} on ${SITE_NAME} Marketplace.`,
    160,
  );
  const image = resolveAbsoluteImageUrl(item.imageUrl, base);
  const images = [item.imageUrl, ...(item.additionalImages ?? [])]
    .filter((u): u is string => Boolean(u))
    .map((u) => resolveAbsoluteImageUrl(u, base));

  const productLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': canonical,
    name: item.title,
    description: clampText(item.description || description, 300),
    category: item.category,
    image: images.length > 1 ? Array.from(new Set(images)) : image,
    itemCondition: schemaConditionForItem(item.condition),
    offers: {
      '@type': 'Offer',
      url: canonical,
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

  const breadcrumbLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${base}/` },
      { '@type': 'ListItem', position: 2, name: 'Marketplace', item: `${base}/marketplace` },
      { '@type': 'ListItem', position: 3, name: item.title, item: canonical },
    ],
  };

  const noscriptHtml = [
    `<article>`,
    `<h1>${escapeHtml(item.title)}</h1>`,
    `<p><strong>Price:</strong> ${escapeHtml(priceLabel)} (${escapeHtml(item.condition)})</p>`,
    `<p><strong>Location:</strong> ${escapeHtml(loc)}, Nigeria | <strong>Seller:</strong> ${escapeHtml(item.businessName)}</p>`,
    `<p>${escapeHtml(description)}</p>`,
    `<p><a href="/marketplace">Browse NaijaPages Marketplace</a></p>`,
    `</article>`,
  ].join('\n');

  return {
    title,
    description,
    canonical,
    robots: 'index, follow, max-image-preview:large',
    ogType: 'product',
    image,
    imageAlt: clampText(`${item.title} — ${priceLabel} in ${loc}`, 140),
    jsonLd: [productLd, breadcrumbLd],
    noscriptHtml,
  };
}

export function buildStateHeadMeta(state: StateMetaEntry, siteUrl: string): EdgeSeoMeta {
  const base = normalizeSiteUrl(siteUrl);
  const path = `/states/${state.key}`;
  const canonical = `${base}${path}`;
  const label = state.name === 'FCT' ? 'Abuja (FCT)' : state.name;
  const heading = `Businesses in ${label}`;
  const description = clampText(
    `Find verified businesses in ${label}, Nigeria. Browse by category or LGA in the ${state.zoneName} region and contact businesses directly on ${SITE_NAME}.`,
    160,
  );
  return {
    title: `${heading} | ${SITE_NAME}`,
    description,
    canonical,
    robots: 'index, follow, max-image-preview:large',
    ogType: 'website',
    image: `${base}/og-image.jpg`,
    imageAlt: `${heading}, Nigeria on ${SITE_NAME}`,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: heading,
        description,
        url: canonical,
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${base}/` },
        about: { '@type': 'State', name: state.name, containedInPlace: { '@type': 'Country', name: 'Nigeria' } },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${base}/` },
          { '@type': 'ListItem', position: 2, name: 'Locations', item: `${base}/states` },
          { '@type': 'ListItem', position: 3, name: label, item: canonical },
        ],
      },
    ],
  };
}

export function buildCategoryHeadMeta(cat: CategoryMetaEntry, siteUrl: string): EdgeSeoMeta {
  const base = normalizeSiteUrl(siteUrl);
  const path = `/categories/${cat.key}`;
  const canonical = `${base}${path}`;
  const description = clampText(
    `Browse verified ${cat.label.toLowerCase()} businesses across all 36 states and the FCT of Nigeria. Call, visit websites, or message them directly on ${SITE_NAME}.`,
    160,
  );
  return {
    title: `${cat.label} businesses in Nigeria | ${SITE_NAME}`,
    description,
    canonical,
    robots: 'index, follow, max-image-preview:large',
    ogType: 'website',
    image: `${base}/og-image.jpg`,
    imageAlt: `${cat.label} businesses across Nigeria on ${SITE_NAME}`,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: cat.label,
        description,
        url: canonical,
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${base}/` },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${base}/` },
          { '@type': 'ListItem', position: 2, name: 'Explore', item: `${base}/explore` },
          { '@type': 'ListItem', position: 3, name: cat.label, item: canonical },
        ],
      },
    ],
  };
}

export function buildNotFoundHeadMeta(path: string, siteUrl: string): EdgeSeoMeta {
  const base = normalizeSiteUrl(siteUrl);
  return {
    title: `Listing not found | ${SITE_NAME}`,
    description: `This listing could not be found on ${SITE_NAME}. Explore verified businesses and marketplace listings across Nigeria.`,
    canonical: `${base}${path.startsWith('/') ? path : `/${path}`}`,
    robots: 'noindex, follow',
    ogType: 'website',
    image: `${base}/og-image.jpg`,
    imageAlt: SITE_NAME,
    jsonLd: [],
  };
}

function replaceMetaTag(html: string, attrKey: 'name' | 'property', attrVal: string, content: string): string {
  const safeContent = escapeHtml(content);
  const re = new RegExp(`<meta\\s+[^>]*${attrKey}="${attrVal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`, 'i');
  const replacement = `<meta ${attrKey}="${attrVal}" content="${safeContent}" />`;
  if (re.test(html)) {
    return html.replace(re, () => replacement);
  }
  return html.replace('</head>', () => `    ${replacement}\n  </head>`);
}

export function injectSeoIntoHtml(baseHtml: string, meta: EdgeSeoMeta): string {
  let html = baseHtml;

  const safeTitle = escapeHtml(meta.title);
  if (/<title>[\s\S]*?<\/title>/i.test(html)) {
    html = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${safeTitle}</title>`);
  } else {
    html = html.replace('</head>', () => `    <title>${safeTitle}</title>\n  </head>`);
  }

  const safeCanonical = escapeHtml(meta.canonical);
  if (/<link\s+[^>]*rel="canonical"[^>]*>/i.test(html)) {
    html = html.replace(/<link\s+[^>]*rel="canonical"[^>]*>/i, () => `<link rel="canonical" href="${safeCanonical}" />`);
  } else {
    html = html.replace('</head>', () => `    <link rel="canonical" href="${safeCanonical}" />\n  </head>`);
  }

  html = replaceMetaTag(html, 'name', 'description', meta.description);
  html = replaceMetaTag(html, 'name', 'robots', meta.robots);
  html = replaceMetaTag(html, 'property', 'og:type', meta.ogType);
  html = replaceMetaTag(html, 'property', 'og:site_name', SITE_NAME);
  html = replaceMetaTag(html, 'property', 'og:locale', 'en_NG');
  html = replaceMetaTag(html, 'property', 'og:title', meta.title);
  html = replaceMetaTag(html, 'property', 'og:description', meta.description);
  html = replaceMetaTag(html, 'property', 'og:url', meta.canonical);
  html = replaceMetaTag(html, 'property', 'og:image', meta.image);
  html = replaceMetaTag(html, 'property', 'og:image:alt', meta.imageAlt);
  html = replaceMetaTag(html, 'name', 'twitter:card', 'summary_large_image');
  html = replaceMetaTag(html, 'name', 'twitter:title', meta.title);
  html = replaceMetaTag(html, 'name', 'twitter:description', meta.description);
  html = replaceMetaTag(html, 'name', 'twitter:image', meta.image);

  // Strip existing static JSON-LD blocks and insert page-specific JSON-LD
  html = html.replace(/\s*<script\s+type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>/gi, '');
  if (meta.jsonLd.length > 0) {
    const scripts = meta.jsonLd
      .map((block) => {
        const serialized = JSON.stringify(block).replace(/</g, '\\u003c');
        return `    <script type="application/ld+json" data-seo="jsonld">${serialized}</script>`;
      })
      .join('\n');
    html = html.replace('</head>', () => `${scripts}\n  </head>`);
  }

  if (meta.noscriptHtml) {
    if (/<noscript>[\s\S]*?<\/noscript>/i.test(html)) {
      html = html.replace(/<noscript>[\s\S]*?<\/noscript>/i, () => `<noscript>\n${meta.noscriptHtml}\n    </noscript>`);
    }
  }

  return html;
}
