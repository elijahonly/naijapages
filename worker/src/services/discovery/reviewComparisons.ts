import { haversineDistanceMeters } from './deduplication';
import { isWithinNigeriaBounds } from '../../lib/discoveryValidation';
import { safeGoogleMapsUrl } from '../../lib/validation';

type Row = Record<string, unknown>;
const nullable = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;

function validPoint(latitude: unknown, longitude: unknown) {
  return typeof latitude === 'number' && typeof longitude === 'number' && isWithinNigeriaBounds(latitude, longitude)
    ? { latitude, longitude } : null;
}

// A member can provide a pin through a Maps link. Never mistake the @camera
// centre for a pin, follow a short link, or pick a stop from a set of directions.
function mapPin(value: unknown) {
  const safe = safeGoogleMapsUrl(value);
  if (!safe) return null;
  const { hostname, pathname, searchParams } = new URL(safe);
  if (!/^(www\.|maps\.)?google\.com(\.ng)?$/.test(hostname)) return null;
  if (/^\/maps\/place\//.test(pathname)) {
    const points = [...pathname.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)(?=!|\/|$)/g)];
    if (points.length !== 1) return null;
    return validPoint(Number(points[0][1]), Number(points[0][2]));
  }
  if (!/^(\/maps(\/search)?)?\/?$/.test(pathname) || searchParams.has('query_place_id')) return null;
  const queries = [...searchParams.getAll('q'), ...searchParams.getAll('query')];
  if (queries.length !== 1) return null;
  const pair = queries[0].trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  return pair ? validPoint(Number(pair[1]), Number(pair[2])) : null;
}

// Project the same fields on both sides. Never expose a raw provider payload,
// owner details, private moderation notes or a guessed geographic position.
export function reviewListing(row: Row) {
  return {
    id: String(row.id), name: String(row.name || ''),
    category: nullable(row.category), subcategory: nullable(row.subcategory),
    address: nullable(row.address), city: nullable(row.city), lga: nullable(row.lga),
    state: nullable(row.state), phone: nullable(row.phone), secondaryPhone: nullable(row.secondary_phone),
    email: nullable(row.email), website: nullable(row.website), openingHours: nullable(row.opening_hours),
    sourceId: nullable(row.source_id), sourceUrl: nullable(row.source_url), mapUrl: nullable(row.google_map_url),
    branch: nullable(row.branch), coordinates: validPoint(row.latitude, row.longitude) ?? mapPin(row.google_map_url),
  };
}

type ReviewListing = ReturnType<typeof reviewListing>;

export function reviewMatches(candidate: ReviewListing, rows: Row[], snapshot: unknown) {
  if (!rows.length) {
    // Older tasks can lack a durable link. Show the reported name, but never
    // offer a merge using only an ID from an old suggestion.
    let saved: unknown;
    try { saved = JSON.parse(String(snapshot)); } catch { return []; }
    if (!Array.isArray(saved)) return [];
    return saved.filter(r => typeof r?.targetName === 'string').map(r => ({
      targetName: r.targetName, candidateId: r.candidateId, classification: r.classification,
      published: false, canMerge: false, listing: null, resolution: 'unavailable',
    }));
  }
  return rows.map(row => {
    const listing = row.id ? reviewListing(row) : null;
    const a = candidate.coordinates, b = listing?.coordinates;
    const published = row.published === 1;
    return {
      candidateId: nullable(row.id), targetName: listing?.name || 'Unavailable listing',
      score: Number(row.match_score), classification: String(row.decision),
      resolution: String(row.resolution_status), published,
      canMerge: published && row.resolution_status === 'open' && row.decision !== 'distinct_branch',
      distanceMeters: a && b ? haversineDistanceMeters(a.latitude,a.longitude,b.latitude,b.longitude) : null,
      reason: nullable(row.reason), listing,
    };
  });
}

// Load evidence and current matching records for the page in two queries.
// Identity links, not the ingestion-time snapshot, determine the possible targets.
export async function loadReviewDetails(db: D1Database, ids: string[]) {
  const evidence = new Map<string, Row[]>();
  const matches = new Map<string, Row[]>();
  if (!ids.length) return { evidence, matches };
  const placeholders = ids.map(() => '?').join(',');
  const [sources, targets] = await db.batch<Row>([
    db.prepare(`SELECT * FROM (
        SELECT discovered_business_id AS subject,id,source_id,evidence_type,field_name,evidence_value,
          source_url,confidence,attribution_text,licence_reference,notes,collected_at,
          row_number() OVER (PARTITION BY discovered_business_id ORDER BY collected_at DESC,id) AS position
        FROM business_evidence WHERE discovered_business_id IN (${placeholders})
      ) WHERE position<=25 ORDER BY subject,position`).bind(...ids),
    db.prepare(`SELECT l.discovered_business_id AS subject,l.decision,l.match_score,l.resolution_status,l.reason,
        coalesce(t.id,b.id) AS id,coalesce(t.name,b.name) AS name,coalesce(t.category,b.category) AS category,
        t.subcategory,t.city,coalesce(t.state,b.state) AS state,coalesce(t.lga,b.lga) AS lga,
        coalesce(t.address,b.address) AS address,coalesce(t.phone,b.phone) AS phone,
        coalesce(t.secondary_phone,b.secondary_phone) AS secondary_phone,coalesce(t.email,b.email) AS email,
        coalesce(t.website,b.website) AS website,coalesce(t.opening_hours,b.opening_hours) AS opening_hours,
        t.source_id,t.source_url,t.latitude,t.longitude,b.google_map_url,
        CASE WHEN json_valid(t.raw_source_data_json) THEN json_extract(t.raw_source_data_json,'$.tags.branch') END AS branch,
        CASE WHEN (t.review_status='approved' AND t.lifecycle_status='published' AND t.published_business_id IS NULL)
                  OR b.status='approved' THEN 1 ELSE 0 END AS published
      FROM business_identity_links l
      LEFT JOIN discovered_businesses t ON t.id=l.matched_discovered_business_id
      LEFT JOIN businesses b ON b.id=l.matched_business_id
      WHERE l.discovered_business_id IN (${placeholders})
      ORDER BY subject, CASE WHEN l.resolution_status='confirmed_same_entity' AND l.decision='exact_duplicate' THEN 0
        WHEN l.resolution_status='open' THEN 1 ELSE 2 END, published DESC,l.match_score DESC,l.id`).bind(...ids),
  ]);
  for (const [group, result] of [[evidence,sources],[matches,targets]] as const) {
    for (const { subject, ...record } of result.results) {
      const id = String(subject);
      if (!group.has(id)) group.set(id, []);
      group.get(id)!.push(record);
    }
  }
  return { evidence, matches };
}
