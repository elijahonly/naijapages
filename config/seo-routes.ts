import { CATEGORIES, STATES_DATA } from '../src/data/nigeriaData.ts';

/** Every public, indexable path. The sitemap is generated from this, so it can never list a page that does not exist. */
export function publicPaths(): string[] {
  return [
    '/',
    '/explore',
    '/states',
    '/marketplace',
    '/about',
    '/contact',
    ...STATES_DATA.map((s) => `/states/${s.key}`),
    ...CATEGORIES.filter((c) => c.key !== 'All').map((c) => `/categories/${c.key.toLowerCase()}`),
  ];
}

export function buildSitemap(siteUrl: string): string {
  const base = siteUrl.replace(/\/+$/, '');
  const urls = publicPaths().map((p) => `  <url><loc>${base}${p}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

export function buildRobots(siteUrl: string): string {
  const base = siteUrl.replace(/\/+$/, '');
  // The admin console lives behind a hash and a redirect page; keep admin and API endpoints out of search results.
  return `User-agent: *\nAllow: /\nDisallow: /admin.html\nDisallow: /api/\n\nSitemap: ${base}/sitemap.xml\n`;
}
