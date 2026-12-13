/**
 * Pure CSV parsing, entity screening, Nigerian geography normalization,
 * live website HTML authenticity analysis, category mapping, deduplication,
 * and Cloudflare D1 SQL generation for verifying Nigerian business CSV imports.
 *
 * Integrity rules:
 * - Every CSV row receives an explicit disposition (`verified` or `rejected` with reason).
 * - Never fabricates phone numbers, emails, addresses, CAC numbers, or ratings.
 * - Rejects dead, parked, expired, suspended, hijacked, non-business, and unverified records.
 */

import { STATES_DATA } from '../src/data/nigeriaData';
import { normalizeNigerianPhone } from '../worker/src/services/discovery/normalization';

export const DIRECTORY_CURATOR_USER_ID = 'naijapages_verified_directory';
export const DIRECTORY_CURATOR_NAME = 'NaijaPages Directory';
export const DIRECTORY_CURATOR_EMAIL = 'directory@naijapages.com.ng';

export interface CsvBusinessRow {
  rowNumber: number;
  country: string;
  founded: string;
  id: string;
  industry: string;
  linkedinUrl: string;
  locality: string;
  name: string;
  region: string;
  size: string;
  website: string;
}

export interface DomainExtraction {
  kind: 'own_domain' | 'social_or_free' | 'malformed' | 'missing';
  host?: string;
  url?: string;
}

export interface ResolvedNigeriaLocation {
  state: string;
  lga: string;
  locality: string;
  correctedFromMismatch: boolean;
  inferredFromWebsite: boolean;
}

export interface WebsiteVerificationResult {
  verified: boolean;
  reason: string;
  finalUrl: string;
  finalHost: string;
  title?: string;
  siteName?: string;
  description?: string;
  phone?: string;
  email?: string;
  openingHours?: string;
  nigeriaSignals: number;
  brandMatched: boolean;
  visibleTextSample: string;
}

export interface VerifiedBusinessRecord {
  id: string;
  csvId: string;
  rowNumber: number;
  name: string;
  category: string;
  state: string;
  lga: string;
  address: string;
  phone: string;
  email?: string;
  website: string;
  canonicalHost: string;
  googleMapUrl: string;
  yearEstablished?: number;
  linkedinUrl?: string;
  instagramUrl?: string;
  facebookUrl?: string;
  twitterUrl?: string;
  tiktokUrl?: string;
  openingHours?: string;
  description: string;
  tags: string[];
  industryRaw: string;
  sizeRaw: string;
  sourceAttribution: string;
  evidenceScore: number;
}

// -----------------------------------------------------------------------------
// 1. RFC-4180 CSV Parser
// -----------------------------------------------------------------------------

export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function parseCsv(content: string): CsvBusinessRow[] {
  const cleanContent = content.replace(/^\uFEFF/, '');
  const lines = cleanContent.split(/\r?\n/);
  if (lines.length === 0) return [];

  const header = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const idx = (col: string) => header.indexOf(col);
  const iCountry = idx('country');
  const iFounded = idx('founded');
  const iId = idx('id');
  const iIndustry = idx('industry');
  const iLinkedin = idx('linkedin_url');
  const iLocality = idx('locality');
  const iName = idx('name');
  const iRegion = idx('region');
  const iSize = idx('size');
  const iWebsite = idx('website');

  const rows: CsvBusinessRow[] = [];
  for (let lineIdx = 1; lineIdx < lines.length; lineIdx += 1) {
    const rawLine = lines[lineIdx];
    if (!rawLine || !rawLine.trim()) continue;
    const cols = parseCsvLine(rawLine);
    const get = (i: number) => (i >= 0 && i < cols.length ? cols[i].trim() : '');
    rows.push({
      rowNumber: lineIdx,
      country: get(iCountry),
      founded: get(iFounded),
      id: get(iId),
      industry: get(iIndustry),
      linkedinUrl: get(iLinkedin),
      locality: get(iLocality),
      name: get(iName),
      region: get(iRegion),
      size: get(iSize),
      website: get(iWebsite),
    });
  }
  return rows;
}

// -----------------------------------------------------------------------------
// 2. Entity & Content Screening
// -----------------------------------------------------------------------------

const EXPLICIT_OR_SCAM_PATTERNS: RegExp[] = [
  /\bsex\s*toys?\b/i,
  /\bhook\s*ups?\b/i,
  /\bescort\s*services?\b/i,
  /\bporn(?:o|ography)?\b/i,
  /\bxxx\b/i,
  /\badult\s+(?:store|shop|toys?|dating|entertainment)\b/i,
  /\berotic\b/i,
  /\bscam\s+project\b/i,
  /\bponzi\b/i,
  /\bhyip\b/i,
  /\bdouble\s+your\s+money\b/i,
  /\byahoo\s+boys?\b/i,
  /\bbetting\s+tips?\b/i,
  /\bfixed\s+matches?\b/i,
  /\bslot\s+gacor\b/i,
  /\bcasino\b/i,
];

const PLACEHOLDER_NAMES = new Set([
  'nothing',
  'none',
  'nil',
  'n/a',
  'na',
  'null',
  'undefined',
  'test',
  'testing',
  'sample',
  'demo',
  'abc',
  'abc123',
  'abc12345',
  'qwerty',
  'asdf',
  'myself',
  'self employed',
  'self-employed',
  'freelance',
  'freelancer',
  'student',
  'unemployed',
  'retired',
  'home',
  'business',
  'company',
  'my company',
  'local college',
  'private',
  'confidential',
  'anonymous',
  'unknown',
]);

const NON_BUSINESS_ENTITY_PATTERNS: RegExp[] = [
  /\bstudents?'?\s+(?:union|association|chapter|society|fellowship|council|body|organization|organisation|club|chapter)\b/i,
  /\bstudent\s+chapter\b/i,
  /\b(?:university|campus|polytechnic|college)\s+(?:chapter|fellowship|branch)\b/i,
  /\b(?:nuesa|namssa|napes|nsche|nigerian\s+universities\s+engineering\s+students|nigerian\s+medical\s+students|nigerian\s+economic\s+students|law\s+students?\s+society)\b/i,
  /\b(?:gdsc|google\s+developer\s+student\s+clubs?|microsoft\s+learn\s+student\s+ambassadors?|enactus\s+|aiesec\s+|rotaract\s+club|hult\s+prize|tedx\s*)/i,
  /\balumni\s+(?:association|network|chapter|society)\b/i,
  /\bclass\s+of\s+(?:19|20)\d{2}\b/i,
  /\b(?:nysc|corpers?)\s+(?:cds|group|fellowship|batch|platoon)\b/i,
  /\baffiliate\s+market(?:er|ing)\b/i,
  /\bamazon\s+kdp\b/i,
  /\b(?:my\s+personal\s+blog|podcast\s+show)\b/i,
  /\b(?:parish|fellowship|chapel|ministries|church\s+of|mosque|islamic\s+center|christian\s+fellowship|youth\s+fellowship)\b/i,
];

const REJECTED_INDUSTRIES = new Set([
  'gambling & casinos',
  'religious institutions',
]);

export function screenBusinessEntity(row: CsvBusinessRow): { ok: boolean; reason?: string } {
  const country = row.country.trim().toLowerCase();
  if (country && country !== 'nigeria' && country !== 'ng') {
    return { ok: false, reason: 'non_nigeria_country' };
  }

  const name = row.name.trim();
  if (!name || name.length < 2) {
    return { ok: false, reason: 'missing_name' };
  }
  if (name.length > 120) {
    return { ok: false, reason: 'invalid_name_too_long' };
  }

  const lower = name.toLowerCase().replace(/\s+/g, ' ');
  if (PLACEHOLDER_NAMES.has(lower)) {
    return { ok: false, reason: 'placeholder_name' };
  }

  // Purely numeric, punctuation, or meaningless single-character repeated noise
  const alphaCount = (name.match(/[a-zA-Z]/g) ?? []).length;
  if (alphaCount < 2) {
    return { ok: false, reason: 'invalid_non_alpha_name' };
  }
  if (/^(?:abc|xyz|test|demo)\d+$/i.test(lower.replace(/\s+/g, ''))) {
    return { ok: false, reason: 'placeholder_name' };
  }

  // Foreign-only locality explicitly marked outside Nigeria
  const locLower = row.locality.trim().toLowerCase();
  if (/^(?:usa|united states|united kingdom|uk|london|new york|houston|atlanta|canada|toronto|dubai|india|china|germany|france|south africa|ghana|accra|kenya|nairobi)$/i.test(locLower)) {
    return { ok: false, reason: 'foreign_locality' };
  }

  const industryLower = row.industry.trim().toLowerCase();
  if (REJECTED_INDUSTRIES.has(industryLower)) {
    return { ok: false, reason: 'excluded_industry' };
  }

  for (const re of EXPLICIT_OR_SCAM_PATTERNS) {
    if (re.test(name) || re.test(row.website)) {
      return { ok: false, reason: 'inappropriate_or_scam_content' };
    }
  }

  for (const re of NON_BUSINESS_ENTITY_PATTERNS) {
    if (re.test(name)) {
      return { ok: false, reason: 'non_business_entity' };
    }
  }

  return { ok: true };
}

// -----------------------------------------------------------------------------
// 3. Website & Domain Extraction
// -----------------------------------------------------------------------------

const SOCIAL_OR_FREE_PLATFORM_SUFFIXES = [
  'instagram.com',
  'facebook.com',
  'fb.com',
  'fb.me',
  'twitter.com',
  'x.com',
  'linkedin.com',
  'tiktok.com',
  'youtube.com',
  'youtu.be',
  'wa.me',
  'whatsapp.com',
  'linktr.ee',
  'bio.link',
  'beacons.ai',
  'linkr.bio',
  'taplink.cc',
  't.me',
  'telegram.me',
  'telegram.org',
  'bit.ly',
  'tinyurl.com',
  'cutt.ly',
  'rb.gy',
  'shorturl.at',
  'forms.gle',
  'docs.google.com',
  'drive.google.com',
  'sites.google.com',
  'maps.google.com',
  'goo.gl',
  'g.page',
  'business.site', // Permanently shut down by Google in 2024
  'wixsite.com',
  'wordpress.com',
  'blogspot.com',
  'medium.com',
  'substack.com',
  'gumroad.com',
  'selar.co',
  'bumpa.shop',
  'paystack.shop',
  'flutterwave.com',
  'carrd.co',
  'canva.site',
  'notion.site',
  'github.io',
  'github.com',
  'behance.net',
  'dribbble.com',
  'pinterest.com',
  'threads.net',
  'snapchat.com',
  'discord.gg',
  'discord.com',
  'reddit.com',
  'vimeo.com',
  'soundcloud.com',
  'spotify.com',
  'anchor.fm',
  'linktr.ee',
  'about.me',
  'godaddysites.com',
  'weebly.com',
  'squarespace.com',
  'myshopify.com',
  'netlify.app',
  'vercel.app',
  'herokuapp.com',
  'web.app',
  'firebaseapp.com',
  'pages.dev',
  'onrender.com',
  'webflow.io',
  'jimdosite.com',
  'strikingly.com',
  'bigcartel.com',
  'mailchi.mp',
  'eepurl.com',
  'calendly.com',
  'eventbrite.com',
  'meetup.com',
  'crunchbase.com',
  'wikipedia.org',
  'ng-check.com',
  'vconnect.com',
  'finelib.com',
  'businesslist.com.ng',
];

function matchesPlatformHost(host: string): boolean {
  for (const suffix of SOCIAL_OR_FREE_PLATFORM_SUFFIXES) {
    if (host === suffix || host.endsWith(`.${suffix}`)) return true;
  }
  return false;
}

export function extractBusinessDomain(rawWebsite: string): DomainExtraction {
  const trimmed = rawWebsite.trim();
  if (!trimmed) return { kind: 'missing' };

  // Reject emails, spaces, or broken double-domain junk
  if (trimmed.includes('@') || /\s/.test(trimmed)) {
    return { kind: 'malformed' };
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { kind: 'malformed' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { kind: 'malformed' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  if (!host || !host.includes('.') || host.includes('..')) {
    return { kind: 'malformed' };
  }

  // Reject localhost / IP addresses / malformed TLDs
  if (
    host === 'localhost' ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
    !/^[a-z0-9.-]+\.[a-z]{2,24}$/.test(host)
  ) {
    return { kind: 'malformed' };
  }

  // Reject broken patterns like `ventekk.www.ventekk.business.site`
  if (host.includes('.www.')) {
    return { kind: 'malformed' };
  }

  if (matchesPlatformHost(host)) {
    return { kind: 'social_or_free', host, url: parsed.toString() };
  }

  // Clean canonical root URL (keep path only if short and non-query)
  const cleanPath = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '';
  const url = `https://${host}${cleanPath}`;
  return { kind: 'own_domain', host, url };
}

export function normalizeLinkedinUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://www.${trimmed.replace(/^www\./i, '')}`;
  try {
    const parsed = new URL(withProto);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'linkedin.com' || !parsed.pathname || parsed.pathname === '/') return undefined;
    return `https://www.linkedin.com${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return undefined;
  }
}

export interface SocialOrStorefrontPresence {
  ok: boolean;
  reason?: string;
  canonicalKey: string;
  websiteUrl: string;
  whatsappPhone?: string;
  instagramUrl?: string;
  facebookUrl?: string;
  twitterUrl?: string;
  tiktokUrl?: string;
  linkedinUrl?: string;
  channelLabel?: string;
}

export function extractNigerianPhoneFromWhatsAppUrl(rawUrl: string): string | undefined {
  try {
    const parsed = new URL(rawUrl);
    const candidates: string[] = [];
    const phoneParam = parsed.searchParams.get('phone');
    if (phoneParam) candidates.push(phoneParam);
    const pathDigits = parsed.pathname.replace(/\D/g, '');
    if (pathDigits) candidates.push(pathDigits);
    for (const c of candidates) {
      const digits = c.replace(/\D/g, '');
      let national = '';
      if (digits.startsWith('234') && digits.length === 13) {
        national = digits.slice(3);
      } else if (digits.startsWith('0') && digits.length === 11) {
        national = digits.slice(1);
      }
      if (/^[789][01]\d{8}$/.test(national)) {
        return `+234 ${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
      }
    }
  } catch {
    // ignore malformed URL
  }
  return undefined;
}

export function extractSocialOrStorefrontPresence(
  rawUrl: string,
  host: string,
): SocialOrStorefrontPresence {
  const lowerHost = host.toLowerCase().replace(/^www\./, '');
  if (lowerHost === 'business.site' || lowerHost.endsWith('.business.site')) {
    return { ok: false, reason: 'retired_business_site_url', canonicalKey: lowerHost, websiteUrl: rawUrl };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'malformed_website_url', canonicalKey: lowerHost, websiteUrl: rawUrl };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const hasSubdomainSite =
    lowerHost.endsWith('.wordpress.com') ||
    lowerHost.endsWith('.wixsite.com') ||
    lowerHost.endsWith('.blogspot.com') ||
    lowerHost.endsWith('.carrd.co') ||
    lowerHost.endsWith('.weebly.com') ||
    lowerHost.endsWith('.myshopify.com') ||
    lowerHost.endsWith('.github.io') ||
    lowerHost.endsWith('.netlify.app') ||
    lowerHost.endsWith('.vercel.app') ||
    lowerHost.endsWith('.web.app') ||
    lowerHost.endsWith('.firebaseapp.com') ||
    lowerHost.endsWith('.paystack.shop') ||
    lowerHost.endsWith('.flutterwave.com');

  const isBareSocialRoot =
    !hasSubdomainSite &&
    (!cleanPath || cleanPath === '/') &&
    !parsed.searchParams.get('phone');

  if (isBareSocialRoot) {
    return { ok: false, reason: 'incomplete_social_url', canonicalKey: lowerHost, websiteUrl: rawUrl };
  }

  const normalizedUrl = `${parsed.protocol}//${parsed.hostname}${cleanPath}${parsed.search}`;
  const canonicalKey = `${lowerHost}${cleanPath.toLowerCase()}${parsed.searchParams.get('phone') ? `?phone=${parsed.searchParams.get('phone')}` : ''}`;

  if (lowerHost === 'wa.me' || lowerHost === 'whatsapp.com' || lowerHost.endsWith('.whatsapp.com')) {
    const phone = extractNigerianPhoneFromWhatsAppUrl(normalizedUrl);
    return {
      ok: true,
      canonicalKey,
      websiteUrl: normalizedUrl,
      whatsappPhone: phone,
      channelLabel: 'WhatsApp Business',
    };
  }

  if (lowerHost === 'instagram.com' || lowerHost.endsWith('.instagram.com')) {
    return {
      ok: true,
      canonicalKey,
      websiteUrl: normalizedUrl,
      instagramUrl: normalizedUrl,
      channelLabel: 'Instagram',
    };
  }

  if (lowerHost === 'facebook.com' || lowerHost.endsWith('.facebook.com') || lowerHost === 'fb.me') {
    return {
      ok: true,
      canonicalKey,
      websiteUrl: normalizedUrl,
      facebookUrl: normalizedUrl,
      channelLabel: 'Facebook',
    };
  }

  if (lowerHost === 'twitter.com' || lowerHost === 'x.com') {
    return {
      ok: true,
      canonicalKey,
      websiteUrl: normalizedUrl,
      twitterUrl: normalizedUrl,
      channelLabel: 'X (Twitter)',
    };
  }

  if (lowerHost === 'tiktok.com' || lowerHost.endsWith('.tiktok.com')) {
    return {
      ok: true,
      canonicalKey,
      websiteUrl: normalizedUrl,
      tiktokUrl: normalizedUrl,
      channelLabel: 'TikTok',
    };
  }

  if (lowerHost === 'linkedin.com' || lowerHost.endsWith('.linkedin.com')) {
    return {
      ok: true,
      canonicalKey,
      websiteUrl: normalizedUrl,
      linkedinUrl: normalizeLinkedinUrl(normalizedUrl),
      channelLabel: 'LinkedIn',
    };
  }

  return {
    ok: true,
    canonicalKey,
    websiteUrl: normalizedUrl,
    channelLabel: 'online storefront',
  };
}

// -----------------------------------------------------------------------------
// 4. Nigerian Geography Normalization & Mismatch Repair
// -----------------------------------------------------------------------------

const STATE_BY_LOWER = new Map<string, (typeof STATES_DATA)[number]>();
const LGA_TO_STATE = new Map<string, { state: string; lga: string }>();

for (const st of STATES_DATA) {
  const lower = st.name.toLowerCase();
  STATE_BY_LOWER.set(lower, st);
  STATE_BY_LOWER.set(`${lower} state`, st);
  for (const lga of st.lgas) {
    const lgaLower = lga.toLowerCase();
    // Avoid ambiguous LGA names that exist in multiple states (e.g., Bassa, Egbeda, Nasarawa, Surulere, Obi, Ifelodun)
    if (!LGA_TO_STATE.has(lgaLower)) {
      LGA_TO_STATE.set(lgaLower, { state: st.name, lga });
    }
  }
}

const REGION_ALIASES: Record<string, string> = {
  'federal capital territory': 'FCT',
  'fct': 'FCT',
  'fct abuja': 'FCT',
  'abuja': 'FCT',
  'abuja fct': 'FCT',
  'nassarawa': 'Nasarawa',
  'nassarawa state': 'Nasarawa',
  'akwa ibom': 'Akwa Ibom',
  'akwa ibom state': 'Akwa Ibom',
  'cross river': 'Cross River',
  'cross river state': 'Cross River',
};

/**
 * Unambiguous major Nigerian cities, districts, and commercial hubs mapped to
 * canonical State + LGA. Used both to assign exact LGAs and to detect/correct
 * corrupted CSV state fields (e.g. `lekki, ondo` -> `Lagos / Eti-Osa`).
 */
const MAJOR_LOCALITY_MAP: Record<string, { state: string; lga: string; display: string }> = {
  // Lagos hubs
  'lagos': { state: 'Lagos', lga: 'Ikeja', display: 'Lagos' },
  'lagos island': { state: 'Lagos', lga: 'Lagos Island', display: 'Lagos Island' },
  'lagos mainland': { state: 'Lagos', lga: 'Lagos Mainland', display: 'Lagos Mainland' },
  'ikeja': { state: 'Lagos', lga: 'Ikeja', display: 'Ikeja' },
  'lekki': { state: 'Lagos', lga: 'Eti-Osa', display: 'Lekki' },
  'lekki phase 1': { state: 'Lagos', lga: 'Eti-Osa', display: 'Lekki Phase 1' },
  'victoria island': { state: 'Lagos', lga: 'Eti-Osa', display: 'Victoria Island' },
  'ikoyi': { state: 'Lagos', lga: 'Eti-Osa', display: 'Ikoyi' },
  'ajah': { state: 'Lagos', lga: 'Eti-Osa', display: 'Ajah' },
  'sangotedo': { state: 'Lagos', lga: 'Eti-Osa', display: 'Sangotedo' },
  'chevron': { state: 'Lagos', lga: 'Eti-Osa', display: 'Lekki' },
  'oniru': { state: 'Lagos', lga: 'Eti-Osa', display: 'Victoria Island' },
  'banana island': { state: 'Lagos', lga: 'Eti-Osa', display: 'Ikoyi' },
  'yaba': { state: 'Lagos', lga: 'Lagos Mainland', display: 'Yaba' },
  'ebute metta': { state: 'Lagos', lga: 'Lagos Mainland', display: 'Ebute Metta' },
  'surulere': { state: 'Lagos', lga: 'Surulere', display: 'Surulere' },
  'gbagada': { state: 'Lagos', lga: 'Kosofe', display: 'Gbagada' },
  'magodo': { state: 'Lagos', lga: 'Kosofe', display: 'Magodo' },
  'ogudu': { state: 'Lagos', lga: 'Kosofe', display: 'Ogudu' },
  'ketu': { state: 'Lagos', lga: 'Kosofe', display: 'Ketu' },
  'ojota': { state: 'Lagos', lga: 'Kosofe', display: 'Ojota' },
  'maryland': { state: 'Lagos', lga: 'Ikeja', display: 'Maryland' },
  'alausa': { state: 'Lagos', lga: 'Ikeja', display: 'Alausa, Ikeja' },
  'ogba': { state: 'Lagos', lga: 'Ifako-Ijaiye', display: 'Ogba' },
  'omole': { state: 'Lagos', lga: 'Ikeja', display: 'Omole' },
  'festac': { state: 'Lagos', lga: 'Amuwo-Odofin', display: 'Festac Town' },
  'festac town': { state: 'Lagos', lga: 'Amuwo-Odofin', display: 'Festac Town' },
  'amuwo odofin': { state: 'Lagos', lga: 'Amuwo-Odofin', display: 'Amuwo-Odofin' },
  'apapa': { state: 'Lagos', lga: 'Apapa', display: 'Apapa' },
  'isolo': { state: 'Lagos', lga: 'Oshodi-Isolo', display: 'Isolo' },
  'oshodi': { state: 'Lagos', lga: 'Oshodi-Isolo', display: 'Oshodi' },
  'ejigbo': { state: 'Lagos', lga: 'Oshodi-Isolo', display: 'Ejigbo' },
  'mushin': { state: 'Lagos', lga: 'Mushin', display: 'Mushin' },
  'shomolu': { state: 'Lagos', lga: 'Shomolu', display: 'Shomolu' },
  'somolu': { state: 'Lagos', lga: 'Shomolu', display: 'Shomolu' },
  'bariga': { state: 'Lagos', lga: 'Shomolu', display: 'Bariga' },
  'agege': { state: 'Lagos', lga: 'Agege', display: 'Agege' },
  'alimosho': { state: 'Lagos', lga: 'Alimosho', display: 'Alimosho' },
  'abule egba': { state: 'Lagos', lga: 'Alimosho', display: 'Abule Egba' },
  'ikotun': { state: 'Lagos', lga: 'Alimosho', display: 'Ikotun' },
  'iyana ipaja': { state: 'Lagos', lga: 'Alimosho', display: 'Iyana Ipaja' },
  'ikorodu': { state: 'Lagos', lga: 'Ikorodu', display: 'Ikorodu' },
  'badagry': { state: 'Lagos', lga: 'Badagry', display: 'Badagry' },
  'epe': { state: 'Lagos', lga: 'Epe', display: 'Epe' },
  'ibeju lekki': { state: 'Lagos', lga: 'Ibeju-Lekki', display: 'Ibeju-Lekki' },
  'ibeju-lekki': { state: 'Lagos', lga: 'Ibeju-Lekki', display: 'Ibeju-Lekki' },
  'ojodu': { state: 'Lagos', lga: 'Ikeja', display: 'Ojodu' },
  'ojodu berger': { state: 'Lagos', lga: 'Ikeja', display: 'Ojodu Berger' },
  'anthony village': { state: 'Lagos', lga: 'Kosofe', display: 'Anthony Village' },
  'ilupeju': { state: 'Lagos', lga: 'Mushin', display: 'Ilupeju' },
  'okota': { state: 'Lagos', lga: 'Oshodi-Isolo', display: 'Okota' },

  // Abuja / FCT hubs
  'abuja': { state: 'FCT', lga: 'Abuja Municipal', display: 'Abuja' },
  'wuse': { state: 'FCT', lga: 'Abuja Municipal', display: 'Wuse, Abuja' },
  'wuse 2': { state: 'FCT', lga: 'Abuja Municipal', display: 'Wuse 2, Abuja' },
  'wuse ii': { state: 'FCT', lga: 'Abuja Municipal', display: 'Wuse II, Abuja' },
  'garki': { state: 'FCT', lga: 'Abuja Municipal', display: 'Garki, Abuja' },
  'maitama': { state: 'FCT', lga: 'Abuja Municipal', display: 'Maitama, Abuja' },
  'asokoro': { state: 'FCT', lga: 'Abuja Municipal', display: 'Asokoro, Abuja' },
  'jabi': { state: 'FCT', lga: 'Abuja Municipal', display: 'Jabi, Abuja' },
  'utako': { state: 'FCT', lga: 'Abuja Municipal', display: 'Utako, Abuja' },
  'gwarinpa': { state: 'FCT', lga: 'Abuja Municipal', display: 'Gwarinpa, Abuja' },
  'gwarimpa': { state: 'FCT', lga: 'Abuja Municipal', display: 'Gwarinpa, Abuja' },
  'wuye': { state: 'FCT', lga: 'Abuja Municipal', display: 'Wuye, Abuja' },
  'lifecamp': { state: 'FCT', lga: 'Abuja Municipal', display: 'Life Camp, Abuja' },
  'life camp': { state: 'FCT', lga: 'Abuja Municipal', display: 'Life Camp, Abuja' },
  'lugbe': { state: 'FCT', lga: 'Abuja Municipal', display: 'Lugbe, Abuja' },
  'kubwa': { state: 'FCT', lga: 'Bwari', display: 'Kubwa, Abuja' },
  'bwari': { state: 'FCT', lga: 'Bwari', display: 'Bwari, Abuja' },
  'gwagwalada': { state: 'FCT', lga: 'Gwagwalada', display: 'Gwagwalada, Abuja' },
  'kuje': { state: 'FCT', lga: 'Kuje', display: 'Kuje, Abuja' },
  'nyanya': { state: 'FCT', lga: 'Abuja Municipal', display: 'Nyanya, Abuja' },
  'karshi': { state: 'FCT', lga: 'Abuja Municipal', display: 'Karshi, Abuja' },
  'apo': { state: 'FCT', lga: 'Abuja Municipal', display: 'Apo, Abuja' },
  'lokogoma': { state: 'FCT', lga: 'Abuja Municipal', display: 'Lokogoma, Abuja' },
  'jahi': { state: 'FCT', lga: 'Abuja Municipal', display: 'Jahi, Abuja' },
  'katampe': { state: 'FCT', lga: 'Abuja Municipal', display: 'Katampe, Abuja' },
  'central business district': { state: 'FCT', lga: 'Abuja Municipal', display: 'Central Business District, Abuja' },

  // Major cities across the 36 states
  'ibadan': { state: 'Oyo', lga: 'Ibadan North', display: 'Ibadan' },
  'ogbomosho': { state: 'Oyo', lga: 'Ogbomosho North', display: 'Ogbomosho' },
  'ogbomoso': { state: 'Oyo', lga: 'Ogbomosho North', display: 'Ogbomosho' },
  'port harcourt': { state: 'Rivers', lga: 'Port Harcourt', display: 'Port Harcourt' },
  'portharcourt': { state: 'Rivers', lga: 'Port Harcourt', display: 'Port Harcourt' },
  'obio-akpor': { state: 'Rivers', lga: 'Obio-Akpor', display: 'Obio-Akpor' },
  'enugu': { state: 'Enugu', lga: 'Enugu North', display: 'Enugu' },
  'nsukka': { state: 'Enugu', lga: 'Nsukka', display: 'Nsukka' },
  'kano': { state: 'Kano', lga: 'Kano Municipal', display: 'Kano' },
  'kaduna': { state: 'Kaduna', lga: 'Kaduna North', display: 'Kaduna' },
  'zaria': { state: 'Kaduna', lga: 'Zaria', display: 'Zaria' },
  'benin': { state: 'Edo', lga: 'Oredo', display: 'Benin City' },
  'benin city': { state: 'Edo', lga: 'Oredo', display: 'Benin City' },
  'abeokuta': { state: 'Ogun', lga: 'Abeokuta South', display: 'Abeokuta' },
  'ota': { state: 'Ogun', lga: 'Ado-Odo/Ota', display: 'Ota' },
  'sango ota': { state: 'Ogun', lga: 'Ado-Odo/Ota', display: 'Sango Ota' },
  'ijebu ode': { state: 'Ogun', lga: 'Ijebu Ode', display: 'Ijebu Ode' },
  'sagamu': { state: 'Ogun', lga: 'Sagamu', display: 'Sagamu' },
  'mowe': { state: 'Ogun', lga: 'Obafemi Owode', display: 'Mowe' },
  'arepo': { state: 'Ogun', lga: 'Obafemi Owode', display: 'Arepo' },
  'magboro': { state: 'Ogun', lga: 'Obafemi Owode', display: 'Magboro' },
  'akure': { state: 'Ondo', lga: 'Akure South', display: 'Akure' },
  'osogbo': { state: 'Osun', lga: 'Osogbo', display: 'Osogbo' },
  'ile-ife': { state: 'Osun', lga: 'Ife Central', display: 'Ile-Ife' },
  'ile ife': { state: 'Osun', lga: 'Ife Central', display: 'Ile-Ife' },
  'ife': { state: 'Osun', lga: 'Ife Central', display: 'Ile-Ife' },
  'ilesa': { state: 'Osun', lga: 'Ilesa East', display: 'Ilesa' },
  'ado-ekiti': { state: 'Ekiti', lga: 'Ado-Ekiti', display: 'Ado-Ekiti' },
  'ado ekiti': { state: 'Ekiti', lga: 'Ado-Ekiti', display: 'Ado-Ekiti' },
  'ilorin': { state: 'Kwara', lga: 'Ilorin West', display: 'Ilorin' },
  'uyo': { state: 'Akwa Ibom', lga: 'Uyo', display: 'Uyo' },
  'eket': { state: 'Akwa Ibom', lga: 'Eket', display: 'Eket' },
  'calabar': { state: 'Cross River', lga: 'Calabar Municipal', display: 'Calabar' },
  'warri': { state: 'Delta', lga: 'Warri South', display: 'Warri' },
  'asaba': { state: 'Delta', lga: 'Oshimili South', display: 'Asaba' },
  'effurun': { state: 'Delta', lga: 'Uvwie', display: 'Effurun' },
  'sapele': { state: 'Delta', lga: 'Sapele', display: 'Sapele' },
  'owerri': { state: 'Imo', lga: 'Owerri Municipal', display: 'Owerri' },
  'awka': { state: 'Anambra', lga: 'Awka South', display: 'Awka' },
  'onitsha': { state: 'Anambra', lga: 'Onitsha North', display: 'Onitsha' },
  'nnewi': { state: 'Anambra', lga: 'Nnewi North', display: 'Nnewi' },
  'aba': { state: 'Abia', lga: 'Aba South', display: 'Aba' },
  'umuahia': { state: 'Abia', lga: 'Umuahia North', display: 'Umuahia' },
  'abakaliki': { state: 'Ebonyi', lga: 'Abakaliki', display: 'Abakaliki' },
  'yenagoa': { state: 'Bayelsa', lga: 'Yenagoa', display: 'Yenagoa' },
  'jos': { state: 'Plateau', lga: 'Jos North', display: 'Jos' },
  'makurdi': { state: 'Benue', lga: 'Makurdi', display: 'Makurdi' },
  'lokoja': { state: 'Kogi', lga: 'Lokoja', display: 'Lokoja' },
  'lafia': { state: 'Nasarawa', lga: 'Lafia', display: 'Lafia' },
  'keffi': { state: 'Nasarawa', lga: 'Keffi', display: 'Keffi' },
  'minna': { state: 'Niger', lga: 'Chanchaga', display: 'Minna' },
  'suleja': { state: 'Niger', lga: 'Suleja', display: 'Suleja' },
  'maiduguri': { state: 'Borno', lga: 'Maiduguri', display: 'Maiduguri' },
  'yola': { state: 'Adamawa', lga: 'Yola North', display: 'Yola' },
  'bauchi': { state: 'Bauchi', lga: 'Bauchi', display: 'Bauchi' },
  'gombe': { state: 'Gombe', lga: 'Gombe', display: 'Gombe' },
  'jalingo': { state: 'Taraba', lga: 'Jalingo', display: 'Jalingo' },
  'damaturu': { state: 'Yobe', lga: 'Damaturu', display: 'Damaturu' },
  'sokoto': { state: 'Sokoto', lga: 'Sokoto North', display: 'Sokoto' },
  'katsina': { state: 'Katsina', lga: 'Katsina', display: 'Katsina' },
  'birnin kebbi': { state: 'Kebbi', lga: 'Birnin Kebbi', display: 'Birnin Kebbi' },
  'dutse': { state: 'Jigawa', lga: 'Dutse', display: 'Dutse' },
  'gusau': { state: 'Zamfara', lga: 'Gusau', display: 'Gusau' },
};

const WEBSITE_CITY_PATTERNS: Array<{ pattern: RegExp; state: string; lga: string; display: string }> = [
  { pattern: /\b(?:victoria island|ikoyi|lekki|ajah)\b/i, state: 'Lagos', lga: 'Eti-Osa', display: 'Lagos' },
  { pattern: /\bikeja\b/i, state: 'Lagos', lga: 'Ikeja', display: 'Ikeja' },
  { pattern: /\byaba\b/i, state: 'Lagos', lga: 'Lagos Mainland', display: 'Yaba' },
  { pattern: /\bsurulere\b/i, state: 'Lagos', lga: 'Surulere', display: 'Surulere' },
  { pattern: /\blagos(?:\s+state)?\b/i, state: 'Lagos', lga: 'Ikeja', display: 'Lagos' },
  { pattern: /\b(?:abuja|wuse|maitama|garki|gwarinpa|jabi|utako|asokoro)\b/i, state: 'FCT', lga: 'Abuja Municipal', display: 'Abuja' },
  { pattern: /\bport\s+harcourt\b/i, state: 'Rivers', lga: 'Port Harcourt', display: 'Port Harcourt' },
  { pattern: /\bibadan\b/i, state: 'Oyo', lga: 'Ibadan North', display: 'Ibadan' },
  { pattern: /\benugu(?:\s+state)?\b/i, state: 'Enugu', lga: 'Enugu North', display: 'Enugu' },
  { pattern: /\bkano(?:\s+state)?\b/i, state: 'Kano', lga: 'Kano Municipal', display: 'Kano' },
  { pattern: /\bkaduna(?:\s+state)?\b/i, state: 'Kaduna', lga: 'Kaduna North', display: 'Kaduna' },
  { pattern: /\bbenin\s+city\b/i, state: 'Edo', lga: 'Oredo', display: 'Benin City' },
  { pattern: /\buyo\b/i, state: 'Akwa Ibom', lga: 'Uyo', display: 'Uyo' },
  { pattern: /\bcalabar\b/i, state: 'Cross River', lga: 'Calabar Municipal', display: 'Calabar' },
  { pattern: /\bwarri\b/i, state: 'Delta', lga: 'Warri South', display: 'Warri' },
  { pattern: /\basaba\b/i, state: 'Delta', lga: 'Oshimili South', display: 'Asaba' },
  { pattern: /\bowerri\b/i, state: 'Imo', lga: 'Owerri Municipal', display: 'Owerri' },
  { pattern: /\babeokuta\b/i, state: 'Ogun', lga: 'Abeokuta South', display: 'Abeokuta' },
  { pattern: /\bilorin\b/i, state: 'Kwara', lga: 'Ilorin West', display: 'Ilorin' },
  { pattern: /\bakure\b/i, state: 'Ondo', lga: 'Akure South', display: 'Akure' },
  { pattern: /\bosogbo\b/i, state: 'Osun', lga: 'Osogbo', display: 'Osogbo' },
  { pattern: /\bjos,\s*plateau\b|\bplateau\s+state\b/i, state: 'Plateau', lga: 'Jos North', display: 'Jos' },
  { pattern: /\b(?:awka|onitsha|anambra\s+state)\b/i, state: 'Anambra', lga: 'Awka South', display: 'Awka' },
  { pattern: /\b(?:umuahia|abia\s+state)\b/i, state: 'Abia', lga: 'Umuahia North', display: 'Umuahia' },
  { pattern: /\bogun\s+state\b/i, state: 'Ogun', lga: 'Abeokuta South', display: 'Abeokuta' },
  { pattern: /\brivers\s+state\b/i, state: 'Rivers', lga: 'Port Harcourt', display: 'Port Harcourt' },
  { pattern: /\boyo\s+state\b/i, state: 'Oyo', lga: 'Ibadan North', display: 'Ibadan' },
  { pattern: /\bedo\s+state\b/i, state: 'Edo', lga: 'Oredo', display: 'Benin City' },
  { pattern: /\bdelta\s+state\b/i, state: 'Delta', lga: 'Oshimili South', display: 'Asaba' },
  { pattern: /\bakwa\s+ibom\b/i, state: 'Akwa Ibom', lga: 'Uyo', display: 'Uyo' },
  { pattern: /\bimo\s+state\b/i, state: 'Imo', lga: 'Owerri Municipal', display: 'Owerri' },
  { pattern: /\bkwara\s+state\b/i, state: 'Kwara', lga: 'Ilorin West', display: 'Ilorin' },
  { pattern: /\bondo\s+state\b/i, state: 'Ondo', lga: 'Akure South', display: 'Akure' },
  { pattern: /\bosun\s+state\b/i, state: 'Osun', lga: 'Osogbo', display: 'Osogbo' },
  { pattern: /\bekiti\s+state\b|\bado[\s-]ekiti\b/i, state: 'Ekiti', lga: 'Ado-Ekiti', display: 'Ado-Ekiti' },
  { pattern: /\bbayelsa\s+state\b|\byenagoa\b/i, state: 'Bayelsa', lga: 'Yenagoa', display: 'Yenagoa' },
  { pattern: /\bbenue\s+state\b|\bmakurdi\b/i, state: 'Benue', lga: 'Makurdi', display: 'Makurdi' },
  { pattern: /\bborno\s+state\b|\bmaiduguri\b/i, state: 'Borno', lga: 'Maiduguri', display: 'Maiduguri' },
  { pattern: /\bbauchi\s+state\b/i, state: 'Bauchi', lga: 'Bauchi', display: 'Bauchi' },
  { pattern: /\badamawa\s+state\b|\byola\b/i, state: 'Adamawa', lga: 'Yola North', display: 'Yola' },
  { pattern: /\bkogi\s+state\b|\blokoja\b/i, state: 'Kogi', lga: 'Lokoja', display: 'Lokoja' },
  { pattern: /\bnasarawa\s+state\b|\blafia\b/i, state: 'Nasarawa', lga: 'Lafia', display: 'Lafia' },
  { pattern: /\bniger\s+state\b|\bminna\b/i, state: 'Niger', lga: 'Chanchaga', display: 'Minna' },
  { pattern: /\bsokoto\s+state\b/i, state: 'Sokoto', lga: 'Sokoto North', display: 'Sokoto' },
  { pattern: /\bkatsina\s+state\b/i, state: 'Katsina', lga: 'Katsina', display: 'Katsina' },
  { pattern: /\bgombe\s+state\b/i, state: 'Gombe', lga: 'Gombe', display: 'Gombe' },
  { pattern: /\bebonyi\s+state\b|\babakaliki\b/i, state: 'Ebonyi', lga: 'Abakaliki', display: 'Abakaliki' },
  { pattern: /\btaraba\s+state\b|\bjalingo\b/i, state: 'Taraba', lga: 'Jalingo', display: 'Jalingo' },
  { pattern: /\byobe\s+state\b|\bdamaturu\b/i, state: 'Yobe', lga: 'Damaturu', display: 'Damaturu' },
  { pattern: /\bjigawa\s+state\b|\bdutse\b/i, state: 'Jigawa', lga: 'Dutse', display: 'Dutse' },
  { pattern: /\bkebbi\s+state\b|\bbirnin\s+kebbi\b/i, state: 'Kebbi', lga: 'Birnin Kebbi', display: 'Birnin Kebbi' },
  { pattern: /\bzamfara\s+state\b|\bgusau\b/i, state: 'Zamfara', lga: 'Gusau', display: 'Gusau' },
];

export function normalizeStateName(rawRegion: string): string | null {
  const cleaned = rawRegion.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  if (REGION_ALIASES[cleaned]) return REGION_ALIASES[cleaned];
  const direct = STATE_BY_LOWER.get(cleaned);
  return direct ? direct.name : null;
}

function defaultLgaForState(stateName: string): { lga: string; capital: string } {
  const info = STATE_BY_LOWER.get(stateName.toLowerCase());
  if (!info) return { lga: '', capital: stateName };
  // Prefer the capital city's primary LGA
  const capLower = info.capital.toLowerCase();
  const matchingLga =
    info.lgas.find((l) => l.toLowerCase() === capLower) ??
    info.lgas.find((l) => l.toLowerCase().startsWith(capLower)) ??
    info.lgas[0] ??
    info.capital;
  return { lga: matchingLga, capital: info.capital };
}

function findMatchingLgaInState(stateName: string, localityLower: string): string | null {
  const info = STATE_BY_LOWER.get(stateName.toLowerCase());
  if (!info || !localityLower) return null;
  for (const lga of info.lgas) {
    const l = lga.toLowerCase();
    if (l === localityLower || l.replace(/[-/]/g, ' ') === localityLower.replace(/[-/]/g, ' ')) {
      return lga;
    }
  }
  return null;
}

export function resolveNigerianLocation(
  regionRaw: string,
  localityRaw: string,
  nameRaw: string,
  websiteText?: string,
): ResolvedNigeriaLocation | null {
  const regionState = normalizeStateName(regionRaw);
  const locClean = localityRaw.trim().toLowerCase().replace(/\s+/g, ' ');

  // 1. Check if locality matches a well-known unambiguous Nigerian hub
  if (locClean && MAJOR_LOCALITY_MAP[locClean]) {
    const hub = MAJOR_LOCALITY_MAP[locClean];
    // Handle corrupted region mismatches like `lekki, ondo`, `wuse, benue`, `ota, kogi`
    const corrected = Boolean(regionState && regionState !== hub.state);
    return {
      state: hub.state,
      lga: hub.lga,
      locality: hub.display,
      correctedFromMismatch: corrected,
      inferredFromWebsite: false,
    };
  }

  // 2. If region is valid, match locality against that state's LGAs or default to its capital LGA
  if (regionState) {
    const matchedLga = findMatchingLgaInState(regionState, locClean);
    if (matchedLga) {
      return {
        state: regionState,
        lga: matchedLga,
        locality: matchedLga,
        correctedFromMismatch: false,
        inferredFromWebsite: false,
      };
    }
    if (!locClean && nameRaw) {
      for (const rule of WEBSITE_CITY_PATTERNS) {
        if (rule.state === regionState && rule.pattern.test(nameRaw)) {
          return {
            state: regionState,
            lga: rule.lga,
            locality: rule.display,
            correctedFromMismatch: false,
            inferredFromWebsite: false,
          };
        }
      }
    }
    const def = defaultLgaForState(regionState);
    const displayLoc = localityRaw.trim()
      ? toBasicTitleCase(localityRaw.trim())
      : def.capital;
    return {
      state: regionState,
      lga: def.lga,
      locality: displayLoc,
      correctedFromMismatch: false,
      inferredFromWebsite: false,
    };
  }

  // 3. No valid region in CSV; check if locality matches an LGA or state name directly
  if (locClean) {
    const stateFromLoc = normalizeStateName(locClean);
    if (stateFromLoc) {
      const def = defaultLgaForState(stateFromLoc);
      return {
        state: stateFromLoc,
        lga: def.lga,
        locality: def.capital,
        correctedFromMismatch: false,
        inferredFromWebsite: false,
      };
    }
    const lgaHit = LGA_TO_STATE.get(locClean);
    if (lgaHit) {
      return {
        state: lgaHit.state,
        lga: lgaHit.lga,
        locality: lgaHit.lga,
        correctedFromMismatch: false,
        inferredFromWebsite: false,
      };
    }
  }

  // 4. Check explicit Nigerian city/state in business name or verified website text
  const combinedHint = `${nameRaw} ${websiteText ?? ''}`;
  for (const rule of WEBSITE_CITY_PATTERNS) {
    if (rule.pattern.test(combinedHint)) {
      return {
        state: rule.state,
        lga: rule.lga,
        locality: rule.display,
        correctedFromMismatch: false,
        inferredFromWebsite: true,
      };
    }
  }

  return null;
}

// -----------------------------------------------------------------------------
// 5. Category Mapping (all 126 CSV industries -> 11 canonical NaijaPages categories)
// -----------------------------------------------------------------------------

const INDUSTRY_TO_CATEGORY: Record<string, string> = {
  // Tech
  'information technology and services': 'Tech',
  'computer software': 'Tech',
  'internet': 'Tech',
  'telecommunications': 'Tech',
  'computer & network security': 'Tech',
  'computer games': 'Tech',
  'computer hardware': 'Tech',
  'computer networking': 'Tech',
  'information services': 'Tech',
  'online media': 'Tech',
  'electrical/electronic manufacturing': 'Tech',
  'consumer electronics': 'Tech',
  'animation': 'Tech',
  'industrial automation': 'Tech',
  'biotechnology': 'Tech',

  // Finance
  'financial services': 'Finance',
  'investment management': 'Finance',
  'accounting': 'Finance',
  'insurance': 'Finance',
  'banking': 'Finance',
  'capital markets': 'Finance',
  'venture capital & private equity': 'Finance',
  'investment banking': 'Finance',

  // Health
  'mental health care': 'Health',
  'hospital & health care': 'Health',
  'health, wellness and fitness': 'Health',
  'medical practice': 'Health',
  'pharmaceuticals': 'Health',
  'medical devices': 'Health',
  'alternative medicine': 'Health',

  // Food
  'restaurants': 'Food',
  'food production': 'Food',
  'food & beverages': 'Food',
  'farming': 'Food',
  'ranching': 'Food',
  'wine and spirits': 'Food',

  // Hotels
  'hospitality': 'Hotels',
  'leisure, travel & tourism': 'Hotels',

  // Retail
  'retail': 'Retail',
  'apparel & fashion': 'Retail',
  'wholesale': 'Retail',
  'consumer goods': 'Retail',
  'supermarkets': 'Retail',
  'luxury goods & jewelry': 'Retail',
  'sporting goods': 'Retail',
  'furniture': 'Retail',
  'business supplies and equipment': 'Retail',

  // Beauty
  'cosmetics': 'Beauty',

  // Education
  'higher education': 'Education',
  'professional training & coaching': 'Education',
  'education management': 'Education',
  'e-learning': 'Education',
  'primary/secondary education': 'Education',
  'libraries': 'Education',
  'research': 'Education',
  'museums and institutions': 'Education',

  // Auto & Transport
  'automotive': 'Auto',
  'logistics and supply chain': 'Auto',
  'transportation/trucking/railroad': 'Auto',
  'airlines/aviation': 'Auto',
  'aviation & aerospace': 'Auto',
  'maritime': 'Auto',
  'package/freight delivery': 'Auto',

  // Artisans & Construction / Trades
  'construction': 'Artisans',
  'building materials': 'Artisans',
  'civil engineering': 'Artisans',
  'mechanical or industrial engineering': 'Artisans',
  'facilities services': 'Artisans',
  'printing': 'Artisans',
  'machinery': 'Artisans',
  'plastics': 'Artisans',
  'chemicals': 'Artisans',
  'mining & metals': 'Artisans',

  // Services (default for professional/business/media/legal/real-estate services)
  'real estate': 'Services',
  'commercial real estate': 'Services',
  'media production': 'Services',
  'non-profit organization management': 'Services',
  'consumer services': 'Services',
  'marketing and advertising': 'Services',
  'law practice': 'Services',
  'writing and editing': 'Services',
  'legal services': 'Services',
  'environmental services': 'Services',
  'events services': 'Services',
  'architecture & planning': 'Services',
  'government administration': 'Services',
  'graphic design': 'Services',
  'staffing and recruiting': 'Services',
  'international trade and development': 'Services',
  'human resources': 'Services',
  'management consulting': 'Services',
  'renewables & environment': 'Services',
  'oil & energy': 'Services',
  'photography': 'Services',
  'security and investigations': 'Services',
  'design': 'Services',
  'civic & social organization': 'Services',
  'entertainment': 'Services',
  'think tanks': 'Services',
  'utilities': 'Services',
  'broadcast media': 'Services',
  'publishing': 'Services',
  'public relations and communications': 'Services',
  'alternative dispute resolution': 'Services',
  'market research': 'Services',
  'individual & family services': 'Services',
  'outsourcing/offshoring': 'Services',
  'public safety': 'Services',
  'international affairs': 'Services',
  'fund-raising': 'Services',
  'sports': 'Services',
  'translation and localization': 'Services',
  'performing arts': 'Services',
  'program development': 'Services',
  'executive office': 'Services',
  'public policy': 'Services',
  'import and export': 'Services',
  'music': 'Services',
  'motion pictures and film': 'Services',
  'government relations': 'Services',
  'philanthropy': 'Services',
  'newspapers': 'Services',
  'law enforcement': 'Services',
  'defense & space': 'Services',
};

const KEYWORD_CATEGORY_RULES: Array<{ pattern: RegExp; category: string }> = [
  { pattern: /\b(?:fintech|microfinance|bank|banking|credit|loan|insurtech|insurance|wealth|capital|asset management|payment|paystack|wallet|remittance|savings|mortgage|accounting|tax|audit|finance|financial)\b/i, category: 'Finance' },
  { pattern: /\b(?:hospital|clinic|medical|health|healthcare|healthtech|pharma|pharmacy|pharmaceutical|dental|diagnostic|laboratory|diagnostics|wellness|therapy|telemedicine|optometry|fertility)\b/i, category: 'Health' },
  { pattern: /\b(?:hotel|resort|suites?|lodge|apartments?|shortlet|hospitality|travel|tours?|vacation|airlines?)\b/i, category: 'Hotels' },
  { pattern: /\b(?:restaurant|kitchen|bistro|grill|cafe|bakery|catering|foods?|agritech|agro|agriculture|farms?|poultry|livestock|beverages?|drinks?|eatery|chop|suya)\b/i, category: 'Food' },
  { pattern: /\b(?:school|academy|college|university|institute|learning|edtech|training|tutoring|bootcamp|montessori|polytechnic|education)\b/i, category: 'Education' },
  { pattern: /\b(?:beauty|skincare|cosmetics?|salon|spa|makeup|barber|hair|aesthetics|perfume|fragrance)\b/i, category: 'Beauty' },
  { pattern: /\b(?:auto|motors?|automobile|automotive|logistics|freight|delivery|dispatch|courier|transport|fleet|haulage|shipping|mobility|cargo|truck)\b/i, category: 'Auto' },
  { pattern: /\b(?:software|tech|technologies|technology|digital|cloud|cybersecurity|saas|apps?|ai\b|data|analytics|web\s+design|coding|developer|robotics|telecom|isp|hosting|systems?)\b/i, category: 'Tech' },
  { pattern: /\b(?:shop|store|mall|supermarket|mart|boutique|fashion|clothing|apparel|wears?|footwear|jewelry|jewellery|ecommerce|e-commerce|marketplace|wholesale|retail|electronics|gadgets)\b/i, category: 'Retail' },
  { pattern: /\b(?:construction|builders?|engineering|solar|inverter|plumbing|electrical|carpentry|furniture|interiors?|renovation|roofing|welding|printing|packaging|manufacturing|repairs?)\b/i, category: 'Artisans' },
];

export function mapBusinessCategory(
  industryRaw: string,
  nameRaw: string,
  websiteTitle = '',
  websiteDesc = '',
): string {
  const ind = industryRaw.trim().toLowerCase();
  if (ind && INDUSTRY_TO_CATEGORY[ind]) {
    // Refine generic 'government administration' mis-tags using name + website keywords
    if (ind !== 'government administration') {
      return INDUSTRY_TO_CATEGORY[ind];
    }
  }

  const context = `${nameRaw} ${websiteTitle} ${websiteDesc}`;
  for (const rule of KEYWORD_CATEGORY_RULES) {
    if (rule.pattern.test(context)) {
      return rule.category;
    }
  }

  return 'Services';
}

// -----------------------------------------------------------------------------
// 6. Live Website HTML Authenticity & Enrichment Analysis
// -----------------------------------------------------------------------------

const PARKED_OR_ERROR_HOST_PATTERNS: RegExp[] = [
  /(?:^|\.)sedoparking\.com$/i,
  /(?:^|\.)hugedomains\.com$/i,
  /(?:^|\.)dan\.com$/i,
  /(?:^|\.)afternic\.com$/i,
  /(?:^|\.)bodis\.com$/i,
  /(?:^|\.)parkingcrew\.net$/i,
  /(?:^|\.)sav\.com$/i,
  /(?:^|\.)domainmarket\.com$/i,
  /(?:^|\.)buydomains\.com$/i,
  /(?:^|\.)above\.com$/i,
  /(?:^|\.)undeveloped\.com$/i,
  /(?:^|\.)godaddy\.com$/i,
  /(?:^|\.)namecheap\.com$/i,
  /(?:^|\.)dynadot\.com$/i,
  /(?:^|\.)porkbun\.com$/i,
  /(?:^|\.)squarespace\.com$/i,
  /(?:^|\.)wix\.com$/i,
  /(?:^|\.)domainagents\.com$/i,
  /(?:^|\.)spaceship\.com$/i,
  /(?:^|\.)atom\.com$/i,
  /(?:^|\.)squadhelp\.com$/i,
];

const PARKED_OR_SUSPENDED_TEXT_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b(?:this\s+domain\s+(?:is\s+for\s+sale|may\s+be\s+for\s+sale|has\s+expired|was\s+recently\s+registered)|buy\s+this\s+domain|domain\s+is\s+available\s+for\s+(?:sale|purchase)|inquire\s+about\s+this\s+domain|make\s+an\s+offer\s+on\s+this\s+domain|get\s+this\s+domain)\b/i, reason: 'parked_or_for_sale_domain' },
  { pattern: /\b(?:sedo\s+domain\s+parking|parked\s+free,\s+courtesy|parkingcrew|afternic|hugedomains|dan\.com\s+domain|domain\s+parking)\b/i, reason: 'parked_or_for_sale_domain' },
  { pattern: /\b(?:account\s+suspended|this\s+account\s+has\s+been\s+suspended|website\s+suspended|cgi-sys\/suspendedpage|domain\s+expired|renew\s+your\s+domain)\b/i, reason: 'suspended_or_expired_hosting' },
  { pattern: /\b(?:apache2?\s+(?:ubuntu|debian)\s+default\s+page|welcome\s+to\s+nginx|default\s+web\s+site\s+page|great\s+success\s*!\s*apache|plesk\s+obsidian|cpanel\s+default|directadmin\s+default|litespeed\s+web\s+server\s+default|test\s+page\s+for\s+the\s+nginx)\b/i, reason: 'default_server_page' },
  { pattern: /\b(?:page\s+not\s+found|404\s+not\s+found|site\s+not\s+found|there\s+isn'?t\s+a\s+github\s+pages\s+site\s+here|deployment_not_found|error\s+1016|origin\s+dns\s+error|host\s+error|502\s+bad\s+gateway|503\s+service\s+unavailable)\b/i, reason: 'website_error_page' },
  { pattern: /\b(?:just\s+a\s+moment\.\.\.|attention\s+required!\s*\|\s*cloudflare|checking\s+your\s+browser\s+before\s+accessing|enable\s+javascript\s+and\s+cookies\s+to\s+continue)\b/i, reason: 'bot_challenge_unverifiable' },
  { pattern: /\b(?:permanently\s+closed|ceased\s+operations|no\s+longer\s+in\s+business)\b/i, reason: 'business_closed_notice' },
];

const HIJACKED_SPAM_PATTERNS: RegExp[] = [
  /\b(?:slot\s*gacor|judi\s*online|togel|sbobet|pragmatic\s*play|maxwin|rtp\s*live|situs\s*judi|daftar\s*slot|bandar\s*togel|poker\s*online|bonus\s*new\s*member|slot\s*88|gacor\s*hari\s*ini|link\s*alternatif\s*slot)\b/i,
  /\b(?:pornhub|xnxx|xvideos|onlyfans\s+leaks|escort\s+girls?|buy\s+viagra|cheap\s+cialis|online\s+casino\s+bonus)\b/i,
];

const GENERIC_NAME_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'ltd', 'limited', 'plc', 'inc', 'llc', 'llp',
  'nigeria', 'nig', 'nigerian', 'africa', 'african', 'west', 'global', 'international', 'intl',
  'services', 'service', 'solutions', 'solution', 'ventures', 'venture', 'enterprises', 'enterprise',
  'company', 'group', 'holdings', 'corp', 'corporation', 'consulting', 'consult', 'consultants',
  'agency', 'studio', 'studios', 'hub', 'labs', 'lab', 'network', 'networks', 'systems', 'system',
  'technologies', 'technology', 'tech', 'digital', 'media', 'creative', 'creatives', 'partners',
  'associates', 'capital', 'investment', 'investments', 'properties', 'property', 'homes', 'realty',
  'logistics', 'foods', 'farms', 'health', 'care', 'clinic', 'hospital', 'academy', 'school',
  'foundation', 'initiative', 'center', 'centre', 'institute', 'world', 'plus', 'pro', 'online',
  'store', 'shop', 'market', 'concept', 'concepts', 'resources', 'integrated', 'multipurpose',
  'general', 'trading', 'trade', 'industries', 'industrial', 'engineering', 'construction',
  'lagos', 'abuja', 'ibadan', 'kano', 'enugu', 'uyo', 'warri', 'jos',
]);

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaContent(html: string, attrName: 'name' | 'property', attrValue: string): string {
  const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(
    `<meta[^>]*${attrName}\\s*=\\s*["']${escaped}["'][^>]*content\\s*=\\s*["']([^"']{1,600})["'][^>]*>`,
    'i',
  );
  const m1 = re1.exec(html);
  if (m1?.[1]) return decodeHtmlEntities(m1[1]);

  const re2 = new RegExp(
    `<meta[^>]*content\\s*=\\s*["']([^"']{1,600})["'][^>]*${attrName}\\s*=\\s*["']${escaped}["'][^>]*>`,
    'i',
  );
  const m2 = re2.exec(html);
  return m2?.[1] ? decodeHtmlEntities(m2[1]) : '';
}

function extractTagText(html: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]{1,400}?)<\\/${tag}>`, 'i');
  const m = re.exec(html);
  if (!m?.[1]) return '';
  return decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ' '));
}

function extractVisibleText(html: string, maxLen = 6000): string {
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(stripped).slice(0, maxLen);
}

function tokenizeBrand(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function extractPublicEmail(text: string, host: string): string | undefined {
  const matches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,10}/g) ?? [];
  const rootHost = host.replace(/^www\./, '').toLowerCase();
  let fallback: string | undefined;
  for (const m of matches) {
    const email = m.toLowerCase();
    if (
      email.includes('example.') ||
      email.includes('sentry.') ||
      email.includes('wixpress.') ||
      email.includes('wordpress.') ||
      email.includes('cloudflare.') ||
      email.includes('schema.org') ||
      email.endsWith('.png') ||
      email.endsWith('.jpg') ||
      email.endsWith('.svg') ||
      email.endsWith('.webp') ||
      email.startsWith('noreply@') ||
      email.startsWith('no-reply@')
    ) {
      continue;
    }
    const domain = email.split('@')[1];
    if (domain === rootHost || domain.endsWith(`.${rootHost}`)) {
      return email;
    }
    if (!fallback && /^(?:info|contact|hello|support|sales|enquiries|inquiries|admin|office)@/.test(email)) {
      fallback = email;
    }
  }
  return fallback;
}

function extractVerifiedNigeriaPhone(text: string): string | undefined {
  const matches = text.match(/(?:\+?234|0)[\s\-().]*(?:\d[\s\-().]*){9,11}/g) ?? [];
  for (const raw of matches) {
    const norm = normalizeNigerianPhone(raw);
    if (norm && norm.kind === 'mobile') return norm.formatted;
  }
  return undefined;
}

export interface DnsRecordsInput {
  host: string;
  a: string[];
  mx: Array<{ exchange: string; priority: number }>;
  ns: string[];
  txt: string[];
}

export interface DnsVerificationResult {
  verified: boolean;
  reason: string;
  hasEnterpriseMail: boolean;
  hasSpfOrOrgTxt: boolean;
  mailProvider?: string;
}

const KNOWN_PARKING_IPV4_EXACT = new Set([
  '15.197.142.173',
  '3.33.152.147',
  '15.197.148.33',
  '3.33.130.190',
  '34.102.136.180',
  '13.248.169.48',
  '76.223.54.146',
  '76.223.105.230',
  '3.33.251.168',
  '15.197.225.128',
  '3.64.163.50',
  '34.111.179.208',
  '52.71.57.184',
  '54.161.222.85',
  '199.59.243.225',
  '199.59.243.226',
  '199.59.243.227',
  '199.59.243.228',
  '34.202.63.170',
  '35.186.238.101',
  '52.128.23.153',
  '185.53.178.50',
  '185.53.178.51',
  '185.53.178.52',
  '185.53.178.53',
  '185.53.178.54',
]);

const KNOWN_PARKING_IPV4_PREFIXES = [
  /^185\.53\.17[789]\./,
  /^64\.190\.63\./,
  /^91\.195\.24[01]\./,
  /^198\.54\.117\./,
  /^162\.255\.119\./,
  /^192\.64\.119\./,
  /^103\.224\.(?:182|212)\./,
  /^50\.63\.202\./,
  /^184\.168\.131\./,
  /^208\.91\.197\./,
  /^199\.59\.243\./,
];

const PARKED_NS_PATTERN =
  /(?:sedoparking|bodis|parkingcrew|afternic|dan\.com|hugedomains|cashparking|above\.com|dsredirection|namebrightdns|rookdns|ztomy|fastpark|voodoo\.com|gname(?:-dns)?\.|pendingrenewaldeletion|expiration|suspended|dropcatch|buydomains|domainmarket|chookdns|ndsplitter|uniregistrymarket|parklogic|fabulous\.com|sav\.com|domaincontrol-expired|verify\.namecheap|expired\.|parking\.)/i;

const PARKED_MX_PATTERN =
  /(?:above\.com|h-email\.net|dan\.com|nickstel|b-io\.co|parklogic|parking|sedoparking|bodis|afternic|hugedomains|eforward\d*\.registrar-servers\.com)/i;

const ENTERPRISE_MX_PATTERN =
  /(?:google\.com|googlemail\.com|mail\.protection\.outlook\.com|zoho\.com|zoho\.eu|zoho\.in|protonmail\.ch|titan\.email|mimecast\.com|pphosted\.com|cloudflare\.net|privateemail\.com|emailsrvr\.com|migadu\.com|fastmail\.com|messagingengine\.com|amazonses\.com|yandex\.net|secureserver\.net|jellyfish\.systems|hostinger\.com|mxroute\.com|mailgun\.org|sendgrid\.net|improvmx\.com|forwardemail\.net)/i;

const ORG_TXT_PROOF_PATTERN =
  /(?:v=spf1|google-site-verification=|ms=|zoho-verification=|facebook-domain-verification=|apple-domain-verification=|atlassian-domain-verification=|brevo-code:|docusign=|v=dmarc1)/i;

export function doesDomainMatchBusinessBrand(
  host: string,
  businessName: string,
  businessSlug: string,
): boolean {
  const sld = host.toLowerCase().replace(/^www\./, '').split('.')[0]?.replace(/[^a-z0-9]/g, '') ?? '';
  if (sld.length < 2) return false;

  const compactName = businessName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const compactSlug = businessSlug.toLowerCase().replace(/[^a-z0-9]/g, '');

  // Exact or prefix/substring alignment
  if (
    compactName.includes(sld) ||
    sld.includes(compactName) ||
    (compactSlug.length >= 3 && (compactSlug.includes(sld) || sld.includes(compactSlug)))
  ) {
    return true;
  }

  // Acronym alignment (e.g. "National Business Hub" -> "nbh" in "nbhng")
  const allTokens = tokenizeBrand(businessName);
  const acronym = allTokens.length >= 2 ? allTokens.map((t) => t[0]).join('') : '';
  if (acronym.length >= 3 && (sld === acronym || sld.startsWith(acronym) || sld.endsWith(acronym))) {
    return true;
  }

  // Distinctive brand token alignment (e.g. "Paystack Payments Ltd" -> "paystack" in "paystackhq.com")
  const distinctive = allTokens.filter((t) => t.length >= 3 && !GENERIC_NAME_STOPWORDS.has(t));
  const checkTokens = distinctive.length > 0 ? distinctive : allTokens.filter((t) => t.length >= 3);
  for (const tok of checkTokens) {
    if (sld.includes(tok)) return true;
  }

  // First 4+ chars prefix match between first distinctive word and domain SLD (e.g. "flutterwave" / "flw")
  if (checkTokens[0] && checkTokens[0].length >= 4 && sld.startsWith(checkTokens[0].slice(0, 4))) {
    return true;
  }

  return false;
}

export function analyzeDnsVerification(
  records: DnsRecordsInput,
  businessName: string,
  businessSlug: string,
): DnsVerificationResult {
  const activeMx = (records.mx ?? []).filter(
    (m) => m.exchange && m.exchange !== '.' && !PARKED_MX_PATTERN.test(m.exchange),
  );
  const hasA = Boolean(records.a && records.a.length > 0);
  if (!hasA && activeMx.length === 0) {
    return {
      verified: false,
      reason: 'domain_dns_failed',
      hasEnterpriseMail: false,
      hasSpfOrOrgTxt: false,
    };
  }

  // 1. Check for known parking / auction / expired IP addresses
  for (const ip of records.a) {
    if (KNOWN_PARKING_IPV4_EXACT.has(ip) || KNOWN_PARKING_IPV4_PREFIXES.some((re) => re.test(ip))) {
      return {
        verified: false,
        reason: 'dns_parked_or_for_sale_ip',
        hasEnterpriseMail: false,
        hasSpfOrOrgTxt: false,
      };
    }
  }

  // 2. Check for known parking / auction / expired nameservers
  for (const ns of records.ns) {
    if (PARKED_NS_PATTERN.test(ns)) {
      return {
        verified: false,
        reason: 'dns_parked_or_expired_ns',
        hasEnterpriseMail: false,
        hasSpfOrOrgTxt: false,
      };
    }
  }

  const txtJoined = (records.txt ?? []).join(' ');
  const hasSpfOrOrgTxt = ORG_TXT_PROOF_PATTERN.test(txtJoined);
  const enterpriseMx = activeMx.find((m) => ENTERPRISE_MX_PATTERN.test(m.exchange));
  const hasEnterpriseMail = Boolean(enterpriseMx);
  const brandMatched = doesDomainMatchBusinessBrand(records.host, businessName, businessSlug);

  // Single-signal DNS verification: any live, non-parked domain (active A record or active MX)
  // is verifiable without requiring MX + SPF + brand-substring simultaneously.
  const reason =
    activeMx.length > 0 && (hasSpfOrOrgTxt || hasEnterpriseMail) && brandMatched
      ? 'verified_active_domain_infrastructure'
      : 'verified_live_domain_dns';

  return {
    verified: true,
    reason,
    hasEnterpriseMail,
    hasSpfOrOrgTxt,
    mailProvider: enterpriseMx?.exchange ?? activeMx[0]?.exchange,
  };
}

function countNigeriaSignals(host: string, text: string): number {
  let score = 0;
  if (/\.ng$/i.test(host)) score += 3;
  if (/\bnigeria\b|\bnigerian\b/i.test(text)) score += 2;
  if (/\+234|\b234[\s-]?(?:70|80|81|90|91)/i.test(text)) score += 2;
  if (/₦|\bngn\b|\bnaira\b/i.test(text)) score += 2;
  if (/\b(?:lagos|abuja|port\s+harcourt|ibadan|enugu|kano|kaduna|lekki|ikeja|victoria\s+island|ikoyi|wuse|maitama|garki|benin\s+city|uyo|calabar|warri|asaba|owerri|ilorin|abeokuta|akure|osogbo|fct)\b/i.test(text)) {
    score += 2;
  }
  if (/\b(?:rc\s*\d{5,8}|cac\b|corporate\s+affairs\s+commission)\b/i.test(text)) score += 1;
  return score;
}

export function analyzeLiveWebsiteHtml(params: {
  host: string;
  finalUrl: string;
  status: number;
  html: string;
  businessName: string;
  businessSlug: string;
}): WebsiteVerificationResult {
  const finalHost = (() => {
    try {
      return new URL(params.finalUrl).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return params.host.toLowerCase().replace(/^www\./, '');
    }
  })();

  const baseFail = (reason: string): WebsiteVerificationResult => ({
    verified: false,
    reason,
    finalUrl: params.finalUrl,
    finalHost,
    nigeriaSignals: 0,
    brandMatched: false,
    visibleTextSample: '',
  });

  if (params.status < 200 || params.status >= 400) {
    return baseFail(`http_status_${params.status}`);
  }

  for (const re of PARKED_OR_ERROR_HOST_PATTERNS) {
    if (re.test(finalHost)) {
      return baseFail('redirected_to_parked_or_platform_host');
    }
  }

  // Reject redirects to social platforms / login walls
  if (matchesPlatformHost(finalHost)) {
    return baseFail('redirected_to_social_or_free_platform');
  }

  const html = params.html || '';
  if (html.trim().length < 120) {
    return baseFail('empty_or_minimal_html');
  }

  const title = extractTagText(html, 'title');
  const ogTitle = extractMetaContent(html, 'property', 'og:title');
  const siteName = extractMetaContent(html, 'property', 'og:site_name');
  const metaDesc = extractMetaContent(html, 'name', 'description');
  const ogDesc = extractMetaContent(html, 'property', 'og:description');
  const h1 = extractTagText(html, 'h1');
  const visible = extractVisibleText(html, 7000);

  const headerText = [title, ogTitle, siteName, h1].filter(Boolean).join(' | ');
  const fullText = [headerText, metaDesc, ogDesc, visible].filter(Boolean).join(' ');

  if (visible.length < 40 && !title && !metaDesc) {
    return baseFail('empty_visible_content');
  }

  // Check for parked / suspended / error / bot-challenge pages
  const checkSlice = `${headerText} ${metaDesc} ${visible.slice(0, 1800)}`;
  for (const rule of PARKED_OR_SUSPENDED_TEXT_PATTERNS) {
    if (rule.pattern.test(checkSlice)) {
      return baseFail(rule.reason);
    }
  }

  // Detect under-construction / coming-soon stub sites with almost no real content
  if (
    visible.length < 450 &&
    /\b(?:coming\s+soon|under\s+construction|website\s+is\s+coming|launching\s+soon|site\s+is\s+currently\s+under\s+maintenance|hello\s+world!\s+welcome\s+to\s+wordpress)\b/i.test(
      checkSlice,
    )
  ) {
    return baseFail('coming_soon_or_stub_site');
  }

  // Check for hijacked gambling / adult spam
  for (const re of HIJACKED_SPAM_PATTERNS) {
    if (re.test(fullText)) {
      return baseFail('hijacked_spam_or_gambling');
    }
  }

  // Detect expired domains hijacked by CJK / Cyrillic / Arabic spam when business name is Latin
  const nonLatinChars = (headerText.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0400-\u04ff]/g) ?? []).length;
  if (nonLatinChars >= 4) {
    return baseFail('hijacked_foreign_language_domain');
  }

  // Brand / Identity alignment check
  const allTokens = tokenizeBrand(params.businessName);
  const distinctiveTokens = allTokens.filter((t) => t.length >= 3 && !GENERIC_NAME_STOPWORDS.has(t));
  const targetTokens = distinctiveTokens.length > 0 ? distinctiveTokens : allTokens;
  const fullLower = fullText.toLowerCase();
  const compactFull = fullLower.replace(/[^a-z0-9]/g, '');
  const compactName = params.businessName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const compactSlug = params.businessSlug.toLowerCase().replace(/[^a-z0-9]/g, '');
  const hostSld = params.host.toLowerCase().replace(/^www\./, '').split('.')[0] ?? '';

  let matchedTokenCount = 0;
  for (const tok of targetTokens) {
    if (fullLower.includes(tok)) matchedTokenCount += 1;
  }

  // Also check initials/acronym (e.g. "National Health Insurance" -> "nhi")
  const acronym = allTokens.length >= 2 ? allTokens.map((t) => t[0]).join('') : '';
  const acronymMatched =
    acronym.length >= 3 && new RegExp(`\\b${acronym}\\b`, 'i').test(headerText);

  const exactCompactMatch =
    (compactName.length >= 4 && compactFull.includes(compactName)) ||
    (compactSlug.length >= 4 && compactFull.includes(compactSlug));

  const domainBrandMatch = hostSld.length >= 4 && fullLower.includes(hostSld);

  const brandMatched =
    exactCompactMatch ||
    acronymMatched ||
    (targetTokens.length === 1 && matchedTokenCount === 1) ||
    (targetTokens.length >= 2 && matchedTokenCount / targetTokens.length >= 0.5) ||
    (matchedTokenCount >= 1 && domainBrandMatch);

  const nigeriaSignals = countNigeriaSignals(finalHost, fullText);

  // Require brand match to confirm this live site actually belongs to the business!
  // For `.ng` domains, if domain matches the business name/slug and page is live with Nigerian signals, allow match.
  const hostMatchesName =
    hostSld.length >= 4 &&
    (compactName.includes(hostSld) || hostSld.includes(compactName.slice(0, Math.min(compactName.length, 8))));

  if (!brandMatched && !(finalHost.endsWith('.ng') && hostMatchesName && nigeriaSignals >= 3)) {
    return {
      verified: false,
      reason: 'brand_mismatch_on_live_site',
      finalUrl: params.finalUrl,
      finalHost,
      title: title || ogTitle || undefined,
      nigeriaSignals,
      brandMatched: false,
      visibleTextSample: visible.slice(0, 300),
    };
  }

  // Pick clean factual description from meta description / og:description
  const rawDesc = (metaDesc || ogDesc || '').trim();
  const cleanDesc =
    rawDesc.length >= 25 &&
    rawDesc.length <= 500 &&
    !/^(?:home|welcome|index|untitled|wordpress|just another wordpress site)$/i.test(rawDesc)
      ? rawDesc
      : undefined;

  const phone = extractVerifiedNigeriaPhone(visible);
  const email = extractPublicEmail(visible, finalHost);

  const hoursMatch =
    /(?:open(?:ing)?\s+hours?|business\s+hours?|mon(?:day)?\s*[-–]\s*(?:fri|sat|sun)[a-z]*)\s*[:\-]?\s*([0-9]{1,2}(?::[0-9]{2})?\s*(?:am|pm)\s*[-–to]+\s*[0-9]{1,2}(?::[0-9]{2})?\s*(?:am|pm))/i.exec(
      visible,
    );
  const openingHours = hoursMatch ? hoursMatch[0].replace(/\s+/g, ' ').trim().slice(0, 110) : undefined;

  return {
    verified: true,
    reason: 'verified_live_website',
    finalUrl: params.finalUrl,
    finalHost,
    title: title || ogTitle || undefined,
    siteName: siteName || undefined,
    description: cleanDesc,
    phone,
    email,
    openingHours,
    nigeriaSignals,
    brandMatched: true,
    visibleTextSample: visible.slice(0, 2500),
  };
}

// -----------------------------------------------------------------------------
// 7. Display Name Formatting, Deduplication & SQL Generation
// -----------------------------------------------------------------------------

const UPPERCASE_TOKENS = new Set([
  'llc', 'plc', 'lp', 'llp', 'ng', 'fct', 'uk', 'us', 'usa', 'it', 'ai', 'hr', 'pr', 'tv', 'fm',
  'ngo', 'hmo', 'mfb', 'pfa', 'ict', 'erp', 'crm', 'b2b', 'b2c', 'fx', 'ev', '3d', '24/7',
  'uba', 'gtb', 'gtco', 'fcmb', 'mtn', 'dhl', 'kpmg', 'pwc', 'ey',
]);

const LOWERCASE_CONNECTORS = new Set(['of', 'and', 'the', 'for', 'in', 'on', 'at', 'by', 'to', 'a', 'an']);

export function toBasicTitleCase(input: string): string {
  const words = input.trim().replace(/\s+/g, ' ').split(' ');
  return words
    .map((word, idx) => {
      if (!word) return '';
      const stripped = word.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
      if (stripped === 'ltd') return word.replace(/ltd/i, 'Ltd');
      if (stripped === 'inc') return word.replace(/inc/i, 'Inc');
      if (stripped === 'nig') return word.replace(/nig/i, 'Nig');
      if (stripped === 'intl' || stripped === "int'l" || stripped === 'int’l') {
        return word.replace(/int['’]?l/i, "Int'l");
      }
      if (UPPERCASE_TOKENS.has(stripped)) {
        return word.toUpperCase();
      }
      if (idx > 0 && LOWERCASE_CONNECTORS.has(stripped)) {
        return word.toLowerCase();
      }
      // Title-case hyphenated words too (e.g. "ado-ekiti" -> "Ado-Ekiti")
      return word
        .split('-')
        .map((part) => (part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : ''))
        .join('-');
    })
    .join(' ');
}

export function formatBusinessDisplayName(rawName: string, siteBrandHint?: string): string {
  const cleanRaw = rawName.trim().replace(/\s+/g, ' ');
  if (siteBrandHint) {
    const cleanHint = siteBrandHint.trim().replace(/\s+/g, ' ');
    if (
      cleanHint.length >= 2 &&
      cleanHint.length <= 100 &&
      cleanHint.toLowerCase() === cleanRaw.toLowerCase()
    ) {
      return cleanHint;
    }
  }
  // If CSV name already has deliberate mixed case (not all-lower and not all-upper), preserve it
  const hasLower = /[a-z]/.test(cleanRaw);
  const hasUpper = /[A-Z]/.test(cleanRaw);
  if (hasLower && hasUpper) return cleanRaw;
  return toBasicTitleCase(cleanRaw);
}

export function buildVerifiedBusinessId(csvId: string, canonicalHost: string, rowNumber: number): string {
  const slug = (csvId || canonicalHost)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `ngb_${slug || `row-${rowNumber}`}`;
}

export function buildFactualTags(industryRaw: string, locality: string, state: string, sizeRaw: string): string[] {
  const tags: string[] = [];
  const pushTag = (v: string) => {
    const clean = v.trim();
    if (!clean || clean.length > 36) return;
    if (!tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      tags.push(clean);
    }
  };
  if (industryRaw) pushTag(toBasicTitleCase(industryRaw));
  if (locality && locality.toLowerCase() !== state.toLowerCase()) pushTag(locality);
  if (state) pushTag(state === 'FCT' ? 'Abuja' : state);
  if (sizeRaw && /^\d/.test(sizeRaw)) pushTag(`${sizeRaw} staff`);
  return tags.slice(0, 4);
}

export interface ExistingDirectoryKeys {
  ids: Set<string>;
  hosts: Set<string>;
  nameStates: Set<string>;
}

export function canonicalKeyFromWebsiteUrl(rawUrl: string): string | null {
  const dom = extractBusinessDomain(rawUrl);
  if (dom.kind === 'own_domain' && dom.host) {
    return dom.host.toLowerCase();
  }
  if (dom.kind === 'social_or_free' && dom.host && dom.url) {
    const presence = extractSocialOrStorefrontPresence(dom.url, dom.host);
    if (presence.ok) return presence.canonicalKey.toLowerCase();
  }
  return null;
}

export function normalizeNameStateKey(name: string, state: string): string {
  const normName = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return `${normName}::${state.toLowerCase()}`;
}

export function deduplicateVerifiedBusinesses(
  items: VerifiedBusinessRecord[],
  existing?: ExistingDirectoryKeys,
): {
  unique: VerifiedBusinessRecord[];
  duplicateCount: number;
  existingDuplicateCount: number;
} {
  const byHost = new Map<string, VerifiedBusinessRecord>();
  const byNameState = new Map<string, VerifiedBusinessRecord>();
  let duplicateCount = 0;
  let existingDuplicateCount = 0;

  const sorted = [...items].sort((a, b) => b.evidenceScore - a.evidenceScore || a.rowNumber - b.rowNumber);

  for (const item of sorted) {
    const hostKey = item.canonicalHost.toLowerCase();
    const nameStateKey = normalizeNameStateKey(item.name, item.state);

    if (existing && (existing.hosts.has(hostKey) || existing.nameStates.has(nameStateKey))) {
      existingDuplicateCount += 1;
      continue;
    }

    if (byHost.has(hostKey) || byNameState.has(nameStateKey)) {
      duplicateCount += 1;
      continue;
    }
    byHost.set(hostKey, item);
    byNameState.set(nameStateKey, item);
  }

  // Ensure deterministic unique IDs even if two rows had colliding slugs (including against existing IDs)
  const seenIds = new Set<string>(existing ? existing.ids : []);
  const unique = Array.from(byHost.values()).map((item) => {
    let id = item.id;
    let suffix = 2;
    while (seenIds.has(id)) {
      id = `${item.id}_${suffix}`;
      suffix += 1;
    }
    seenIds.add(id);
    return id === item.id ? item : { ...item, id };
  });

  return { unique, duplicateCount, existingDuplicateCount };
}

function sqlVal(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  return `'${v.replace(/'/g, "''")}'`;
}

/**
 * Generates an idempotent Cloudflare D1 SQL migration file that creates the
 * NaijaPages Directory curator account and inserts all verified businesses.
 */
export function renderVerifiedBusinessesMigrationSql(
  records: VerifiedBusinessRecord[],
  generatedAtMs: number,
  migrationTitle = 'Migration 0007: Verified Nigerian Businesses Imported from CSV Audit',
): string {
  const lines: string[] = [
    '-- =============================================================================',
    `-- ${migrationTitle}`,
    `-- Total verified listings: ${records.length}`,
    '-- Every record below passed entity screening, Nigerian state/LGA normalization,',
    '-- live DNS / active online channel verification, non-parked domain checks,',
    '-- and deduplication.',
    '-- =============================================================================',
    '',
    'PRAGMA foreign_keys = ON;',
    '',
    'INSERT OR IGNORE INTO user (id, name, email, email_verified, role, banned, created_at, updated_at)',
    `VALUES (${sqlVal(DIRECTORY_CURATOR_USER_ID)}, ${sqlVal(DIRECTORY_CURATOR_NAME)}, ${sqlVal(DIRECTORY_CURATOR_EMAIL)}, 1, 'admin', 0, ${generatedAtMs}, ${generatedAtMs});`,
    '',
  ];

  // Emit multi-row INSERT batches (25 rows per statement keeps SQLite/D1 fast & well below statement limits)
  const BATCH_SIZE = 25;
  for (let i = 0; i < records.length; i += BATCH_SIZE) {
    const batch = records.slice(i, i + BATCH_SIZE);
    lines.push(
      'INSERT OR IGNORE INTO businesses (id, owner_id, owner_name, name, category, category_id, state, lga, address, phone, email, website, google_map_url, year_established, payment_methods_json, socials_json, tags_json, opening_hours, description, rating, reviews_count, status, is_verified, claimed, origin_type, verification_tier, source_attribution, created_at, updated_at) VALUES',
    );
    const tuples = batch.map((b, idx) => {
      const ts = generatedAtMs - (i + idx);
      const socialsObj: Record<string, string> = {};
      if (b.linkedinUrl) socialsObj.linkedin = b.linkedinUrl;
      if (b.instagramUrl) socialsObj.instagram = b.instagramUrl;
      if (b.facebookUrl) socialsObj.facebook = b.facebookUrl;
      if (b.twitterUrl) socialsObj.twitter = b.twitterUrl;
      if (b.tiktokUrl) socialsObj.tiktok = b.tiktokUrl;
      const socials = JSON.stringify(socialsObj);
      const tags = JSON.stringify(b.tags);
      const categoryId = `dir_${b.category}`;
      return `(${[
        sqlVal(b.id),
        sqlVal(DIRECTORY_CURATOR_USER_ID),
        sqlVal(DIRECTORY_CURATOR_NAME),
        sqlVal(b.name),
        sqlVal(b.category),
        sqlVal(categoryId),
        sqlVal(b.state),
        sqlVal(b.lga),
        sqlVal(b.address),
        sqlVal(b.phone),
        sqlVal(b.email ?? null),
        sqlVal(b.website),
        sqlVal(b.googleMapUrl),
        sqlVal(b.yearEstablished ?? null),
        sqlVal('[]'),
        sqlVal(socials),
        sqlVal(tags),
        sqlVal(b.openingHours ?? null),
        sqlVal(b.description),
        '0',
        '0',
        sqlVal('approved'),
        '1',
        '0',
        sqlVal('owner_claimed'),
        sqlVal('listing_verified'),
        sqlVal(b.sourceAttribution),
        String(ts),
        String(ts),
      ].join(', ')})`;
    });
    lines.push(`${tuples.join(',\n')};`);
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}
