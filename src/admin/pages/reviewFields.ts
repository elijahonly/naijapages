import type { DiscoveryReviewQueueRow, ReviewListing } from '../api';

export type Match = DiscoveryReviewQueueRow['duplicateCandidates'][number];

export function linkUrl(value?: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function mapLink(listing: ReviewListing) {
  const p = listing.coordinates;
  const original = linkUrl(listing.mapUrl);
  if (original || !p) return original;
  return `https://www.openstreetmap.org/?mlat=${p.latitude}&mlon=${p.longitude}#map=18/${p.latitude}/${p.longitude}`;
}

export function distanceLabel(metres?: number | null) {
  if (metres == null || !Number.isFinite(metres)) return 'Distance unknown';
  if (metres < 1) return 'Less than 1 m apart';
  // A pair just outside the merge radius must never read as exactly 100 m.
  if (metres > 100 + 1e-8 && metres < 100.5) return 'Just over 100 m apart';
  return metres < 1000 ? `${Math.round(metres)} m apart` : `${(metres/1000).toFixed(1)} km apart`;
}

function phoneKey(number: string) {
  const digits = number.replace(/[\s().-]/g, '');
  return digits.replace(/^(?:\+234|234|0)(\d{10})$/, '+234$1');
}

function websiteKey(value: string) {
  const url = linkUrl(value.includes('://') ? value : 'https://' + value);
  return url ? url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') : value;
}

const fields = [
  ['name', 'Name'], ['branch', 'Branch'], ['category', 'Category'], ['subcategory', 'Service'],
  ['address', 'Street address'], ['city', 'City'], ['lga', 'LGA'], ['state', 'State'],
  ['phone', 'Phone'], ['secondaryPhone', 'Other phone'], ['website', 'Website'],
  ['email', 'Email'], ['openingHours', 'Hours'],
] as const;

type Key = typeof fields[number][0];

function display(key: Key, raw: string | null) {
  const value = raw?.trim();
  if (!value) return '';
  if (key !== 'subcategory') return value;
  const [group, type] = value.split(':');
  const label = type && type !== 'yes' ? type : group;
  return (label.replaceAll('_',' ') + (group === 'building' ? ' building' : '')).replace(/^./, s => s.toUpperCase());
}

function equalKey(key: Key, value: string) {
  if (key === 'phone' || key === 'secondaryPhone') return phoneKey(value);
  if (key === 'website') return websiteKey(value);
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
}

export function comparisonRows(left: ReviewListing, right: ReviewListing) {
  return fields.map(([key, label]) => {
    const a = display(key,left[key]), b = display(key,right[key]);
    const status = !a && !b ? 'Absent' : !a || !b ? 'Missing'
      : equalKey(key,a) === equalKey(key,b) ? 'Same' : 'Different';
    return { key, label, a, b, status };
  });
}

export function matchSummary(rows: ReturnType<typeof comparisonRows>) {
  const names = rows.find(r => r.key === 'name');
  const changes = rows.filter(r => r.status === 'Different').map(r => r.label.toLowerCase());
  if (!changes.length) {
    if (rows.some(r => r.status === 'Missing')) return 'Some details are missing on one side.';
    return 'The available details match. Check the location before merging.';
  }
  const list = new Intl.ListFormat('en', { type: 'conjunction' }).format(changes);
  return names?.status === 'Same' ? `Same name, different ${list}.` : `Different ${list}.`;
}

export function matchLocation(m: Match) {
  const p = m.listing;
  if (!p) return 'Listing unavailable';
  const pin = p.coordinates;
  const coordinates = !p.address && pin ? `${pin.latitude.toFixed(5)}, ${pin.longitude.toFixed(5)}` : '';
  return [p.branch, p.address, p.city || p.lga, p.state, coordinates].filter(Boolean).join(', ') || 'Location unknown';
}

// Preserve whole words. Small changes such as "Block A" vs "Block B" and
// "12" vs "12A" should be easy to spot even in a long business name.
export function changedWords(value: string, other: string) {
  const words = value.split(/(\s+)/);
  const peer = other.split(/(\s+)/);
  const same = (a:string,b:string) => a.toLowerCase() === b.toLowerCase();
  const end = Math.min(words.length,peer.length);
  let left = 0, right = 0;
  while (left < end && same(words[left],peer[left])) left++;
  while (right < end-left && same(words[words.length-1-right],peer[peer.length-1-right])) right++;
  return [words.slice(0,left).join(''),words.slice(left,words.length-right).join(''),words.slice(words.length-right).join('')];
}
