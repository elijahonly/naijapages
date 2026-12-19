import { haversineDistanceMeters } from './deduplication';
import { normalizeNigerianPhone, extractCanonicalDomain } from './normalization';
import { isWithinNigeriaBounds } from '../../lib/discoveryValidation';
import { nonBusinessReason, savedTags } from './businessEligibility';

interface Place {
  raw_source_data_json?: string | null;
  name: string;
  category: string;
  subcategory?: string | null;
  state: string;
  lga?: string | null;
  city?: string | null;
  address?: string | null;
  phone?: string | null;
  secondary_phone?: string | null;
  website?: string | null;
  email?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  source_id?: string | null;
  source_record_type?: string | null;
}

type Decision = { action: 'merge_duplicate' | 'keep_separate_branch'; reason: string };
const key = (s?: string | null) => s?.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() ?? '';
const address = (s?: string | null) => key(s).replace(/^no (\d)/, '$1')
  .replace(/\brd\b/g, 'road').replace(/\bst\b/g, 'street').replace(/\bave\b/g, 'avenue');
const differs = (a?: string | null, b?: string | null) => Boolean(key(a) && key(b) && key(a) !== key(b));
const pin = (p: Place) => p.latitude != null && p.longitude != null && isWithinNigeriaBounds(p.latitude, p.longitude);
const osm = 'openstreetmap_overpass';

// Publication confidence measures listing quality. It never proves two listings
// are the same outlet. Preserve branch numbers, units and department names.
export function decideIdentity(a: Place, b: Place): Decision | null {
  if (nonBusinessReason(a, savedTags(a.raw_source_data_json)) ||
      nonBusinessReason(b, savedTags(b.raw_source_data_json))) return null;
  if (!key(a.name) || key(a.name) !== key(b.name) || !key(a.category) ||
      key(a.category) !== key(b.category) || !key(a.state) || !key(b.state) ||
      differs(a.subcategory, b.subcategory)) return null;
  if ([a, b].some(p => (p.latitude != null || p.longitude != null) && !pin(p))) return null;
  const distance = pin(a) && pin(b)
    ? haversineDistanceMeters(a.latitude!, a.longitude!, b.latitude!, b.longitude!) : null;
  const addr = address(a.address), other = address(b.address);
  const precise = (s: string) => /^(?:(?:plot|shop|unit|suite|block) )?\d+[a-z]?\s+\S+\s+\S+/.test(s);
  const sameAddress = Boolean(addr && addr === other && precise(addr));
  const sameMap = a.source_id === osm && b.source_id === osm;
  const outlets = sameMap && a.source_record_type === 'osm_node' && b.source_record_type === 'osm_node' &&
    a.subcategory === b.subcategory && /^(amenity:bank|shop:[a-z_]+)$/.test(a.subcategory ?? '');
  const separated = distance === null ? differs(a.state, b.state) : distance > 350 || (outlets && distance >= 200);
  if (separated && !(addr && addr === other)) {
    return { action: 'keep_separate_branch', reason: distance === null
      ? 'Matching businesses in different states.' : `Separate locations ${distance} m apart with matching name and business type.` };
  }
  // Contradictory locality or contact data can indicate a move or a second unit.
  if (differs(a.state, b.state) || differs(a.lga, b.lga) || differs(a.city, b.city) ||
      (addr && other && addr !== other) || (distance !== null && distance > 20) ||
      (a.website && b.website && extractCanonicalDomain(a.website) !== extractCanonicalDomain(b.website)) ||
      (a.email && b.email && a.email.toLowerCase() !== b.email.toLowerCase())) return null;
  const phone = normalizeNigerianPhone(a.phone)?.e164;
  const samePhone = Boolean(phone && phone === normalizeNigerianPhone(b.phone)?.e164);
  if ((a.phone && b.phone && !samePhone) || (a.secondary_phone && b.secondary_phone &&
      normalizeNigerianPhone(a.secondary_phone)?.e164 !== normalizeNigerianPhone(b.secondary_phone)?.e164)) return null;
  // A mapped point near the same named facility outline's centre can represent
  // one place twice. Exclude generic building tags and neighbouring points.
  const pointAndArea = sameMap && distance !== null && distance <= 12 &&
    [a.source_record_type, b.source_record_type].sort().join('/') === 'osm_node/osm_way' &&
    a.subcategory === b.subcategory && /^(healthcare|amenity|tourism|shop|leisure):[a-z_]+$/.test(a.subcategory ?? '') &&
    key(a.name).split(' ').length >= 3;
  const sharedLocality = Boolean((key(a.lga) && key(a.lga) === key(b.lga)) ||
    (key(a.city) && key(a.city) === key(b.city)));
  // Shared corporate numbers are common. Require the same locality and
  // matching address information before using a phone plus two nearby pins.
  const sameContactAndPin = samePhone && sharedLocality && addr === other && distance !== null && distance <= 10;
  if (pointAndArea || (sameAddress && (distance !== null || (samePhone && sharedLocality))) ||
      sameContactAndPin) {
    return { action: 'merge_duplicate', reason: 'Exact name and business type. ' + (pointAndArea
      ? `Matching map point and area centre ${distance} m apart.`
      : sameAddress ? 'Matching numbered address and corroborating location or phone.' : `Matching phone and positions ${distance} m apart.`) };
  }
  return null;
}

interface Pair extends Place {
  id: string;
  updated_at: number;
  queue_id: string;
  queue_version: number;
  link_id: string;
  link_version: number;
  target_id: string;
  target_version: number;
  target_json: string;
  monitoring_default_days: number;
}

// Reuse the same predicates inside the write transaction. A concurrent edit,
// source revocation, pause, competing match or manual decision cancels the write.
const eligible = `FROM bot_review_queue q
  JOIN discovered_businesses d ON d.id=q.discovered_business_id
  JOIN discovery_sources s ON s.id=d.source_id
  JOIN discovery_bot_settings cfg ON cfg.id='default'
  JOIN business_identity_links l ON l.discovered_business_id=d.id
  LEFT JOIN discovered_businesses t ON t.id=l.matched_discovered_business_id
  LEFT JOIN businesses b ON b.id=l.matched_business_id
  WHERE q.review_reason='possible_duplicate' AND q.review_status='pending'
    AND q.admin_decision IS NULL AND q.decided_at IS NULL AND q.decided_by IS NULL
    AND cfg.auto_publish_enabled=1 AND cfg.global_paused=0 AND cfg.discovery_paused=0
    AND d.review_status='needs_review' AND d.lifecycle_status='pending_admin_review'
    AND d.published_business_id IS NULL AND d.country='Nigeria'
    AND d.confidence_score>=cfg.auto_publish_min_confidence AND q.confidence_score>=cfg.auto_publish_min_confidence
    AND d.corroborating_source_count>=cfg.auto_publish_min_sources
    AND (trim(d.address)<>'' OR trim(d.phone)<>'' OR trim(d.website)<>'' OR (d.latitude IS NOT NULL AND d.longitude IS NOT NULL))
    AND s.enabled=1 AND s.permission_status='approved'
    AND EXISTS (SELECT 1 FROM business_evidence e WHERE e.discovered_business_id=d.id AND e.source_id=s.id)
    AND CASE WHEN json_valid(d.verification_notes) THEN
      json_extract(d.verification_notes,'$.contradictionCount')=0 AND json_extract(d.verification_notes,'$.closureSignalCount')=0 END
    AND NOT EXISTS (SELECT 1 FROM bot_review_queue x WHERE x.discovered_business_id=d.id AND x.id<>q.id)
    AND l.resolution_status='open' AND l.decision IN ('possible_duplicate','likely_duplicate','exact_duplicate')
    AND l.resolved_by IS NULL AND l.conflicts_json='[]'
    AND NOT EXISTS (SELECT 1 FROM business_identity_links x WHERE x.discovered_business_id=d.id
                    AND x.id<>l.id AND x.resolution_status!='confirmed_distinct_branch')
    AND ((t.review_status='approved' AND t.lifecycle_status='published' AND t.published_business_id IS NULL
          AND b.id IS NULL AND EXISTS (SELECT 1 FROM discovery_sources ts WHERE ts.id=t.source_id AND ts.permission_status='approved' AND ts.enabled=1))
      OR (b.status='approved' AND t.id IS NULL))
    AND NOT EXISTS (SELECT 1 FROM bot_review_queue x WHERE x.discovered_business_id=t.id AND x.review_status IN ('pending','in_review'))
    AND NOT EXISTS (SELECT 1 FROM bot_review_queue x WHERE x.business_id=b.id AND x.review_status IN ('pending','in_review'))`;

async function applyDecision(db: D1Database, row: Pair, decision: Decision, now: number) {
  const merge = decision.action === 'merge_duplicate';
  const history = 'bch_' + crypto.randomUUID();
  const actor = 'system:identity-resolution';
  const reason = decision.reason + (merge ? ' Merged into ' : ' Separate from ') + row.target_id + '.';
  const lifecycle = merge ? 'duplicate' : 'published';
  // A unique history row acts as the claim for this atomic D1 batch.
  const claimed = 'EXISTS (SELECT 1 FROM business_change_history WHERE id=?)';
  const statements = [
    db.prepare(`INSERT INTO business_change_history
      (id,discovered_business_id,field_changed,old_value,new_value,change_source,actor_email,reason,applied_mode,created_at)
      SELECT ?,d.id,'lifecycle_status',d.lifecycle_status,?,'deduplication_engine',?,?,'automatic',?
      ${eligible} AND q.id=? AND q.updated_at=? AND d.id=? AND d.updated_at=?
      AND l.id=? AND l.updated_at=? AND coalesce(t.id,b.id)=? AND coalesce(t.updated_at,b.updated_at)=?`)
      .bind(history,lifecycle,actor,reason,now,row.queue_id,row.queue_version,row.id,row.updated_at,
        row.link_id,row.link_version,row.target_id,row.target_version),
    db.prepare(`UPDATE discovered_businesses SET lifecycle_status=?, review_status=?,
      verified_at=CASE WHEN ?='published' THEN ? ELSE verified_at END,updated_at=?,
      verification_notes=json_set(verification_notes,'$.publishingDecision',?,'$.autoPublishAllowed',json(?),
        '$.identityDecision',?, '$.identityTarget',?)
      WHERE id=? AND ${claimed}`).bind(lifecycle,merge?'duplicate':'approved',lifecycle,now,now,
        reason,merge?'false':'true',decision.action,row.target_id,row.id,history),
    db.prepare(`UPDATE business_identity_links SET decision=?,resolution_status=?,canonical_group_id=?,
      resolved_by=?,resolved_at=?,updated_at=?,reason=? WHERE id=? AND ${claimed}`)
      .bind(merge?'exact_duplicate':'distinct_branch',merge?'confirmed_same_entity':'confirmed_distinct_branch',
        'grp_'+(merge?row.target_id:row.id),actor,now,now,reason,row.link_id,history),
    db.prepare(`UPDATE bot_review_queue SET review_status=?,admin_decision=?,suggested_action=?,
      admin_note=?,decided_by=?,decided_at=?,updated_at=? WHERE id=? AND ${claimed}`)
      .bind(merge?'merged':'approved',decision.action,decision.action,reason,actor,now,now,row.queue_id,history),
  ];
  if (!merge) {
    statements.push(db.prepare(`INSERT INTO business_monitoring
      (id,discovered_business_id,health_status,monitoring_tier,check_interval_days,last_verified_at,
       next_check_at,last_known_status,created_at,updated_at)
      SELECT ?,?,'healthy','standard',?,?,?,'active',?,? WHERE ${claimed}
      AND NOT EXISTS (SELECT 1 FROM business_monitoring WHERE discovered_business_id=?)`)
      .bind('mon_'+crypto.randomUUID(),row.id,row.monitoring_default_days,now,
        now+row.monitoring_default_days*86400000,now,now,history,row.id));
  }
  return (await db.batch(statements))[0].meta.changes === 1;
}

export async function resolvePendingIdentities(db: D1Database, now = Date.now()) {
  const rows = await db.prepare(`SELECT d.id,d.name,d.category,d.subcategory,d.state,d.lga,d.city,
    d.address,d.phone,d.secondary_phone,d.website,d.email,d.latitude,d.longitude,d.source_id,d.source_record_type,
    d.raw_source_data_json,d.updated_at,q.id AS queue_id,q.updated_at AS queue_version,l.id AS link_id,l.updated_at AS link_version,
    cfg.monitoring_default_days,coalesce(t.id,b.id) AS target_id,coalesce(t.updated_at,b.updated_at) AS target_version,
    json_object('name',coalesce(t.name,b.name),'category',coalesce(t.category,b.category),'subcategory',t.subcategory,
      'raw_source_data_json',t.raw_source_data_json,
      'state',coalesce(t.state,b.state),'lga',coalesce(t.lga,b.lga),'city',t.city,'address',coalesce(t.address,b.address),
      'phone',coalesce(t.phone,b.phone),'secondary_phone',coalesce(t.secondary_phone,b.secondary_phone),
      'website',coalesce(t.website,b.website),'email',coalesce(t.email,b.email),
      'latitude',t.latitude,'longitude',t.longitude,'source_id',t.source_id,'source_record_type',t.source_record_type) AS target_json
    ${eligible} ORDER BY q.updated_at,q.id LIMIT 50`).all<Pair>();
  const result = { checked: rows.results.length, merged: 0, branches: 0 };
  const held: Pair[] = [];
  for (const row of rows.results) {
    const decision = decideIdentity(row, JSON.parse(row.target_json));
    if (!decision) { held.push(row); continue; }
    if (!await applyDecision(db,row,decision,now)) continue;
    if (decision.action === 'merge_duplicate') result.merged++;
    else result.branches++;
  }
  // Rotate ambiguous cases behind new work without claiming a review or changing its evidence.
  if (held.length) await db.batch(held.map(row => db.prepare(`UPDATE bot_review_queue
    SET updated_at=?,suggested_action='request_verification'
    WHERE id=? AND updated_at=? AND review_status='pending' AND admin_decision IS NULL`)
    .bind(now,row.queue_id,row.queue_version)));
  return result;
}
