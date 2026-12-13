import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeDnsVerification,
  analyzeLiveWebsiteHtml,
  buildVerifiedBusinessId,
  deduplicateVerifiedBusinesses,
  doesDomainMatchBusinessBrand,
  extractBusinessDomain,
  extractNigerianPhoneFromWhatsAppUrl,
  extractSocialOrStorefrontPresence,
  formatBusinessDisplayName,
  mapBusinessCategory,
  normalizeLinkedinUrl,
  parseCsv,
  renderVerifiedBusinessesMigrationSql,
  resolveNigerianLocation,
  screenBusinessEntity,
  type CsvBusinessRow,
  type VerifiedBusinessRecord,
} from './verify-csv-businesses-lib';
import { isSyntheticBusinessId, isSyntheticOwnerId } from './cleanup-synthetic-d1-lib';
import { DIRECTORY_CURATOR_USER_ID } from './verify-csv-businesses-lib';

function makeRow(overrides: Partial<CsvBusinessRow> = {}): CsvBusinessRow {
  return {
    rowNumber: 1,
    country: 'nigeria',
    founded: '2021',
    id: 'acme-lagos',
    industry: 'financial services',
    linkedinUrl: 'linkedin.com/company/acme-lagos',
    locality: 'lekki',
    name: 'acme lagos limited',
    region: 'lagos',
    size: '11-50',
    website: 'acmelagos.com.ng',
    ...overrides,
  };
}

test('parseCsv handles quoted commas, escaped quotes, and empty fields', () => {
  const csv = [
    'country,founded,id,industry,linkedin_url,locality,name,region,size,website',
    'nigeria,2020,pay-co,"health, wellness and fitness",linkedin.com/company/pay-co,"victoria island","alpha ""prime"" care, ltd.",lagos,11-50,alphaprime.ng',
    'nigeria,,blank-co,,,,blank co,,,',
  ].join('\n');

  const rows = parseCsv(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].industry, 'health, wellness and fitness');
  assert.equal(rows[0].name, 'alpha "prime" care, ltd.');
  assert.equal(rows[0].website, 'alphaprime.ng');
  assert.equal(rows[1].founded, '');
  assert.equal(rows[1].website, '');
});

test('screenBusinessEntity rejects placeholders, adult/scam, student clubs, and foreign localities', () => {
  assert.equal(screenBusinessEntity(makeRow()).ok, true);
  assert.equal(screenBusinessEntity(makeRow({ name: '' })).ok, false);
  assert.equal(screenBusinessEntity(makeRow({ name: 'abc12345' })).ok, false);
  assert.equal(screenBusinessEntity(makeRow({ name: 'nothing' })).ok, false);
  assert.equal(screenBusinessEntity(makeRow({ name: 'affordable sex toy sales' })).ok, false);
  assert.equal(screenBusinessEntity(makeRow({ name: 'the scam project' })).ok, false);
  assert.equal(screenBusinessEntity(makeRow({ name: 'nsche futminna student chapter' })).ok, false);
  assert.equal(screenBusinessEntity(makeRow({ name: 'tedx tasued' })).ok, false);
  assert.equal(screenBusinessEntity(makeRow({ name: 'amazon kdp (affiliate marketer)' })).ok, false);
  assert.equal(screenBusinessEntity(makeRow({ locality: 'usa' })).ok, false);
  assert.equal(screenBusinessEntity(makeRow({ industry: 'gambling & casinos' })).ok, false);
  // Real school must pass
  assert.equal(screenBusinessEntity(makeRow({ name: 'charterhouse lagos', industry: 'higher education' })).ok, true);
});

test('extractBusinessDomain classifies custom domains, social platforms, and malformed URLs', () => {
  assert.deepEqual(extractBusinessDomain('paystack.com'), {
    kind: 'own_domain',
    host: 'paystack.com',
    url: 'https://paystack.com',
  });
  assert.deepEqual(extractBusinessDomain('https://www.CharterhouseLagos.com/'), {
    kind: 'own_domain',
    host: 'charterhouselagos.com',
    url: 'https://charterhouselagos.com',
  });
  assert.equal(extractBusinessDomain('instagram.com/scribed.it').kind, 'social_or_free');
  assert.equal(extractBusinessDomain('ovadeluxeproperty.business.site').kind, 'social_or_free');
  assert.equal(extractBusinessDomain('wa.me/message/123').kind, 'social_or_free');
  assert.equal(extractBusinessDomain('linktr.ee/brand').kind, 'social_or_free');
  assert.equal(extractBusinessDomain('thethrivingtribee@gmail.com').kind, 'malformed');
  assert.equal(extractBusinessDomain('ventekk.www.ventekk.business.site').kind, 'malformed');
  assert.equal(extractBusinessDomain('').kind, 'missing');
});

test('resolveNigerianLocation normalizes states, fixes mismatched regions, and infers from website', () => {
  const lekkiMismatch = resolveNigerianLocation('ondo', 'lekki', 'foo');
  assert.deepEqual(lekkiMismatch, {
    state: 'Lagos',
    lga: 'Eti-Osa',
    locality: 'Lekki',
    correctedFromMismatch: true,
    inferredFromWebsite: false,
  });

  const wuseMismatch = resolveNigerianLocation('benue', 'wuse', 'bar');
  assert.equal(wuseMismatch?.state, 'FCT');
  assert.equal(wuseMismatch?.lga, 'Abuja Municipal');
  assert.equal(wuseMismatch?.correctedFromMismatch, true);

  const otaMismatch = resolveNigerianLocation('kogi state', 'ota', 'baz');
  assert.equal(otaMismatch?.state, 'Ogun');
  assert.equal(otaMismatch?.lga, 'Ado-Odo/Ota');
  assert.equal(otaMismatch?.correctedFromMismatch, true);

  const nasarawaAlias = resolveNigerianLocation('nassarawa', '', 'acme');
  assert.equal(nasarawaAlias?.state, 'Nasarawa');
  assert.equal(nasarawaAlias?.lga, 'Lafia');

  const fctAlias = resolveNigerianLocation('federal capital territory', '', 'acme');
  assert.equal(fctAlias?.state, 'FCT');
  assert.equal(fctAlias?.lga, 'Abuja Municipal');

  const inferred = resolveNigerianLocation('', '', 'charterhouse lagos', 'Located in Lekki, Lagos Nigeria');
  assert.equal(inferred?.state, 'Lagos');
  assert.equal(inferred?.inferredFromWebsite, true);

  const missing = resolveNigerianLocation('', '', 'mystery brand', 'No city listed here');
  assert.equal(missing, null);
});

test('analyzeLiveWebsiteHtml accepts genuine verified business sites and rejects parked/hijacked/mismatched sites', () => {
  const validHtml = `
    <html>
      <head>
        <title>Paystack - Modern online and offline payments for Africa</title>
        <meta property="og:site_name" content="Paystack" />
        <meta name="description" content="Paystack helps businesses in Nigeria and Africa get paid by anyone, anywhere in the world." />
      </head>
      <body>
        <h1>Modern online payments for Nigeria</h1>
        <p>Head office: Ikeja, Lagos, Nigeria. Call +234 803 123 4567 or email hello@paystack.com.</p>
      </body>
    </html>
  `;
  const ok = analyzeLiveWebsiteHtml({
    host: 'paystack.com',
    finalUrl: 'https://paystack.com/',
    status: 200,
    html: validHtml,
    businessName: 'paystack',
    businessSlug: 'paystack',
  });
  assert.equal(ok.verified, true);
  assert.equal(ok.phone, '+234 803 123 4567');
  assert.equal(ok.email, 'hello@paystack.com');
  assert.equal(ok.siteName, 'Paystack');
  assert.ok(ok.nigeriaSignals >= 4);

  const parked = analyzeLiveWebsiteHtml({
    host: 'oldbiz.com',
    finalUrl: 'https://oldbiz.com/',
    status: 200,
    html: '<html><head><title>oldbiz.com - This domain is for sale</title></head><body>Buy this domain today via Sedo domain parking.</body></html>',
    businessName: 'oldbiz',
    businessSlug: 'oldbiz',
  });
  assert.equal(parked.verified, false);
  assert.equal(parked.reason, 'parked_or_for_sale_domain');

  const hijacked = analyzeLiveWebsiteHtml({
    host: 'deadstartup.ng',
    finalUrl: 'https://deadstartup.ng/',
    status: 200,
    html: '<html><head><title>DeadStartup Slot Gacor Maxwin Hari Ini</title></head><body>Daftar slot gacor pragmatic play judi online terpercaya.</body></html>',
    businessName: 'deadstartup',
    businessSlug: 'deadstartup',
  });
  assert.equal(hijacked.verified, false);
  assert.equal(hijacked.reason, 'hijacked_spam_or_gambling');

  const mismatch = analyzeLiveWebsiteHtml({
    host: 'unrelated-domain.com',
    finalUrl: 'https://unrelated-domain.com/',
    status: 200,
    html: '<html><head><title>Bavarian Pretzel Bakery Munich</title></head><body>Fresh sourdough bread baked daily in Munich Germany since 1922.</body></html>',
    businessName: 'kofi fintech lagos',
    businessSlug: 'kofi-fintech',
  });
  assert.equal(mismatch.verified, false);
  assert.equal(mismatch.reason, 'brand_mismatch_on_live_site');
});

test('mapBusinessCategory maps industries and keywords to canonical NaijaPages categories', () => {
  assert.equal(mapBusinessCategory('financial services', 'kuda'), 'Finance');
  assert.equal(mapBusinessCategory('information technology and services', 'andela'), 'Tech');
  assert.equal(mapBusinessCategory('hospital & health care', 'lagoon hospital'), 'Health');
  assert.equal(mapBusinessCategory('higher education', 'charterhouse lagos'), 'Education');
  assert.equal(mapBusinessCategory('logistics and supply chain', 'gokada'), 'Auto');
  assert.equal(mapBusinessCategory('restaurants', 'bukka hut'), 'Food');
  assert.equal(mapBusinessCategory('hospitality', 'eko hotel'), 'Hotels');
  assert.equal(mapBusinessCategory('cosmetics', 'zaron'), 'Beauty');
  assert.equal(mapBusinessCategory('construction', 'julius berger'), 'Artisans');
  assert.equal(mapBusinessCategory('government administration', 'drug2me africa', 'Online Pharmacy'), 'Health');
});

test('formatting, deduplication, and SQL migration generation are clean and non-synthetic', () => {
  assert.equal(formatBusinessDisplayName('paystack', 'Paystack'), 'Paystack');
  assert.equal(formatBusinessDisplayName('acme oil & gas nig. ltd.'), 'Acme Oil & Gas Nig. Ltd.');
  assert.equal(normalizeLinkedinUrl('linkedin.com/company/paystack/'), 'https://www.linkedin.com/company/paystack');

  const id = buildVerifiedBusinessId('paystack', 'paystack.com', 1);
  assert.equal(isSyntheticBusinessId(id), false);
  assert.equal(isSyntheticOwnerId(DIRECTORY_CURATOR_USER_ID), false);

  const sample: VerifiedBusinessRecord = {
    id,
    csvId: 'paystack',
    rowNumber: 1,
    name: 'Paystack',
    category: 'Finance',
    state: 'Lagos',
    lga: 'Ikeja',
    address: 'Ikeja, Lagos State',
    phone: '+234 803 123 4567',
    email: 'hello@paystack.com',
    website: 'https://paystack.com',
    canonicalHost: 'paystack.com',
    googleMapUrl: 'https://www.google.com/maps/search/?api=1&query=Paystack%2C%20Ikeja%2C%20Lagos%2C%20Nigeria',
    yearEstablished: 2016,
    linkedinUrl: 'https://www.linkedin.com/company/paystack',
    description: 'Modern online payments for Nigeria.',
    tags: ['Financial Services', 'Ikeja', 'Lagos'],
    industryRaw: 'financial services',
    sizeRaw: '51-200',
    sourceAttribution: 'Verified live website & Nigerian business directory audit',
    evidenceScore: 10,
  };

  const { unique, duplicateCount } = deduplicateVerifiedBusinesses([sample, { ...sample, rowNumber: 2, evidenceScore: 5 }]);
  assert.equal(unique.length, 1);
  assert.equal(duplicateCount, 1);

  const sql = renderVerifiedBusinessesMigrationSql(unique, 1734000000000);
  assert.match(sql, /INSERT OR IGNORE INTO user/);
  assert.match(sql, /INSERT OR IGNORE INTO businesses/);
  assert.match(sql, /'Paystack'/);
  assert.match(sql, /'approved'/);
});

test('analyzeDnsVerification accepts active business domains and rejects parked, dead, or mismatched domains', () => {
  assert.equal(doesDomainMatchBusinessBrand('charterhouselagos.com', 'charterhouse lagos', 'charterhouse-lagos'), true);
  assert.equal(doesDomainMatchBusinessBrand('randomunrelated.com', 'kofi fintech lagos', 'kofi-fintech'), false);

  const active = analyzeDnsVerification(
    {
      host: 'charterhouselagos.com',
      a: ['107.180.119.197'],
      mx: [{ exchange: 'charterhouselagos-com.mail.protection.outlook.com', priority: 10 }],
      ns: ['ns1.cloudflare.com'],
      txt: ['v=spf1 include:spf.protection.outlook.com -all'],
    },
    'charterhouse lagos',
    'charterhouse-lagos',
  );
  assert.equal(active.verified, true);
  assert.equal(active.hasEnterpriseMail, true);

  const parkedIp = analyzeDnsVerification(
    {
      host: 'oldstartup.com',
      a: ['15.197.142.173'],
      mx: [{ exchange: 'aspmx.l.google.com', priority: 10 }],
      ns: ['ns1.domaincontrol.com'],
      txt: ['v=spf1 ~all'],
    },
    'oldstartup',
    'oldstartup',
  );
  assert.equal(parkedIp.verified, false);
  assert.equal(parkedIp.reason, 'dns_parked_or_for_sale_ip');

  const parkedNs = analyzeDnsVerification(
    {
      host: 'expiredco.com',
      a: ['104.21.10.20'],
      mx: [{ exchange: 'aspmx.l.google.com', priority: 10 }],
      ns: ['ns1.sedoparking.com'],
      txt: ['v=spf1 ~all'],
    },
    'expiredco',
    'expiredco',
  );
  assert.equal(parkedNs.verified, false);
  assert.equal(parkedNs.reason, 'dns_parked_or_expired_ns');

  const liveWithoutMx = analyzeDnsVerification(
    {
      host: 'livewebonly.com',
      a: ['104.21.10.20'],
      mx: [],
      ns: ['ns1.cloudflare.com'],
      txt: [],
    },
    'livewebonly',
    'livewebonly',
  );
  assert.equal(liveWithoutMx.verified, true);
  assert.equal(liveWithoutMx.reason, 'verified_live_domain_dns');

  const parentDomain = analyzeDnsVerification(
    {
      host: 'parentgroup.com',
      a: ['104.21.10.20'],
      mx: [{ exchange: 'aspmx.l.google.com', priority: 10 }],
      ns: ['ns1.cloudflare.com'],
      txt: ['v=spf1 ~all'],
    },
    'nigerian solar works',
    'nigerian-solar-works',
  );
  assert.equal(parentDomain.verified, true);
  assert.equal(parentDomain.reason, 'verified_live_domain_dns');

  const deadDomain = analyzeDnsVerification(
    {
      host: 'deadsite.ng',
      a: [],
      mx: [],
      ns: [],
      txt: [],
    },
    'deadsite',
    'deadsite',
  );
  assert.equal(deadDomain.verified, false);
  assert.equal(deadDomain.reason, 'domain_dns_failed');
});

test('extractSocialOrStorefrontPresence accepts active social/WhatsApp/storefronts and rejects retired business.site', () => {
  const ig = extractSocialOrStorefrontPresence('https://instagram.com/scribed.it', 'instagram.com');
  assert.equal(ig.ok, true);
  assert.equal(ig.instagramUrl, 'https://instagram.com/scribed.it');
  assert.equal(ig.canonicalKey, 'instagram.com/scribed.it');

  const wa = extractSocialOrStorefrontPresence('https://wa.me/2348031234567', 'wa.me');
  assert.equal(wa.ok, true);
  assert.equal(wa.whatsappPhone, '+234 803 123 4567');
  assert.equal(extractNigerianPhoneFromWhatsAppUrl('https://api.whatsapp.com/send?phone=2348091112222'), '+234 809 111 2222');

  const retired = extractSocialOrStorefrontPresence('https://ovadeluxe.business.site/', 'ovadeluxe.business.site');
  assert.equal(retired.ok, false);
  assert.equal(retired.reason, 'retired_business_site_url');

  const bareRoot = extractSocialOrStorefrontPresence('https://instagram.com/', 'instagram.com');
  assert.equal(bareRoot.ok, false);
  assert.equal(bareRoot.reason, 'incomplete_social_url');
});

test('deduplicateVerifiedBusinesses excludes existing directory entries and avoids ID collisions', () => {
  const base: VerifiedBusinessRecord = {
    id: 'ngb_paystack',
    csvId: 'paystack',
    rowNumber: 1,
    name: 'Paystack',
    category: 'Finance',
    state: 'Lagos',
    lga: 'Ikeja',
    address: 'Ikeja, Lagos State',
    phone: '',
    website: 'https://paystack.com',
    canonicalHost: 'paystack.com',
    googleMapUrl: 'https://www.google.com/maps/search/?api=1&query=Paystack',
    description: 'Verified payments company.',
    tags: ['Finance'],
    industryRaw: 'financial services',
    sizeRaw: '',
    sourceAttribution: 'Verified live domain',
    evidenceScore: 8,
  };

  const collidingIdNewCompany: VerifiedBusinessRecord = {
    ...base,
    id: 'ngb_acme',
    csvId: 'acme',
    rowNumber: 2,
    name: 'Acme Abuja Ltd',
    state: 'FCT',
    website: 'https://acmeabuja.ng',
    canonicalHost: 'acmeabuja.ng',
  };

  const sameNameStateDup: VerifiedBusinessRecord = {
    ...base,
    id: 'ngb_other',
    csvId: 'other',
    rowNumber: 3,
    name: 'Existing Corp',
    state: 'Lagos',
    website: 'https://otherdomain.ng',
    canonicalHost: 'otherdomain.ng',
  };

  const res = deduplicateVerifiedBusinesses([base, collidingIdNewCompany, sameNameStateDup], {
    ids: new Set(['ngb_paystack', 'ngb_acme']),
    hosts: new Set(['paystack.com']),
    nameStates: new Set(['existingcorp::lagos']),
  });

  assert.equal(res.existingDuplicateCount, 2);
  assert.equal(res.duplicateCount, 0);
  assert.equal(res.unique.length, 1);
  assert.equal(res.unique[0].id, 'ngb_acme_2');

  const sql = renderVerifiedBusinessesMigrationSql(res.unique, 1734000000000, 'Migration 0008: Part 2');
  assert.match(sql, /Migration 0008: Part 2/);
});



