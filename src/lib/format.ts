import { Business, BusinessReview } from '../types';

export interface RatingSummary {
  /** "4.8", or "New" when nobody has rated the business yet. */
  label: string;
  /** Number of ratings the label is based on. */
  count: number;
  hasRating: boolean;
}

/**
 * Display rating for a business. Community listings start with no rating
 * (instead of the old hard-coded 5.0) and show "New" until real reviews arrive.
 * Live member reviews are blended into any rating the business already has.
 */
export function ratingSummary(business: Pick<Business, 'rating' | 'reviewsCount'>, live: BusinessReview[] = []): RatingSummary {
  const baseCount = business.reviewsCount || 0;
  const liveCount = live.length;
  const total = baseCount + liveCount;
  if (total === 0 || (baseCount === 0 && liveCount === 0)) return { label: 'New', count: 0, hasRating: false };

  const sum = (baseCount ? business.rating * baseCount : 0) + live.reduce((acc, r) => acc + r.rating, 0);
  return { label: (sum / total).toFixed(1), count: total, hasRating: true };
}

/**
 * Formats a Nigerian state or FCT name cleanly without producing "FCT State" or "Nigeria State".
 */
export function formatStateLabel(state?: string | null): string {
  const cleaned = (state ?? '').trim();
  if (!cleaned) return 'Nigeria';
  const lower = cleaned.toLowerCase();
  if (lower === 'fct' || lower === 'f.c.t' || lower === 'fct abuja' || lower === 'abuja' || lower === 'abuja fct') {
    return 'Abuja (FCT)';
  }
  if (lower === 'nigeria') return 'Nigeria';
  if (/\bstate$/i.test(cleaned)) return cleaned;
  return `${cleaned} State`;
}

function hasLocationToken(text: string, token: string): boolean {
  const cleanToken = token.trim().toLowerCase();
  if (!cleanToken) return false;
  const escaped = cleanToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[,\\s/-])${escaped}($|[,\\s/-])`, 'i').test(text);
}

/**
 * Returns true when `address` adds street/area detail beyond the `lga, state` location line.
 */
export function hasDistinctStreetAddress(
  address?: string | null,
  lga?: string | null,
  state?: string | null,
): boolean {
  const raw = (address ?? '').trim();
  if (!raw) return false;
  const stateLabel = formatStateLabel(state);
  const stateBase = (state ?? '').trim();
  const lgaBase = (lga ?? '').trim();

  const segments = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const redundant = new Set(
    [
      lgaBase.toLowerCase(),
      stateBase.toLowerCase(),
      stateLabel.toLowerCase(),
      stateBase ? `${stateBase.toLowerCase()} state` : '',
      'nigeria',
      stateBase.toLowerCase() === 'fct' ? 'abuja' : '',
    ].filter(Boolean),
  );

  return segments.some((seg) => !redundant.has(seg.toLowerCase()));
}

/**
 * Joins optional address, LGA, and state cleanly without leading commas or redundant separators.
 */
export function formatBusinessLocationLine(
  address?: string | null,
  lga?: string | null,
  state?: string | null,
): string {
  const addr = (address ?? '').trim();
  const lgaTrimmed = (lga ?? '').trim();
  const stateLabel = formatStateLabel(state);
  const stateBase = (state ?? '').trim();

  if (!addr || !hasDistinctStreetAddress(addr, lgaTrimmed, stateBase)) {
    return [lgaTrimmed, stateLabel].filter(Boolean).join(', ');
  }

  const parts: string[] = [addr];
  if (lgaTrimmed && !hasLocationToken(addr, lgaTrimmed)) {
    parts.push(lgaTrimmed);
  }
  const hasState =
    hasLocationToken(addr, stateLabel) ||
    (stateBase ? hasLocationToken(addr, stateBase) : false) ||
    (stateBase.toLowerCase() === 'fct' && hasLocationToken(addr, 'abuja'));
  if (stateLabel && !hasState) {
    parts.push(stateLabel);
  }
  return parts.join(', ');
}

