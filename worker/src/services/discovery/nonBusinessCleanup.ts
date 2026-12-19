import { ValidationError } from '../../lib/validation';
import type { AuthSessionUser } from '../../types';
import { exclusionLabels, nonBusinessReason, savedTags } from './businessEligibility';

// Restrict this correction to unclaimed OSM imports. Never supersede a human
// decision, an active review or a monitoring investigation.
const eligible = `d.source_id='openstreetmap_overpass' AND d.published_business_id IS NULL
  AND d.verification_status IN ('unverified','source_corroborated')
  AND d.verification_tier NOT IN ('owner_verified','admin_verified')
  AND ((d.review_status='approved' AND d.lifecycle_status='published')
    OR (d.review_status='needs_review' AND d.lifecycle_status='pending_admin_review'))
  AND NOT EXISTS (SELECT 1 FROM bot_review_queue q WHERE q.discovered_business_id=d.id AND
    (q.review_status='in_review' OR q.business_id IS NOT NULL
      OR (q.review_status='pending' AND (q.review_reason NOT IN ('first_publication','low_confidence','possible_duplicate')
        OR q.admin_decision IS NOT NULL OR q.admin_note IS NOT NULL))
      OR (q.review_status!='pending' AND coalesce(q.decided_by,'') NOT LIKE 'system:%')))
  AND NOT EXISTS (SELECT 1 FROM business_change_history h WHERE h.discovered_business_id=d.id
    AND (h.change_source IN ('admin_review','owner_update') OR h.applied_mode='admin_approved'))`;

type Row = {
  pos: number; id: string; name: string; state: string | null; subcategory: string | null;
  address: string | null; raw_source_data_json: string; updated_at: number; lifecycle_status: string;
};
const fields = `d.rowid AS pos,d.id,d.name,d.state,d.subcategory,d.address,d.updated_at,d.lifecycle_status,
  d.raw_source_data_json`;

function classify(row: Row) {
  const reason = nonBusinessReason(row, savedTags(row.raw_source_data_json));
  return reason && {
    id: row.id, version: row.updated_at, name: row.name, state: row.state, subcategory: row.subcategory,
    live: row.lifecycle_status === 'published', reason, label: exclusionLabels[reason],
  };
}

export async function previewNonBusinesses(db: D1Database, after: number) {
  if (!Number.isSafeInteger(after) || after < 0) throw new ValidationError('Invalid listing position.');
  const page = await db.prepare(`SELECT ${fields} FROM discovered_businesses d NOT INDEXED
    WHERE d.rowid > ? AND ${eligible} ORDER BY d.rowid LIMIT 500`).bind(after).all<Row>();
  const rows = page.results;
  return {
    checked: rows.length, next: rows.length === 500 ? rows[rows.length-1].pos : null,
    items: rows.flatMap(row => { const item = classify(row); return item ? [item] : []; }),
  };
}

export async function hideNonBusinesses(db: D1Database, admin: Pick<AuthSessionUser,'id'|'email'>, selected: unknown, now = Date.now()) {
  if (!Array.isArray(selected) || !selected.length || selected.length > 100 ||
      selected.some(s => typeof s?.id !== 'string' || s.id.length > 160 || !Number.isSafeInteger(s.version))) {
    throw new ValidationError('Select up to 100 listings from the preview.');
  }
  const versions = new Map(selected.map(s => [s.id, s.version]));
  const rows = await db.prepare(`SELECT ${fields} FROM discovered_businesses d
    WHERE d.id IN (SELECT value FROM json_each(?)) AND ${eligible}`)
    .bind(JSON.stringify([...versions.keys()])).all<Row>();

  // Never trust client-supplied reasons. Recheck both the data and the version
  // and atomically claim each unchanged row through its unique audit entry.
  const choices = rows.results.flatMap(row => {
    const match = classify(row);
    return match && versions.get(row.id) === row.updated_at
      ? [{ id: row.id, version: row.updated_at, reason: match.label }] : [];
  });
  if (!choices.length) return { hidden: 0 };
  const prefix = 'filter_' + crypto.randomUUID() + '_';
  const claimed = `(SELECT discovered_business_id FROM business_change_history WHERE id GLOB ?)`;
  const [history] = await db.batch([
    db.prepare(`INSERT INTO business_change_history
      (id,discovered_business_id,field_changed,old_value,new_value,change_source,actor_id,actor_email,reason,applied_mode,created_at)
      SELECT ? || d.id,d.id,'lifecycle_status',d.lifecycle_status,'rejected','admin_review',?,?,
        'Business filter — ' || json_extract(p.value,'$.reason'),'admin_approved',?
      FROM json_each(?) p JOIN discovered_businesses d ON d.id=json_extract(p.value,'$.id')
      WHERE d.updated_at=json_extract(p.value,'$.version') AND ${eligible}`)
      .bind(prefix,admin.id,admin.email,now,JSON.stringify(choices)),
    db.prepare(`UPDATE discovered_businesses SET review_status='rejected',lifecycle_status='rejected',updated_at=?
      WHERE id IN ${claimed}`).bind(now,prefix+'*'),
    db.prepare(`UPDATE bot_review_queue SET review_status='rejected',admin_decision='reject',suggested_action='reject',
      admin_note=(SELECT reason FROM business_change_history WHERE id=? || bot_review_queue.discovered_business_id),
      decided_by=?,decided_at=?,updated_at=? WHERE discovered_business_id IN ${claimed} AND review_status='pending'`)
      .bind(prefix,admin.email,now,now,prefix+'*'),
    db.prepare(`UPDATE business_monitoring SET health_status='archived',last_known_status='rejected',updated_at=?
      WHERE business_id IS NULL AND discovered_business_id IN ${claimed}`).bind(now,prefix+'*'),
  ]);
  return { hidden: history.meta.changes };
}
