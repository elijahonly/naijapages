import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SITE_URL, breadcrumbJsonLd, buildHead, collectionJsonLd, websiteJsonLd } from './seo.ts';

const get = (head: ReturnType<typeof buildHead>, name: string) => head.meta.find((m) => m.name === name)?.content;

describe('buildHead', () => {
  it('builds a canonical URL without a trailing slash (except the root) and mirrors it into og:url', () => {
    assert.equal(buildHead({ title: 'T', description: 'D', path: '/states/lagos/' }).canonical, `${SITE_URL}/states/lagos`);
    assert.equal(buildHead({ title: 'T', description: 'D', path: '/' }).canonical, `${SITE_URL}/`);
    assert.equal(get(buildHead({ title: 'T', description: 'D', path: '/about' }), 'og:url'), `${SITE_URL}/about`);
  });

  it('marks search and filtered pages noindex but still followable', () => {
    assert.equal(get(buildHead({ title: 'T', description: 'D', path: '/explore', noindex: true }), 'robots'), 'noindex, follow');
    assert.match(get(buildHead({ title: 'T', description: 'D', path: '/' }), 'robots') ?? '', /^index, follow/);
  });

  it('keeps titles and descriptions inside the lengths search engines display', () => {
    const h = buildHead({ title: 'x'.repeat(200), description: 'word '.repeat(100), path: '/' });
    assert.ok(h.title.length <= 70);
    assert.ok((get(h, 'description') ?? '').length <= 200);
  });

  it('escapes < in JSON-LD so a business name cannot close the script tag', () => {
    const h = buildHead({ title: 'T', description: 'D', path: '/', jsonLd: [{ name: '</script><b>' }] });
    assert.ok(!h.jsonLd[0].includes('</script>'));
    assert.deepEqual(JSON.parse(h.jsonLd[0]), { name: '</script><b>' });
  });

  it('always carries a social image and Twitter card', () => {
    const h = buildHead({ title: 'T', description: 'D', path: '/' });
    assert.match(get(h, 'og:image') ?? '', /^https:\/\/.+\.jpg$/);
    assert.equal(get(h, 'twitter:card'), 'summary_large_image');
  });
});

describe('structured data', () => {
  it('declares a sitelinks search box that points at the real search route', () => {
    const site = websiteJsonLd() as { potentialAction: { target: { urlTemplate: string } } };
    assert.equal(site.potentialAction.target.urlTemplate, `${SITE_URL}/explore?q={search_term_string}`);
  });

  it('numbers breadcrumb items from 1 with absolute URLs', () => {
    const b = breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Lagos', path: '/states/lagos' }]) as { itemListElement: Array<{ position: number; item: string }> };
    assert.deepEqual(b.itemListElement.map((i) => i.position), [1, 2]);
    assert.equal(b.itemListElement[1].item, `${SITE_URL}/states/lagos`);
  });

  it('describes listing pages as collections, not as local businesses', () => {
    const c = collectionJsonLd({ name: 'Lagos', description: 'x', path: '/states/lagos', about: { type: 'State', name: 'Lagos' } }) as { '@type': string };
    assert.equal(c['@type'], 'CollectionPage');
  });
});
