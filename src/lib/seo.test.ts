import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SITE_URL,
  breadcrumbJsonLd,
  buildHead,
  businessJsonLd,
  businessSeo,
  collectionJsonLd,
  marketplaceItemJsonLd,
  marketplaceItemSeo,
  schemaTypeForCategory,
  websiteJsonLd,
} from './seo.ts';
import type { Business, MarketplaceItem } from '../types/index.ts';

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
    assert.ok((get(h, 'description') ?? '').length <= 165);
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

  it('generates rich LocalBusiness subtype JSON-LD and canonical /business/:id SEO without fabricating ratings', () => {
    const biz: Business = {
      id: 'ngb_first-bank-of-nigeria-ltd',
      name: 'First Bank of Nigeria Ltd.',
      category: 'Finance',
      state: 'Lagos',
      lga: 'Lagos Island',
      address: '35 Marina, Lagos Island',
      phone: '',
      website: 'https://firstbanknigeria.com',
      yearEstablished: 1894,
      description: 'First Bank of Nigeria Ltd. is a verified financial services institution operating in Nigeria. Founded in 1894.',
      rating: 0,
      reviewsCount: 0,
      isVerified: true,
    };

    assert.equal(schemaTypeForCategory('Finance'), 'FinancialService');
    const seo = businessSeo(biz);
    assert.equal(seo.path, '/business/ngb_first-bank-of-nigeria-ltd');
    const head = buildHead(seo);
    assert.equal(head.canonical, `${SITE_URL}/business/ngb_first-bank-of-nigeria-ltd`);
    assert.ok(head.title.includes('First Bank of Nigeria Ltd.'));
    assert.ok(head.jsonLd.length === 2);

    const ld = businessJsonLd(biz) as Record<string, unknown>;
    assert.equal(ld['@type'], 'FinancialService');
    assert.equal(ld.foundingDate, '1894');
    assert.equal('aggregateRating' in ld, false, 'must never fabricate aggregateRating when reviewsCount is 0');
    assert.equal('telephone' in ld, false, 'must omit empty phone');
  });

  it('generates Product + Offer JSON-LD and /marketplace/:id canonical SEO for marketplace posts', () => {
    const ad: MarketplaceItem = {
      id: 'ad_iphone_15',
      businessId: 'ngb_slot-nigeria',
      businessName: 'Slot Systems',
      title: 'iPhone 15 Pro Max 256GB',
      category: 'Phones & Tablets',
      price: 1650000,
      isNegotiable: true,
      condition: 'Brand New',
      description: 'Factory unlocked iPhone 15 Pro Max in Ikeja Computer Village with 1 year warranty.',
      imageUrl: 'https://naijapages.com.ng/api/media/ads/iphone.jpg',
      state: 'Lagos',
      lga: 'Ikeja',
      locationHub: 'Computer Village',
      phone: '+2348031234567',
      postedDate: 'Just now',
      viewsCount: 0,
      isVerifiedSeller: true,
    };

    const seo = marketplaceItemSeo(ad);
    assert.equal(seo.path, '/marketplace/ad_iphone_15');
    assert.equal(seo.ogType, 'product');
    const ld = marketplaceItemJsonLd(ad) as { '@type': string; offers: { priceCurrency: string; price: number; availability: string } };
    assert.equal(ld['@type'], 'Product');
    assert.equal(ld.offers.priceCurrency, 'NGN');
    assert.equal(ld.offers.price, 1650000);
    assert.equal(ld.offers.availability, 'https://schema.org/InStock');
  });
});
