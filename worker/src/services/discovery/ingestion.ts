/**
 * Traceable, atomic persistence of normalized discovery candidates, append-only evidence,
 * cross-source identity linking, evidence-based verification scoring, and controlled
 * publishing/review routing in Cloudflare D1.
 *
 * Strict guarantees:
 * - Never writes to the member-submitted `businesses` table.
 * - Never awards an `owner_verified` badge from bot discovery.
 * - Auto-publishing is DISABLED by default (`discovery_bot_settings.auto_publish_enabled = 0`)
 *   and requires explicit opt-in, the configured number of independent sources, the confidence
 *   threshold, required fields, zero conflicts, zero closure signals, and zero pending
 *   duplicate investigations.
 * - Persists new candidate + initial evidence atomically in a single `db.batch()`.
 * - Prevents duplicates via `(source_id, source_record_id)` while preserving independent
 *   cross-source provenance in `business_identity_links`.
 * - Preserves all historical evidence and self-heals missing initial evidence on re-import.
 */
import { isWithinNigeriaBounds } from '../../lib/discoveryValidation';
import { nonBusinessReason } from './businessEligibility';
import { mapPin } from './listingPoint';
import {
  getDiscoveryBotSettings,
  recordBusinessChangeHistory,
  type DiscoveryBotSettings,
} from './botSettingsService';
import {
  evaluateBusinessMatch,
  type BusinessConflictDetail,
  type DeduplicationEntity,
} from './deduplication';
import { sanitizeDiscoveryErrorMessage } from './errors';
import { ensureMonitoringRecord } from './monitoring';
import { extractCanonicalDomain, normalizeNigerianPhone } from './normalization';
import type {
  NormalizedDiscoveredCandidate,
  SourceAttribution,
} from './sources/types';
import {
  evaluateCandidateAuthenticity,
  evaluatePublishingDecision,
  type VerificationEvidenceSignal,
} from './verification';

export interface IngestCandidatesSummary {
  discoveredCount: number;
  acceptedCount: number;
  rejectedCount: number;
  rejectionReasons: Record<string, number>;
  duplicateCount: number;
  updatedCount: number;
  evidenceInsertedCount: number;
  identityLinksCreatedCount: number;
  queuedForReviewCount: number;
  possibleDuplicateCount: number;
  autoPublishedCount: number;
}

interface ExistingCandidateRow {
  id: string;
  name: string;
  category: string | null;
  subcategory: string | null;
  state: string | null;
  lga: string | null;
  city: string | null;
  address: string | null;
  phone: string | null;
  secondary_phone: string | null;
  email: string | null;
  website: string | null;
  latitude: number | null;
  longitude: number | null;
  opening_hours: string | null;
  description: string | null;
  raw_source_data_json: string;
  lifecycle_status?: string | null;
  review_status?: string | null;
}

interface MatchComparisonRow {
  lifecycle_status?: string | null;
  id: string;
  name: string;
  category: string | null;
  state: string | null;
  lga: string | null;
  address: string | null;
  phone: string | null;
  secondary_phone: string | null;
  website: string | null;
  latitude?: number | null;
  longitude?: number | null;
  source_id?: string | null;
  source_record_id?: string | null;
  cac_number?: string | null;
  google_map_url?: string | null;
}

interface QueuedDuplicateCandidate {
  published?: boolean;
  independentSource?: boolean;
  distanceMeters?: number | null;
  candidateId: string;
  targetName: string;
  targetKind: 'business' | 'discovered_business';
  classification: string;
  score: number;
  matchedSignals: string[];
  conflicts: BusinessConflictDetail[];
  reason: string;
}

function isMissingSchemaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /no such (column|table)/i.test(msg);
}

function validateCandidateBeforePersistence(
  candidate: NormalizedDiscoveredCandidate,
): { ok: true } | { ok: false; reason: string } {
  if (!candidate || typeof candidate !== 'object') {
    return { ok: false, reason: 'malformed_candidate_object' };
  }
  if (!candidate.sourceRecordId || !candidate.sourceRecordId.trim()) {
    return { ok: false, reason: 'missing_source_record_id' };
  }
  if (!candidate.name || !candidate.name.trim()) {
    return { ok: false, reason: 'missing_name' };
  }
  if (!candidate.normalizedName || !candidate.normalizedName.trim()) {
    return { ok: false, reason: 'missing_normalized_name' };
  }
  const exclusion = nonBusinessReason(candidate, candidate.rawSourceData?.tags);
  if (exclusion) return { ok: false, reason: exclusion };
  const hasLat = candidate.latitude !== null && candidate.latitude !== undefined;
  const hasLon = candidate.longitude !== null && candidate.longitude !== undefined;
  if (hasLat !== hasLon) {
    return { ok: false, reason: 'half_specified_coordinates' };
  }
  if (hasLat && hasLon) {
    if (
      !Number.isFinite(candidate.latitude!) ||
      !Number.isFinite(candidate.longitude!) ||
      !isWithinNigeriaBounds(candidate.latitude!, candidate.longitude!)
    ) {
      return { ok: false, reason: 'coordinates_outside_nigeria' };
    }
  }
  return { ok: true };
}

function normalizeTagMap(rawJson: string): Record<string, string> {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const tags =
      parsed && typeof parsed === 'object' && parsed.tags && typeof parsed.tags === 'object'
        ? (parsed.tags as Record<string, unknown>)
        : {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(tags)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function diffTagMaps(
  previous: Record<string, string>,
  next: Record<string, string>,
): Record<string, { before: string | null; after: string | null }> {
  const diff: Record<string, { before: string | null; after: string | null }> = {};
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const key of keys) {
    const prevVal = previous[key] ?? null;
    const nextVal = next[key] ?? null;
    if (prevVal !== nextVal) {
      diff[key] = { before: prevVal, after: nextVal };
    }
  }
  return diff;
}

function buildInitialEvidenceStatements(
  db: D1Database,
  params: {
    candidateId: string;
    attribution: SourceAttribution;
    licenceReference: string;
    candidate: NormalizedDiscoveredCandidate;
    effectiveSourceTs: number | null;
    retrievedAt: number;
  },
): { stmts: D1PreparedStatement[]; evidenceIds: string[] } {
  const { candidateId, attribution, licenceReference, candidate, effectiveSourceTs, retrievedAt } =
    params;

  const sourceEvidenceList =
    candidate.evidence.length > 0
      ? candidate.evidence
      : [
          {
            evidenceType: 'source_record' as const,
            fieldName: 'name',
            evidenceValue: candidate.name,
            sourceUrl: candidate.sourceUrl,
            sourceRecordId: candidate.sourceRecordId,
            sourceTimestamp: effectiveSourceTs,
            confidence: Math.max(0.1, Math.min(1, Number(candidate.confidenceScore) || 0.5)),
            notes: `Canonical initial source record from ${attribution.sourceName}.`,
          },
        ];

  const evidenceIds: string[] = [];
  const stmts = sourceEvidenceList.map((ev) => {
    const evId = `bev_${crypto.randomUUID()}`;
    evidenceIds.push(evId);
    return db
      .prepare(
        `INSERT INTO business_evidence (
          id, discovered_business_id, source_id, evidence_type, field_name,
          evidence_value, source_url, source_record_id, source_timestamp,
          collected_at, confidence, licence_reference, attribution_text,
          notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        evId,
        candidateId,
        attribution.sourceId,
        ev.evidenceType,
        ev.fieldName ?? null,
        ev.evidenceValue ?? null,
        ev.sourceUrl ?? null,
        ev.sourceRecordId ?? null,
        ev.sourceTimestamp ?? effectiveSourceTs,
        retrievedAt,
        Math.max(0, Math.min(1, Number(ev.confidence) || 0)),
        licenceReference ?? null,
        attribution.attributionText ?? null,
        ev.notes ?? null,
        retrievedAt,
      );
  });

  return { stmts, evidenceIds };
}

async function persistIdentityLinks(
  db: D1Database,
  params: {
    candidateId: string;
    matches: QueuedDuplicateCandidate[];
    retrievedAt: number;
  },
): Promise<{ linksCreated: number; corroboratingPeerIds: string[] }> {
  const { candidateId, matches, retrievedAt } = params;
  if (matches.length === 0) {
    return { linksCreated: 0, corroboratingPeerIds: [] };
  }

  let linksCreated = 0;
  const corroboratingPeerIds: string[] = [];

  try {
    // Resolve groups inside the inserts so even five matches take one D1 call.
    // Each batch finishes before the next candidate runs its duplicate checks.
    const inserts = matches.map((match) => {
      const peerId = match.targetKind === 'discovered_business' ? match.candidateId : null;
      const linkDecision =
        match.classification === 'likely_duplicate' && match.independentSource && !match.published &&
        match.conflicts.length === 0 &&
        match.targetKind === 'discovered_business'
          ? 'corroborating_source'
          : match.classification;

      if (
        match.targetKind === 'discovered_business' &&
        linkDecision === 'corroborating_source' &&
        match.conflicts.length === 0
      ) {
        corroboratingPeerIds.push(match.candidateId);
      }

      const groupPeer = linkDecision === 'corroborating_source' ? peerId : null;
      const resolutionStatus =
        linkDecision === 'distinct_branch'
          ? 'confirmed_distinct_branch'
          : linkDecision === 'corroborating_source'
            ? 'confirmed_same_entity'
            : 'open';

      return db
        .prepare(
          `INSERT OR IGNORE INTO business_identity_links (
            id, canonical_group_id, discovered_business_id,
            matched_discovered_business_id, matched_business_id,
            decision, match_score, matched_signals_json, conflicts_json,
            reason, resolution_status, created_at, updated_at
          ) VALUES (?, COALESCE((
            SELECT canonical_group_id FROM business_identity_links
            WHERE (discovered_business_id = ? OR matched_discovered_business_id = ?)
              AND resolution_status = 'confirmed_same_entity'
            ORDER BY created_at ASC LIMIT 1
          ), ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          `idl_${crypto.randomUUID()}`,
          groupPeer, groupPeer, `grp_${groupPeer ?? candidateId}`,
          candidateId,
          peerId,
          match.targetKind === 'business' ? match.candidateId : null,
          linkDecision,
          Math.max(0, Math.min(1, match.score)),
          JSON.stringify(match.matchedSignals),
          JSON.stringify(match.conflicts),
          match.reason,
          resolutionStatus,
          retrievedAt,
          retrievedAt,
        );
    });
    const results = await db.batch(inserts);
    linksCreated = results.filter(result => result.meta.changes === 1).length;
  } catch (err) {
    if (isMissingSchemaError(err)) {
      return { linksCreated: 0, corroboratingPeerIds: [] };
    }
    throw err;
  }

  return { linksCreated, corroboratingPeerIds };
}

interface EvidenceSourceJoinRow {
  source_id: string;
  evidence_type: string;
  field_name: string;
  evidence_value: string | null;
  source_type: string | null;
  reliability_score: number | null;
  dataset_family?: string | null;
  permission_status: string | null;
  enabled: number | null;
}

async function runVerificationAndPublishingGate(
  db: D1Database,
  params: {
    candidateId: string;
    sourceId: string;
    candidate: NormalizedDiscoveredCandidate;
    topMatches: QueuedDuplicateCandidate[];
    corroboratingPeerIds: string[];
    evidenceIds: string[];
    botSettings: DiscoveryBotSettings;
    retrievedAt: number;
  },
): Promise<{
  queued: boolean;
  hasPossibleDuplicate: boolean;
  autoPublished: boolean;
}> {
  const {
    candidateId,
    sourceId,
    candidate,
    topMatches,
    corroboratingPeerIds,
    evidenceIds,
    botSettings,
    retrievedAt,
  } = params;

  try {
    // 1. Gather all evidence across this candidate AND any corroborated same-entity peers
    const peerIdSet = new Set<string>([candidateId, ...corroboratingPeerIds]);

    // Also inspect persisted confirmed_same_entity / corroborating_source links in D1
    try {
      const peerRes = await db
        .prepare(
          `SELECT discovered_business_id, matched_discovered_business_id
           FROM business_identity_links
           WHERE (discovered_business_id = ? OR matched_discovered_business_id = ?)
             AND resolution_status = 'confirmed_same_entity'`,
        )
        .bind(candidateId, candidateId)
        .all<{
          discovered_business_id: string;
          matched_discovered_business_id: string | null;
        }>();
      for (const row of peerRes.results ?? []) {
        if (row.discovered_business_id) peerIdSet.add(row.discovered_business_id);
        if (row.matched_discovered_business_id) peerIdSet.add(row.matched_discovered_business_id);
      }
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
    }

    const peerIds = Array.from(peerIdSet).slice(0, 20);
    const placeholders = peerIds.map(() => '?').join(', ');

    let evidenceRows: EvidenceSourceJoinRow[] = [];
    try {
      const res = await db
        .prepare(
          `SELECT e.source_id, e.evidence_type, e.field_name, e.evidence_value,
                  s.source_type, s.reliability_score, s.dataset_family,
                  s.permission_status, s.enabled
           FROM business_evidence e
           LEFT JOIN discovery_sources s ON s.id = e.source_id
           WHERE e.discovered_business_id IN (${placeholders})`,
        )
        .bind(...peerIds)
        .all<EvidenceSourceJoinRow>();
      evidenceRows = res.results ?? [];
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
      // Fallback for pre-0006 schemas lacking dataset_family
      const res = await db
        .prepare(
          `SELECT e.source_id, e.evidence_type, e.field_name, e.evidence_value,
                  s.source_type, s.reliability_score,
                  s.permission_status, s.enabled
           FROM business_evidence e
           LEFT JOIN discovery_sources s ON s.id = e.source_id
           WHERE e.discovered_business_id IN (${placeholders})`,
        )
        .bind(...peerIds)
        .all<EvidenceSourceJoinRow>();
      evidenceRows = res.results ?? [];
    }

    // Check source approval status for the primary source
    const primarySourceRow = await db
      .prepare('SELECT permission_status, enabled FROM discovery_sources WHERE id = ?')
      .bind(sourceId)
      .first<{ permission_status: string; enabled: number }>();
    const hasValidSourcePermission = Boolean(
      primarySourceRow &&
        primarySourceRow.permission_status === 'approved' &&
        Number(primarySourceRow.enabled) === 1,
    );

    const hasClosureNotice = candidate.normalizedData?.closureNoticeDetected === true;
    const allMatchSignals = new Set(topMatches.flatMap((m) => m.matchedSignals));
    const allConflicts = topMatches.flatMap((m) => m.conflicts);
    const hasPhoneConsistent =
      allMatchSignals.has('phone_match') && !allConflicts.some((c) => c.field === 'phone');
    const hasAddressCorroborated =
      (allMatchSignals.has('address_match') || allMatchSignals.has('geo_very_close')) &&
      !allConflicts.some((c) => c.field === 'address');

    const signals: VerificationEvidenceSignal[] = evidenceRows.map((row) => ({
      sourceId: row.source_id,
      sourceType: row.source_type ?? 'other',
      datasetFamily: row.dataset_family ?? null,
      sourceReliability:
        row.reliability_score !== null && row.reliability_score !== undefined
          ? Number(row.reliability_score)
          : undefined,
      evidenceType: row.evidence_type,
      fieldName: row.field_name,
      isOfficialWebsiteConfirmed:
        row.evidence_type === 'website_check' || row.source_id === 'official_website_structured',
      isRegistryCorroborated:
        row.evidence_type === 'registry_match' ||
        row.source_type === 'public_registry' ||
        row.source_type === 'government_portal',
      isPhoneConsistent: hasPhoneConsistent,
      isAddressCorroborated: hasAddressCorroborated,
      isRecentActivity: Boolean(candidate.openingHours || candidate.website),
      isClosureSignal: hasClosureNotice,
      isOwnerVerified: false, // STRICT: bot discovery NEVER awards owner_verified
    }));

    // Inject contradiction signals if cross-source matches found conflicting fields on non-branch matches
    const nonBranchConflicts = topMatches
      .filter((m) => m.classification !== 'distinct_branch')
      .flatMap((m) => m.conflicts);
    for (const conflict of nonBranchConflicts) {
      signals.push({
        sourceId,
        sourceType: 'other',
        evidenceType: 'corroboration',
        fieldName: conflict.field,
        isContradictory: true,
      });
    }

    const authenticity = evaluateCandidateAuthenticity(signals);

    // Determine duplicate investigation status
    // Multiple records from one map are not independent corroboration.
    const hasPossibleDuplicate = topMatches.some((m) =>
      m.classification === 'possible_duplicate' ||
      ((m.classification === 'exact_duplicate' || m.classification === 'likely_duplicate') &&
        (m.targetKind === 'business' || m.published || !m.independentSource || m.conflicts.length > 0 || authenticity.corroboratingSourceCount < 2)),
    );
    const hasDistinctBranch =
      !hasPossibleDuplicate && topMatches.some((m) => m.classification === 'distinct_branch');

    const publishingDecision = evaluatePublishingDecision(
      authenticity,
      {
        hasName: Boolean(candidate.name && candidate.name.trim()),
        hasCategory: Boolean(candidate.category && candidate.category.trim()),
        hasState: Boolean(candidate.state && candidate.state.trim()),
        hasLocationOrContact: Boolean(
          candidate.address ||
            candidate.phone ||
            candidate.website ||
            (candidate.latitude !== null && candidate.longitude !== null),
        ),
        hasPendingDuplicateInvestigation: hasPossibleDuplicate,
        hasValidSourcePermission,
      },
      {
        autoPublishEnabled: botSettings.autoPublishEnabled,
        autoPublishMinConfidence: botSettings.autoPublishMinConfidence,
        autoPublishMinSources: botSettings.autoPublishMinSources,
        reviewMinConfidence: botSettings.reviewMinConfidence,
      },
    );

    const verificationNotesPayload = JSON.stringify({
      confidenceScore: authenticity.confidenceScore,
      corroboratingSourceCount: authenticity.corroboratingSourceCount,
      verificationTier: authenticity.verificationTier,
      contradictionCount: authenticity.contradictionCount,
      closureSignalCount: authenticity.closureSignalCount,
      reasons: authenticity.reasons,
      publishingDecision: publishingDecision.explanation,
      autoPublishAllowed: publishingDecision.allowAutoPublish,
    }).slice(0, 1900);

    const nextVerificationStatus =
      authenticity.corroboratingSourceCount >= 2 ? 'source_corroborated' : 'unverified';

    // Re-check moderation at write time in case a reviewer acted during scoring.
    try {
      const saveDecision = db
        .prepare(
          `UPDATE discovered_businesses
           SET confidence_score = ?,
               corroborating_source_count = ?,
               verification_tier = ?,
               verification_status = ?,
               lifecycle_status = ?,
               review_status = ?,
               verified_at = CASE WHEN ? = 1 THEN ? ELSE verified_at END,
               verification_notes = ?,
               updated_at = ?
           WHERE id = ? AND review_status IN ('discovered', 'needs_review')
             AND NOT EXISTS (
               SELECT 1 FROM bot_review_queue q
               WHERE q.discovered_business_id = discovered_businesses.id
                 AND (q.review_status = 'in_review' OR q.admin_decision IS NOT NULL
                   OR (q.review_status = 'pending' AND q.review_reason NOT IN ('first_publication','low_confidence')))
             )`,
        )
        .bind(
          authenticity.confidenceScore,
          authenticity.corroboratingSourceCount,
          authenticity.verificationTier,
          nextVerificationStatus,
          publishingDecision.lifecycleStatus,
          publishingDecision.reviewStatus,
          publishingDecision.allowAutoPublish ? 1 : 0,
          retrievedAt,
          verificationNotesPayload,
          retrievedAt,
          candidateId,
        );
      // A previously queued business can qualify after a later import.
      // Complete its routine review in the same transaction as publication.
      const saved = publishingDecision.allowAutoPublish
        ? (await db.batch([
            saveDecision,
            db.prepare(
              `UPDATE bot_review_queue
               SET review_status = 'approved', admin_decision = 'approve_publish',
                   decided_by = 'system:verification-engine', admin_note = ?,
                   confidence_score = ?, decided_at = ?, updated_at = ?
               WHERE discovered_business_id = ? AND review_status = 'pending'
                 AND review_reason IN ('first_publication','low_confidence')
                 AND EXISTS (SELECT 1 FROM discovered_businesses d WHERE d.id = bot_review_queue.discovered_business_id
                   AND d.review_status = 'approved' AND d.lifecycle_status = 'published' AND d.verified_at = ?)`,
            ).bind(publishingDecision.explanation, authenticity.confidenceScore, retrievedAt, retrievedAt, candidateId, retrievedAt),
          ]))[0]
        : await saveDecision.run();
      if (!saved.meta.changes) return { queued: false, hasPossibleDuplicate, autoPublished: false };
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
      return { queued: false, hasPossibleDuplicate: false, autoPublished: false };
    }

    // Auto-publish path (ONLY when explicitly enabled in bot settings AND all strict gates pass)
    if (publishingDecision.allowAutoPublish) {
      await ensureMonitoringRecord(db, {
        discoveredBusinessId: candidateId,
        checkIntervalDays: botSettings.monitoringDefaultDays,
        now: retrievedAt,
      }).catch(() => {});

      await recordBusinessChangeHistory(db, {
        discoveredBusinessId: candidateId,
        fieldChanged: 'lifecycle_status',
        oldValue: 'discovered',
        newValue: 'published',
        changeSource: 'verification_engine',
        actorEmail: 'system:verification-engine',
        reason: publishingDecision.explanation,
        appliedMode: 'automatic',
        now: retrievedAt,
      }).catch(() => {});

      return { queued: false, hasPossibleDuplicate, autoPublished: true };
    }

    // Human review queue path (idempotent per candidate + review_reason)
    const reviewReason = hasPossibleDuplicate
      ? 'possible_duplicate'
      : publishingDecision.reviewReason ?? 'first_publication';
    const suggestedAction = hasPossibleDuplicate
      ? 'merge_duplicate'
      : hasDistinctBranch
        ? 'keep_separate_branch'
        : publishingDecision.suggestedAction;

    const existingPending = await db
      .prepare(
        `SELECT id FROM bot_review_queue
         WHERE discovered_business_id = ?
           AND review_reason = ?
           AND review_status IN ('pending', 'in_review')
         LIMIT 1`,
      )
      .bind(candidateId, reviewReason)
      .first<{ id: string }>();

    if (existingPending) {
      await db
        .prepare(
          `UPDATE bot_review_queue
           SET confidence_score = ?,
               duplicate_candidates_json = ?,
               evidence_refs_json = ?,
               suggested_action = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          authenticity.confidenceScore,
          JSON.stringify(topMatches),
          JSON.stringify(evidenceIds),
          suggestedAction,
          retrievedAt,
          existingPending.id,
        )
        .run();
      return { queued: false, hasPossibleDuplicate, autoPublished: false };
    }

    await db
      .prepare(
        `INSERT INTO bot_review_queue (
          id, discovered_business_id, business_id, review_reason, confidence_score,
          duplicate_candidates_json, evidence_refs_json, suggested_action, review_status,
          created_at, updated_at
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .bind(
        `rev_${crypto.randomUUID()}`,
        candidateId,
        reviewReason,
        authenticity.confidenceScore,
        JSON.stringify(topMatches),
        JSON.stringify(evidenceIds),
        suggestedAction,
        retrievedAt,
        retrievedAt,
      )
      .run();

    return { queued: true, hasPossibleDuplicate, autoPublished: false };
  } catch (err) {
    if (isMissingSchemaError(err)) {
      return { queued: false, hasPossibleDuplicate: false, autoPublished: false };
    }
    throw err;
  }
}

// Approved listings do not change during ingestion. Reuse the same state shortlist
// within this batch only. New discoveries still see earlier inserts in their batch.
function memberLookup(db: D1Database, candidates: NormalizedDiscoveredCandidate[]) {
  const fields = 'id, name, category, state, lga, address, phone, secondary_phone, website, cac_number, google_map_url';
  const states = new Map<string, MatchComparisonRow[]>();
  const contacts = new Map<NormalizedDiscoveredCandidate, MatchComparisonRow[]>();

  // Phone and substring domain searches cannot use the state index. Group them
  // into one directory scan per page, and keep each candidate's contacts separate.
  async function loadContacts(start: number) {
    const page = candidates.slice(start, start + 25).filter(c => validateCandidateBeforePersistence(c).ok);
    const phones = [...new Set(page.map(c => c.phone).filter((p): p is string => !!p))];
    const domains = [...new Set(page.map(c => extractCanonicalDomain(c.website)).filter((d): d is string => !!d))];
    const clauses: string[] = [];
    if (phones.length) {
      const slots = phones.map(() => '?').join(',');
      clauses.push(`phone IN (${slots})`, `secondary_phone IN (${slots})`);
    }
    clauses.push(...domains.map(() => 'instr(LOWER(website), ?) > 0'));
    if (!clauses.length) return;

    // At most 75 bind parameters. Page large result sets by rowid to bound memory
    // even when many branches share one domain or switchboard.
    for (const c of page) contacts.set(c, []);
    let after: number | null = null;
    for (;;) {
      const rows: (MatchComparisonRow & { seq: number })[] = (await db.prepare(
        `SELECT rowid AS seq, ${fields} FROM businesses NOT INDEXED
         WHERE status = 'approved' AND (${clauses.join(' OR ')})
           ${after === null ? '' : 'AND rowid > ?'}
         ORDER BY rowid LIMIT 250`,
      ).bind(...phones, ...phones, ...domains, ...(after === null ? [] : [after]))
        .all<MatchComparisonRow & { seq: number }>()).results;
      for (const c of page) {
        const list = contacts.get(c)!;
        const domain = extractCanonicalDomain(c.website);
        for (const row of rows) {
          if (list.length >= 50) break;
          if ((c.phone && (row.phone === c.phone || row.secondary_phone === c.phone)) ||
              (domain && row.website?.toLowerCase().includes(domain))) list.push(row);
        }
      }
      if (rows.length < 250) break;
      after = rows[rows.length - 1].seq;
    }
  }

  return async (candidate: NormalizedDiscoveredCandidate, domain: string | null) => {
    const state = candidate.state?.trim().toLowerCase();
    if (state && !states.has(state)) {
      const result = await db.prepare(
        `SELECT ${fields} FROM businesses
         WHERE status = 'approved' AND LOWER(state) = ? ORDER BY created_at DESC LIMIT 50`,
      ).bind(state).all<MatchComparisonRow>();
      states.set(state, result.results);
    }
    if ((candidate.phone || domain) && !contacts.has(candidate)) {
      await loadContacts(candidates.indexOf(candidate));
    }
    const matches = new Map<string, MatchComparisonRow>();
    for (const row of contacts.get(candidate) ?? []) matches.set(row.id, row);
    for (const row of (state && states.get(state)) || []) matches.set(row.id, row);
    return [...matches.values()].slice(0, 50);
  };
}

async function findCrossSourceMatches(
  db: D1Database,
  lookup: ReturnType<typeof memberLookup>,
  params: {
    candidateId: string;
    sourceId: string;
    candidate: NormalizedDiscoveredCandidate;
    normalizedPhone: string | null;
    canonicalDomain: string | null;
  },
): Promise<QueuedDuplicateCandidate[]> {
  const { candidateId, sourceId, candidate, normalizedPhone, canonicalDomain } = params;
  const candidateEntity: DeduplicationEntity = {
    id: candidateId,
    sourceId,
    sourceRecordId: candidate.sourceRecordId,
    name: candidate.name,
    normalizedName: candidate.normalizedName,
    category: candidate.category,
    state: candidate.state,
    lga: candidate.lga,
    city: candidate.city,
    address: candidate.address,
    phone: candidate.phone,
    secondaryPhone: candidate.secondaryPhone,
    website: candidate.website,
    latitude: candidate.latitude,
    longitude: candidate.longitude,
  };

  const duplicateCandidates: QueuedDuplicateCandidate[] = [];

  try {
    // 1. Compare against approved member businesses
    for (const row of await lookup(candidate, canonicalDomain)) {
      const match = evaluateBusinessMatch(candidateEntity, {
        id: row.id,
        name: row.name,
        category: row.category,
        state: row.state,
        lga: row.lga,
        address: row.address,
        phone: row.phone,
        secondaryPhone: row.secondary_phone,
        website: row.website,
        cacNumber: row.cac_number,
        ...mapPin(row.google_map_url),
      });
      if (match.decision !== 'unrelated') {
        duplicateCandidates.push({
          candidateId: row.id,
          targetName: row.name,
          targetKind: 'business',
          classification: match.decision,
          score: match.score,
          matchedSignals: match.matchedSignals,
          conflicts: match.conflicts,
          reason: match.reason,
        });
      }
    }

    // A single state-wide LIMIT can hide every match after the first 50
    // discoveries. Give each indexed signal a bounded shortlist and include
    // recent inserts from this page. IN deduplicates overlapping rowids.
    const shortlists: string[] = [];
    const discBinds: string[] = [];
    function shortlist(condition: string, ...values: string[]) {
      shortlists.push(`SELECT rid FROM (
        SELECT rowid AS rid FROM discovered_businesses
        WHERE id != ? AND review_status NOT IN ('rejected', 'duplicate', 'archived')
          AND ${condition}
        ORDER BY rowid DESC LIMIT 50
      )`);
      discBinds.push(candidateId, ...values);
    }
    if (candidate.state) {
      shortlist("LOWER(COALESCE(state, '')) = ?", candidate.state.trim().toLowerCase());
      shortlist('normalized_name = ? AND state = ?', candidate.normalizedName, candidate.state);
    }
    if (normalizedPhone) shortlist('normalized_phone = ?', normalizedPhone);
    if (canonicalDomain) shortlist('canonical_domain = ?', canonicalDomain);

    if (shortlists.length > 0) {
      const discRes = await db
        .prepare(
          `SELECT id, source_id, source_record_id, lifecycle_status, name, category, state, lga, address,
                  phone, secondary_phone, website, latitude, longitude
           FROM discovered_businesses
           WHERE rowid IN (${shortlists.join(' UNION ALL ')})`,
        )
        .bind(...discBinds)
        .all<MatchComparisonRow>();

      for (const row of discRes.results ?? []) {
        const match = evaluateBusinessMatch(candidateEntity, {
          id: row.id,
          sourceId: row.source_id,
          sourceRecordId: row.source_record_id,
          name: row.name,
          category: row.category,
          state: row.state,
          lga: row.lga,
          address: row.address,
          phone: row.phone,
          secondaryPhone: row.secondary_phone,
          website: row.website,
          latitude: row.latitude,
          longitude: row.longitude,
        });
        if (match.decision !== 'unrelated') {
          duplicateCandidates.push({
            candidateId: row.id,
            targetName: row.name,
            targetKind: 'discovered_business',
            published: row.lifecycle_status === 'published',
            independentSource: row.source_id !== sourceId,
            distanceMeters: match.distanceMeters,
            classification: match.decision,
            score: match.score,
            matchedSignals: match.matchedSignals,
            conflicts: match.conflicts,
            reason: match.reason,
          });
        }
      }
    }
  } catch (err) {
    if (!isMissingSchemaError(err)) throw err;
  }

  // A high-scoring branch must not crowd an unresolved identity out of the shortlist.
  duplicateCandidates.sort((a, b) =>
    Number(a.classification === 'distinct_branch') - Number(b.classification === 'distinct_branch') || b.score - a.score);
  return duplicateCandidates.slice(0, 5);
}

export async function recordDiscoverySourceSuccess(
  db: D1Database,
  sourceId: string,
  now: number = Date.now(),
): Promise<void> {
  await db
    .prepare(
      `UPDATE discovery_sources
       SET last_successful_sync = ?,
           last_error = NULL,
           updated_at = ?
       WHERE id = ?`,
    )
    .bind(now, now, sourceId)
    .run();
}

export async function recordDiscoverySourceFailure(
  db: D1Database,
  sourceId: string,
  err: unknown,
  now: number = Date.now(),
): Promise<void> {
  const safeError = sanitizeDiscoveryErrorMessage(err);
  await db
    .prepare(
      `UPDATE discovery_sources
       SET last_failed_sync = ?,
           last_error = ?,
           updated_at = ?
       WHERE id = ?`,
    )
    .bind(now, safeError, now, sourceId)
    .run();
}

export async function ingestDiscoveredCandidates(
  db: D1Database,
  params: {
    attribution: SourceAttribution;
    candidates: NormalizedDiscoveredCandidate[];
    retrievedAt: number;
    sourceDataTimestamp?: number | null;
    insertOnly?: boolean;
  },
): Promise<IngestCandidatesSummary> {
  const { attribution, candidates, retrievedAt } = params;
  const licenceReference = `${attribution.licenceName} (${attribution.licenceUrl})`;
  const botSettings = await getDiscoveryBotSettings(db);

  let acceptedCount = 0;
  let rejectedCount = 0;
  const rejectionReasons: Record<string, number> = {};
  let duplicateCount = 0;
  let updatedCount = 0;
  let evidenceInsertedCount = 0;
  let identityLinksCreatedCount = 0;
  let queuedForReviewCount = 0;
  let possibleDuplicateCount = 0;
  let autoPublishedCount = 0;

  const lookup = memberLookup(db, candidates);
  for (const candidate of candidates) {
    // Per-candidate validation isolates malformed records without aborting the batch.
    const validation = validateCandidateBeforePersistence(candidate);
    if (!validation.ok) {
      rejectedCount += 1;
      rejectionReasons[validation.reason] = (rejectionReasons[validation.reason] ?? 0) + 1;
      continue;
    }

    const rawJson = JSON.stringify(candidate.rawSourceData ?? {});
    const normalizedJson = JSON.stringify(candidate.normalizedData ?? {});
    const effectiveSourceTs = candidate.sourceTimestamp ?? params.sourceDataTimestamp ?? null;
    const normalizedPhone = normalizeNigerianPhone(candidate.phone)?.e164 ?? null;
    const canonicalDomain = extractCanonicalDomain(candidate.website);

    const existing = await db
      .prepare(
        `SELECT id, name, category, subcategory, state, lga, city, address,
                phone, secondary_phone, email, website, latitude, longitude,
                opening_hours, description, raw_source_data_json, review_status
         FROM discovered_businesses
         WHERE source_id = ? AND source_record_id = ?`,
      )
      .bind(attribution.sourceId, candidate.sourceRecordId)
      .first<ExistingCandidateRow>();

    if (!existing) {
      const candidateId = `dbiz_${crypto.randomUUID()}`;
      const { stmts: evidenceStmts, evidenceIds } = buildInitialEvidenceStatements(db, {
        candidateId,
        attribution,
        licenceReference,
        candidate,
        effectiveSourceTs,
        retrievedAt,
      });

      // Atomic persistence: candidate row + initial evidence rows execute in ONE D1 batch transaction.
      const insertCandidateModern = db
        .prepare(
          `INSERT INTO discovered_businesses (
            id, source_id, source_record_id, source_record_type, source_url,
            name, normalized_name, category, subcategory,
            country, state, lga, city, address,
            phone, secondary_phone, email, website,
            latitude, longitude, opening_hours, description,
            raw_source_data_json, normalized_data_json, identity_hash,
            confidence_score, verification_status, review_status,
            lifecycle_status, attribution_text, source_licence_url,
            canonical_domain, normalized_phone,
            first_seen_at, last_seen_at, last_checked_at, created_at, updated_at
          ) VALUES (
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?,
            ?, 'unverified', 'needs_review',
            'pending_admin_review', ?, ?,
            ?, ?,
            ?, ?, ?, ?, ?
          )`,
        )
        .bind(
          candidateId,
          attribution.sourceId,
          candidate.sourceRecordId,
          candidate.sourceRecordType,
          candidate.sourceUrl,
          candidate.name,
          candidate.normalizedName,
          candidate.category,
          candidate.subcategory,
          candidate.country,
          candidate.state,
          candidate.lga,
          candidate.city,
          candidate.address,
          candidate.phone,
          candidate.secondaryPhone,
          candidate.email,
          candidate.website,
          candidate.latitude,
          candidate.longitude,
          candidate.openingHours,
          candidate.description,
          rawJson,
          normalizedJson,
          candidate.identityHash,
          Math.max(0, Math.min(1, Number(candidate.confidenceScore) || 0)),
          attribution.attributionText,
          attribution.licenceUrl,
          canonicalDomain,
          normalizedPhone,
          retrievedAt,
          retrievedAt,
          retrievedAt,
          retrievedAt,
          retrievedAt,
        );

      try {
        await db.batch([insertCandidateModern, ...evidenceStmts]);
      } catch (err) {
        if (!isMissingSchemaError(err)) throw err;
        // Fallback atomic batch for pre-0005 schemas lacking attribution/lifecycle columns.
        const insertCandidateLegacy = db
          .prepare(
            `INSERT INTO discovered_businesses (
              id, source_id, source_record_id, source_record_type, source_url,
              name, normalized_name, category, subcategory,
              country, state, lga, city, address,
              phone, secondary_phone, email, website,
              latitude, longitude, opening_hours, description,
              raw_source_data_json, normalized_data_json, identity_hash,
              confidence_score, verification_status, review_status,
              first_seen_at, last_seen_at, last_checked_at, created_at, updated_at
            ) VALUES (
              ?, ?, ?, ?, ?,
              ?, ?, ?, ?,
              ?, ?, ?, ?, ?,
              ?, ?, ?, ?,
              ?, ?, ?, ?,
              ?, ?, ?,
              ?, 'unverified', 'needs_review',
              ?, ?, ?, ?, ?
            )`,
          )
          .bind(
            candidateId,
            attribution.sourceId,
            candidate.sourceRecordId,
            candidate.sourceRecordType,
            candidate.sourceUrl,
            candidate.name,
            candidate.normalizedName,
            candidate.category,
            candidate.subcategory,
            candidate.country,
            candidate.state,
            candidate.lga,
            candidate.city,
            candidate.address,
            candidate.phone,
            candidate.secondaryPhone,
            candidate.email,
            candidate.website,
            candidate.latitude,
            candidate.longitude,
            candidate.openingHours,
            candidate.description,
            rawJson,
            normalizedJson,
            candidate.identityHash,
            Math.max(0, Math.min(1, Number(candidate.confidenceScore) || 0)),
            retrievedAt,
            retrievedAt,
            retrievedAt,
            retrievedAt,
            retrievedAt,
          );
        await db.batch([insertCandidateLegacy, ...evidenceStmts]);
      }

      acceptedCount += 1;
      evidenceInsertedCount += evidenceStmts.length;

      // Cross-source deduplication & durable identity linking
      const topMatches = await findCrossSourceMatches(db, lookup, {
        candidateId,
        sourceId: attribution.sourceId,
        candidate,
        normalizedPhone,
        canonicalDomain,
      });

      const linkOutcome = await persistIdentityLinks(db, {
        candidateId,
        matches: topMatches,
        retrievedAt,
      });
      identityLinksCreatedCount += linkOutcome.linksCreated;

      // Real verification engine & controlled publishing / review gate
      const reviewOutcome = await runVerificationAndPublishingGate(db, {
        candidateId,
        sourceId: attribution.sourceId,
        candidate,
        topMatches,
        corroboratingPeerIds: linkOutcome.corroboratingPeerIds,
        evidenceIds,
        botSettings,
        retrievedAt,
      });
      if (reviewOutcome.queued) queuedForReviewCount += 1;
      if (reviewOutcome.hasPossibleDuplicate) possibleDuplicateCount += 1;
      if (reviewOutcome.autoPublished) autoPublishedCount += 1;

      continue;
    }

    // Repeated import of the same (source_id, source_record_id): never create a duplicate row.
    duplicateCount += 1;
    // The compact offline extract omits fields and may be older than live data.
    // Never remove richer fields or refresh last_seen_at from a replayed snapshot.
    if (params.insertOnly) continue;

    // Self-heal missing initial evidence if an older record somehow had 0 evidence rows.
    const evCountRow = await db
      .prepare('SELECT COUNT(*) AS cnt FROM business_evidence WHERE discovered_business_id = ?')
      .bind(existing.id)
      .first<{ cnt: number }>();
    if (Number(evCountRow?.cnt ?? 0) === 0) {
      const { stmts: healStmts } = buildInitialEvidenceStatements(db, {
        candidateId: existing.id,
        attribution,
        licenceReference,
        candidate,
        effectiveSourceTs,
        retrievedAt,
      });
      if (healStmts.length > 0) {
        await db.batch(healStmts);
        evidenceInsertedCount += healStmts.length;
      }
    }

    const prevTags = normalizeTagMap(existing.raw_source_data_json);
    const nextTags = normalizeTagMap(rawJson);
    const tagDiff = diffTagMaps(prevTags, nextTags);
    const changedFieldNames: string[] = [];

    const fieldComparisons: Array<[string, string | number | null, string | number | null]> = [
      ['name', existing.name, candidate.name],
      ['category', existing.category, candidate.category],
      ['subcategory', existing.subcategory, candidate.subcategory],
      ['state', existing.state, candidate.state],
      ['lga', existing.lga, candidate.lga],
      ['city', existing.city, candidate.city],
      ['address', existing.address, candidate.address],
      ['phone', existing.phone, candidate.phone],
      ['secondary_phone', existing.secondary_phone, candidate.secondaryPhone],
      ['email', existing.email, candidate.email],
      ['website', existing.website, candidate.website],
      ['latitude', existing.latitude, candidate.latitude],
      ['longitude', existing.longitude, candidate.longitude],
      ['opening_hours', existing.opening_hours, candidate.openingHours],
      ['description', existing.description, candidate.description],
    ];

    for (const [field, before, after] of fieldComparisons) {
      if (before !== after) {
        changedFieldNames.push(field);
      }
    }

    const hasTagChanges = Object.keys(tagDiff).length > 0;
    const hasChanges = hasTagChanges || changedFieldNames.length > 0;

    if (!hasChanges) {
      await db
        .prepare(
          `UPDATE discovered_businesses
           SET last_seen_at = CASE WHEN ? > last_seen_at THEN ? ELSE last_seen_at END,
               last_checked_at = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .bind(retrievedAt, retrievedAt, retrievedAt, retrievedAt, existing.id)
        .run();
      continue;
    }

    updatedCount += 1;

    // Build diff evidence statements and execute candidate update + diff evidence atomically in one batch.
    const diffStmts: D1PreparedStatement[] = [];
    if (hasTagChanges) {
      diffStmts.push(
        db
          .prepare(
            `INSERT INTO business_evidence (
              id, discovered_business_id, source_id, evidence_type, field_name,
              evidence_value, source_url, source_record_id, source_timestamp,
              collected_at, confidence, licence_reference, attribution_text,
              notes, created_at
            ) VALUES (?, ?, ?, 'source_record', 'osm_tags_diff', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            `bev_${crypto.randomUUID()}`,
            existing.id,
            attribution.sourceId,
            JSON.stringify(tagDiff),
            candidate.sourceUrl,
            candidate.sourceRecordId,
            effectiveSourceTs,
            retrievedAt,
            candidate.confidenceScore,
            licenceReference,
            attribution.attributionText,
            `Detected updated source tags (${Object.keys(tagDiff).join(', ')}) on re-import.`,
            retrievedAt,
          ),
      );
    }

    for (const fieldName of changedFieldNames) {
      const nextVal = (() => {
        const entry = fieldComparisons.find(([f]) => f === fieldName);
        return entry?.[2] === null || entry?.[2] === undefined ? null : String(entry[2]);
      })();
      diffStmts.push(
        db
          .prepare(
            `INSERT INTO business_evidence (
              id, discovered_business_id, source_id, evidence_type, field_name,
              evidence_value, source_url, source_record_id, source_timestamp,
              collected_at, confidence, licence_reference, attribution_text,
              notes, created_at
            ) VALUES (?, ?, ?, 'field_extraction', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            `bev_${crypto.randomUUID()}`,
            existing.id,
            attribution.sourceId,
            fieldName,
            nextVal,
            candidate.sourceUrl,
            candidate.sourceRecordId,
            effectiveSourceTs,
            retrievedAt,
            candidate.confidenceScore,
            licenceReference,
            attribution.attributionText,
            `Field "${fieldName}" changed on re-import; previous evidence preserved.`,
            retrievedAt,
          ),
      );
    }

    const updateModernStmt = db
      .prepare(
        `UPDATE discovered_businesses
         SET source_record_type = ?,
             source_url = ?,
             name = ?,
             normalized_name = ?,
             category = ?,
             subcategory = ?,
             state = ?,
             lga = ?,
             city = ?,
             address = ?,
             phone = ?,
             secondary_phone = ?,
             email = ?,
             website = ?,
             latitude = ?,
             longitude = ?,
             opening_hours = ?,
             description = ?,
             raw_source_data_json = ?,
             normalized_data_json = ?,
             identity_hash = ?,
             attribution_text = COALESCE(attribution_text, ?),
             source_licence_url = COALESCE(source_licence_url, ?),
             canonical_domain = ?,
             normalized_phone = ?,
             last_seen_at = CASE WHEN ? > last_seen_at THEN ? ELSE last_seen_at END,
             last_checked_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        candidate.sourceRecordType,
        candidate.sourceUrl,
        candidate.name,
        candidate.normalizedName,
        candidate.category,
        candidate.subcategory,
        candidate.state,
        candidate.lga,
        candidate.city,
        candidate.address,
        candidate.phone,
        candidate.secondaryPhone,
        candidate.email,
        candidate.website,
        candidate.latitude,
        candidate.longitude,
        candidate.openingHours,
        candidate.description,
        rawJson,
        normalizedJson,
        candidate.identityHash,
        attribution.attributionText,
        attribution.licenceUrl,
        canonicalDomain,
        normalizedPhone,
        retrievedAt,
        retrievedAt,
        retrievedAt,
        retrievedAt,
        existing.id,
      );

    try {
      await db.batch([updateModernStmt, ...diffStmts]);
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
      const updateLegacyStmt = db
        .prepare(
          `UPDATE discovered_businesses
           SET source_record_type = ?,
               source_url = ?,
               name = ?,
               normalized_name = ?,
               category = ?,
               subcategory = ?,
               state = ?,
               lga = ?,
               city = ?,
               address = ?,
               phone = ?,
               secondary_phone = ?,
               email = ?,
               website = ?,
               latitude = ?,
               longitude = ?,
               opening_hours = ?,
               description = ?,
               raw_source_data_json = ?,
               normalized_data_json = ?,
               identity_hash = ?,
               last_seen_at = CASE WHEN ? > last_seen_at THEN ? ELSE last_seen_at END,
               last_checked_at = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          candidate.sourceRecordType,
          candidate.sourceUrl,
          candidate.name,
          candidate.normalizedName,
          candidate.category,
          candidate.subcategory,
          candidate.state,
          candidate.lga,
          candidate.city,
          candidate.address,
          candidate.phone,
          candidate.secondaryPhone,
          candidate.email,
          candidate.website,
          candidate.latitude,
          candidate.longitude,
          candidate.openingHours,
          candidate.description,
          rawJson,
          normalizedJson,
          candidate.identityHash,
          retrievedAt,
          retrievedAt,
          retrievedAt,
          retrievedAt,
          existing.id,
        );
      await db.batch([updateLegacyStmt, ...diffStmts]);
    }

    evidenceInsertedCount += diffStmts.length;

    // Re-evaluate verification & controlled publishing when an unreviewed candidate receives updates/evidence
    // (never overwrite human-decided approved, rejected, merged, or archived records).
    if (existing.review_status === 'pending' || existing.review_status === 'needs_review') {
      const topMatches = await findCrossSourceMatches(db, lookup, {
        candidateId: existing.id,
        sourceId: attribution.sourceId,
        candidate,
        normalizedPhone,
        canonicalDomain,
      });

      const linkOutcome = await persistIdentityLinks(db, {
        candidateId: existing.id,
        matches: topMatches,
        retrievedAt,
      });
      identityLinksCreatedCount += linkOutcome.linksCreated;

      const reviewOutcome = await runVerificationAndPublishingGate(db, {
        candidateId: existing.id,
        sourceId: attribution.sourceId,
        candidate,
        topMatches,
        corroboratingPeerIds: linkOutcome.corroboratingPeerIds,
        evidenceIds: [],
        botSettings,
        retrievedAt,
      });
      if (reviewOutcome.autoPublished) autoPublishedCount += 1;
    }
  }

  return {
    discoveredCount: candidates.length,
    acceptedCount,
    rejectedCount,
    rejectionReasons,
    duplicateCount,
    updatedCount,
    evidenceInsertedCount,
    identityLinksCreatedCount,
    queuedForReviewCount,
    possibleDuplicateCount,
    autoPublishedCount,
  };
}
