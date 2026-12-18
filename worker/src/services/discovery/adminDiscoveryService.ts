/**
 * Administrative Business Intelligence service powering `/api/v1/admin/discovery/*`.
 *
 * Enforces:
 * - Admin-only access (called exclusively behind `requireAdmin`).
 * - Immutable audit logging (`audit_log`) and field change tracking (`business_change_history`).
 * - Safe controlled publishing, duplicate merging, branch separation, relocation updates,
 *   closure confirmation, and archive restoration without destroying historical evidence.
 */
import { cleanEmail, cleanPhone, cleanText, safeHttpUrl, ValidationError } from '../../lib/validation';
import type { AuthSessionUser, Bindings, DiscoveryQueueBinding } from '../../types';
import {
  getDiscoveryBotSettings,
  recordBusinessChangeHistory,
  updateDiscoveryBotSettings,
  type DiscoveryBotSettings,
} from './botSettingsService';
import { parseDiscoveryConfig } from './config';
import { readNationalScan } from './nationalScan';
import { resolveOsmEndpoint } from './sources/osmSource';
import { getNationalCoverageSummary, getNigeriaStateRef } from './coverageEngine';
import {
  createDiscoveryJob,
  enqueueDiscoveryJob,
  recoverStaleRunningJobs,
  recoverUndispatchedJobs,
  retryDiscoveryJob,
} from './jobService';
import { ensureMonitoringRecord } from './monitoring';
import { extractCanonicalDomain, normalizeNigerianPhone } from './normalization';
import { getSourceRateLimitSnapshots } from './rateLimiter';
import { ensureDefaultDiscoverySources } from './sources/registry';

function auditStmt(
  db: D1Database,
  admin: AuthSessionUser,
  action: string,
  targetType: string,
  targetId: string,
  summary: string,
  now: number,
) {
  return db
    .prepare(
      `INSERT INTO audit_log (id, admin_id, admin_email, action, target_type, target_id, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(crypto.randomUUID(), admin.id, admin.email, action, targetType, targetId, summary.slice(0, 500), now);
}

export async function getAdminDiscoveryOverview(db: D1Database, env?: Bindings) {
  await ensureDefaultDiscoverySources(db);
  const now = Date.now();

  const [
    discCountsRow,
    reviewCountsRow,
    jobCountsRow,
    evidenceCountRow,
    monitoringCountsRow,
    cooldownCellsRow,
    sourcesRes,
    coverage,
    settings,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT
           COUNT(*) AS total_discovered,
           SUM(CASE WHEN lifecycle_status = 'published' AND review_status = 'approved' THEN 1 ELSE 0 END) AS published_count,
           SUM(CASE WHEN lifecycle_status IN ('discovered', 'pending_verification') THEN 1 ELSE 0 END) AS awaiting_verification,
           SUM(CASE WHEN review_status = 'needs_review' OR lifecycle_status = 'pending_admin_review' THEN 1 ELSE 0 END) AS awaiting_review,
           SUM(CASE WHEN review_status = 'duplicate' OR lifecycle_status = 'duplicate' THEN 1 ELSE 0 END) AS duplicate_count,
           SUM(CASE WHEN lifecycle_status IN ('potentially_outdated', 'under_investigation') THEN 1 ELSE 0 END) AS potentially_outdated,
           SUM(CASE WHEN lifecycle_status IN ('confirmed_closed', 'archived') THEN 1 ELSE 0 END) AS confirmed_closures
         FROM discovered_businesses`,
      )
      .first<{
        total_discovered: number;
        published_count: number;
        awaiting_verification: number;
        awaiting_review: number;
        duplicate_count: number;
        potentially_outdated: number;
        confirmed_closures: number;
      }>(),
    db
      .prepare(
        `SELECT
           SUM(CASE WHEN review_status = 'pending' THEN 1 ELSE 0 END) AS pending_reviews,
           SUM(CASE WHEN review_status = 'pending' AND review_reason = 'possible_duplicate' THEN 1 ELSE 0 END) AS duplicate_candidates,
           SUM(CASE WHEN review_status = 'pending' AND review_reason IN ('suspected_closure', 'suspected_relocation', 'conflicting_data', 'manual_escalation') THEN 1 ELSE 0 END) AS pending_monitoring_reviews
         FROM bot_review_queue`,
      )
      .first<{
        pending_reviews: number;
        duplicate_candidates: number;
        pending_monitoring_reviews: number;
      }>(),
    db
      .prepare(
        `SELECT
           COUNT(*) AS total_jobs,
           SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS pending_jobs,
           SUM(CASE WHEN status IN ('queued', 'running') THEN 1 ELSE 0 END) AS running_jobs,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_jobs,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_jobs,
           SUM(CASE WHEN status = 'partially_completed' THEN 1 ELSE 0 END) AS partially_completed_jobs,
           SUM(CASE WHEN attempts > 1 THEN 1 ELSE 0 END) AS retried_jobs,
           SUM(discovered_count) AS sum_discovered,
           SUM(accepted_count) AS sum_accepted,
           SUM(rejected_count) AS sum_rejected,
           SUM(duplicate_count) AS sum_duplicate,
           AVG(CASE WHEN started_at IS NOT NULL AND completed_at IS NOT NULL AND completed_at >= started_at THEN (completed_at - started_at) ELSE NULL END) AS avg_processing_ms
         FROM discovery_jobs`,
      )
      .first<{
        total_jobs: number;
        pending_jobs: number;
        running_jobs: number;
        failed_jobs: number;
        completed_jobs: number;
        partially_completed_jobs: number;
        retried_jobs: number;
        sum_discovered: number;
        sum_accepted: number;
        sum_rejected: number;
        sum_duplicate: number;
        avg_processing_ms: number | null;
      }>(),
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM business_evidence`)
      .first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT
           COUNT(*) AS total_monitored,
           SUM(CASE WHEN health_status NOT IN ('archived', 'confirmed_closed') AND next_check_at <= ? THEN 1 ELSE 0 END) AS checks_due,
           SUM(verification_attempts) AS total_checks_completed,
           SUM(CASE WHEN health_status IN ('watch', 'potentially_outdated') THEN 1 ELSE 0 END) AS watch_or_outdated,
           SUM(CASE WHEN health_status = 'relocated' THEN 1 ELSE 0 END) AS relocation_alerts,
           SUM(CASE WHEN health_status = 'under_investigation' THEN 1 ELSE 0 END) AS closure_investigations,
           SUM(CASE WHEN health_status IN ('confirmed_closed', 'archived') THEN 1 ELSE 0 END) AS confirmed_closures
         FROM business_monitoring`,
      )
      .bind(now)
      .first<{
        total_monitored: number;
        checks_due: number;
        total_checks_completed: number;
        watch_or_outdated: number;
        relocation_alerts: number;
        closure_investigations: number;
        confirmed_closures: number;
      }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT
           COUNT(*) AS scanned_cells,
           SUM(CASE WHEN next_scan_after IS NOT NULL AND next_scan_after > ? THEN 1 ELSE 0 END) AS cells_in_cooldown
         FROM discovery_coverage_cells`,
      )
      .bind(now)
      .first<{ scanned_cells: number; cells_in_cooldown: number }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT id, name, source_type, base_url, licence_name, licence_url, attribution_text,
                permission_status, enabled, rate_limit_per_minute, integration_type,
                health_status, reliability_score, consecutive_failures, circuit_open_until,
                last_successful_sync, last_failed_sync, last_error, updated_at
         FROM discovery_sources
         ORDER BY enabled DESC, name ASC`,
      )
      .all(),
    getNationalCoverageSummary(db),
    getDiscoveryBotSettings(db),
  ]);

  // Query Migration 0006 outbox dispatch metrics gracefully (optional on pre-0006 DBs)
  const outboxCounts = await db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'queued' AND dispatch_status IN ('pending_dispatch', 'dispatch_failed') THEN 1 ELSE 0 END) AS undispatched_jobs,
         SUM(CASE WHEN status = 'queued' AND dispatch_status = 'paused_deferred' THEN 1 ELSE 0 END) AS paused_deferred_jobs
       FROM discovery_jobs`,
    )
    .first<{ undispatched_jobs: number; paused_deferred_jobs: number }>()
    .catch(() => null);

  const rawSources = (sourcesRes.results ?? []) as Array<Record<string, unknown>>;
  const rateLimitSnapshots = await getSourceRateLimitSnapshots(
    db,
    rawSources.map((s) => ({
      id: String(s.id),
      rateLimitPerMinute: Number(s.rate_limit_per_minute) || 30,
    })),
    now,
  );

  const scan = await readNationalScan(db);
  const runtime = parseDiscoveryConfig(env ?? {});
  let endpointReady = false;
  try {
    resolveOsmEndpoint(env ?? {});
    endpointReady = true;
  } catch { /* Omit both endpoint details and credentials from the UI. */ }
  const usage = await db.prepare('SELECT calls FROM discovery_ai_usage WHERE utc_day = ?')
    .bind(new Date(now).toISOString().slice(0, 10)).first<{ calls: number }>().catch(() => null);
  const memberListings = coverage.totalMembers;
  const publishedBotListings = Number(discCountsRow?.published_count ?? 0);

  return {
    automation: {
      schedulingEnabled: runtime.schedulerEnabled && Boolean(env?.DISCOVERY_QUEUE),
      dryRun: runtime.dryRun,
      endpointReady,
      scan,
      geminiConfigured: Boolean(env?.GEMINI_API_KEY?.trim()),
      aiCallsToday: usage?.calls ?? 0,
    },
    metrics: {
      totalAuthenticListings: memberListings + publishedBotListings,
      memberListings,
      newlyDiscovered: Number(discCountsRow?.total_discovered ?? 0),
      businessesPublished: publishedBotListings,
      awaitingVerification: Number(discCountsRow?.awaiting_verification ?? 0),
      awaitingReview: Math.max(
        Number(discCountsRow?.awaiting_review ?? 0),
        Number(reviewCountsRow?.pending_reviews ?? 0),
      ),
      duplicateCandidates: Math.max(
        Number(discCountsRow?.duplicate_count ?? 0),
        Number(reviewCountsRow?.duplicate_candidates ?? 0),
      ),
      potentiallyOutdated: Number(discCountsRow?.potentially_outdated ?? 0),
      confirmedClosures: Number(discCountsRow?.confirmed_closures ?? 0),
      discoveryJobsRunning: Number(jobCountsRow?.running_jobs ?? 0),
      failedJobs: Number(jobCountsRow?.failed_jobs ?? 0),
      completedJobs: Number(jobCountsRow?.completed_jobs ?? 0),
      totalJobs: Number(jobCountsRow?.total_jobs ?? 0),
      pendingJobs: Number(jobCountsRow?.pending_jobs ?? 0),
      partiallyCompletedJobs: Number(jobCountsRow?.partially_completed_jobs ?? 0),
      retriedJobs: Number(jobCountsRow?.retried_jobs ?? 0),
      undispatchedJobs: Number(outboxCounts?.undispatched_jobs ?? 0),
      pausedDeferredJobs: Number(outboxCounts?.paused_deferred_jobs ?? 0),
      averageProcessingMs:
        jobCountsRow?.avg_processing_ms !== null && jobCountsRow?.avg_processing_ms !== undefined
          ? Math.round(Number(jobCountsRow.avg_processing_ms))
          : 0,
      totalCandidatesDiscovered: Number(jobCountsRow?.sum_discovered ?? 0),
      totalCandidatesAccepted: Number(jobCountsRow?.sum_accepted ?? 0),
      totalCandidatesRejected: Number(jobCountsRow?.sum_rejected ?? 0),
      totalDuplicates: Number(jobCountsRow?.sum_duplicate ?? 0),
      totalEvidenceRecords: Number(evidenceCountRow?.cnt ?? 0),
      businessesMonitored: Number(monitoringCountsRow?.total_monitored ?? 0),
      monitoringChecksDue: Number(monitoringCountsRow?.checks_due ?? 0),
      monitoringChecksCompleted: Number(monitoringCountsRow?.total_checks_completed ?? 0),
      relocationAlerts: Number(monitoringCountsRow?.relocation_alerts ?? 0),
      closureInvestigations: Number(monitoringCountsRow?.closure_investigations ?? 0),
      pendingMonitoringReviews: Number(reviewCountsRow?.pending_monitoring_reviews ?? 0),
      cellsScanned: Number(cooldownCellsRow?.scanned_cells ?? 0),
      cellsInCooldown: Number(cooldownCellsRow?.cells_in_cooldown ?? 0),
    },
    sources: rawSources.map((s) => {
      const id = String(s.id);
      const rateSnap = rateLimitSnapshots.get(id);
      return {
        id,
        name: String(s.name),
        sourceType: String(s.source_type),
        baseUrl: String(s.base_url),
        licenceName: String(s.licence_name),
        licenceUrl: s.licence_url ? String(s.licence_url) : null,
        attributionText: s.attribution_text ? String(s.attribution_text) : null,
        permissionStatus: String(s.permission_status),
        enabled: Boolean(s.enabled),
        rateLimitPerMinute: Number(s.rate_limit_per_minute) || 30,
        requestsInCurrentMinute: rateSnap?.requestsInWindow ?? 0,
        remainingInCurrentMinute: rateSnap?.remainingInWindow ?? (Number(s.rate_limit_per_minute) || 30),
        activeInFlight: rateSnap?.activeInFlight ?? 0,
        integrationType: String(s.integration_type ?? 'api'),
        healthStatus: String(s.health_status ?? 'unknown'),
        reliabilityScore: Number(s.reliability_score ?? 0.65),
        consecutiveFailures: Number(s.consecutive_failures ?? 0),
        circuitOpenUntil: s.circuit_open_until ? Number(s.circuit_open_until) : null,
        lastSuccessfulSync: s.last_successful_sync ? Number(s.last_successful_sync) : null,
        lastFailedSync: s.last_failed_sync ? Number(s.last_failed_sync) : null,
        lastError: s.last_error ? String(s.last_error) : null,
      };
    }),
    coverage,
    settings,
  };
}

export async function listAdminReviewQueue(
  db: D1Database,
  options: { status?: string; limit?: number } = {},
) {
  const limit = Math.min(100, Math.max(1, options.limit ?? 50));
  const status = options.status ?? 'pending';

  const queueRes = await db
    .prepare(
      `SELECT q.*,
              b.name AS business_name, b.state AS business_state, b.lga AS business_lga,
              b.website AS business_website, b.phone AS business_phone,
              json_extract(q.evidence_refs_json, '$[0].detail') AS signal_detail,
              d.name AS candidate_name,
              d.category AS candidate_category,
              d.state AS candidate_state,
              d.lga AS candidate_lga,
              d.address AS candidate_address,
              d.phone AS candidate_phone,
              d.website AS candidate_website,
              d.email AS candidate_email,
              d.opening_hours AS candidate_opening_hours,
              d.source_id AS candidate_source_id,
              d.source_url AS candidate_source_url,
              d.verification_tier AS candidate_verification_tier,
              d.verification_notes AS candidate_verification_notes,
              d.lifecycle_status AS candidate_lifecycle_status,
              d.corroborating_source_count AS candidate_source_count,
              d.attribution_text AS candidate_attribution
       FROM bot_review_queue q
       LEFT JOIN discovered_businesses d ON d.id = q.discovered_business_id
       LEFT JOIN businesses b ON b.id = q.business_id
       WHERE (? = 'all' OR q.review_status = ?)
       ORDER BY q.created_at DESC
       LIMIT ?`,
    )
    .bind(status, status, limit)
    .all<Record<string, unknown>>();

  const items = [];
  for (const row of queueRes.results ?? []) {
    const discId = row.discovered_business_id ? String(row.discovered_business_id) : null;
    let evidence: Array<Record<string, unknown>> = [];
    if (discId) {
      const evRes = await db
        .prepare(
          `SELECT id, source_id, evidence_type, field_name, evidence_value, source_url,
                  confidence, attribution_text, licence_reference, notes, collected_at
           FROM business_evidence
           WHERE discovered_business_id = ?
           ORDER BY collected_at DESC
           LIMIT 25`,
        )
        .bind(discId)
        .all<Record<string, unknown>>();
      evidence = evRes.results ?? [];
    }

    let duplicateCandidates: unknown[] = [];
    try {
      duplicateCandidates = JSON.parse(String(row.duplicate_candidates_json ?? '[]'));
    } catch {
      duplicateCandidates = [];
    }

    items.push({
      id: String(row.id),
      discoveredBusinessId: discId,
      businessId: row.business_id ? String(row.business_id) : null,
      reviewReason: String(row.review_reason),
      signalDetail: row.signal_detail ? String(row.signal_detail) : null,
      business: row.business_id ? {
        name: String(row.business_name), state: String(row.business_state), lga: String(row.business_lga),
        website: row.business_website ? String(row.business_website) : null,
        phone: row.business_phone ? String(row.business_phone) : null,
      } : null,
      confidenceScore: Number(row.confidence_score ?? 0),
      suggestedAction: String(row.suggested_action),
      reviewStatus: String(row.review_status),
      adminDecision: row.admin_decision ? String(row.admin_decision) : null,
      adminNote: row.admin_note ? String(row.admin_note) : null,
      createdAt: Number(row.created_at),
      candidate: discId
        ? {
            id: discId,
            name: String(row.candidate_name ?? ''),
            category: row.candidate_category ? String(row.candidate_category) : null,
            state: row.candidate_state ? String(row.candidate_state) : null,
            lga: row.candidate_lga ? String(row.candidate_lga) : null,
            address: row.candidate_address ? String(row.candidate_address) : null,
            phone: row.candidate_phone ? String(row.candidate_phone) : null,
            website: row.candidate_website ? String(row.candidate_website) : null,
            email: row.candidate_email ? String(row.candidate_email) : null,
            openingHours: row.candidate_opening_hours ? String(row.candidate_opening_hours) : null,
            sourceId: row.candidate_source_id ? String(row.candidate_source_id) : null,
            sourceUrl: row.candidate_source_url ? String(row.candidate_source_url) : null,
            verificationTier: String(row.candidate_verification_tier ?? 'discovered'),
            verificationNotes: row.candidate_verification_notes
              ? String(row.candidate_verification_notes)
              : null,
            lifecycleStatus: String(row.candidate_lifecycle_status ?? 'discovered'),
            corroboratingSourceCount: Number(row.candidate_source_count ?? 1),
            attributionText: row.candidate_attribution ? String(row.candidate_attribution) : null,
          }
        : null,
      duplicateCandidates,
      evidence,
    });
  }

  return items;
}

export type AdminReviewAction =
  | 'approve_publish'
  | 'reject'
  | 'merge_duplicate'
  | 'keep_separate_branch'
  | 'edit_candidate'
  | 'dismiss_alert'
  | 'request_verification'
  | 'confirm_relocation'
  | 'confirm_closure'
  | 'restore_archived';

export async function decideAdminReviewQueueItem(
  db: D1Database,
  admin: AuthSessionUser,
  reviewId: string,
  payload: {
    action: AdminReviewAction;
    targetId?: string;
    note?: string;
    edits?: {
      name?: string;
      category?: string;
      state?: string;
      lga?: string;
      address?: string;
      phone?: string;
      website?: string;
      email?: string;
    };
  },
) {
  const now = Date.now();
  const item = await db
    .prepare('SELECT * FROM bot_review_queue WHERE id = ?')
    .bind(reviewId)
    .first<{
      id: string;
      discovered_business_id: string | null;
      business_id: string | null;
      review_reason: string;
      review_status: string;
    }>();

  if (!item) {
    throw new ValidationError('Review queue task was not found.', 404, 'NOT_FOUND');
  }

  // Concurrency guard: prevent two administrators from applying conflicting terminal decisions
  // on the same review task (allow explicit restore_archived on already-approved/closed items).
  const isTerminalOpenCheck =
    payload.action !== 'restore_archived' && (payload.action !== 'edit_candidate' || item.review_reason === 'possible_duplicate');
  if (
    isTerminalOpenCheck &&
    item.review_status !== 'pending' &&
    item.review_status !== 'in_review'
  ) {
    throw new ValidationError(
      `Review queue task "${reviewId}" was already decided (current status: ${item.review_status}).`,
      409,
      'REVIEW_CONFLICT',
    );
  }

  const note = cleanText(payload.note ?? '', 500) || null;
  const discId = item.discovered_business_id;

  if (item.business_id && !discId && !['request_verification', 'dismiss_alert'].includes(payload.action)) {
    throw new ValidationError('Use the business moderation page for existing listings.', 400, 'INVALID_ACTION');
  }
  if (payload.action === 'dismiss_alert' && !item.business_id && item.review_reason !== 'manual_escalation') {
    throw new ValidationError('Only verification alerts can be dismissed.', 400, 'INVALID_ACTION');
  }
  if (payload.action === 'merge_duplicate') {
    const target = payload.targetId?.trim();
    if (!discId || !target || target === discId || item.review_reason !== 'possible_duplicate') {
      throw new ValidationError('Select one matching published listing.', 400, 'INVALID_TARGET');
    }
    const historyId = 'bch_' + crypto.randomUUID();
    const reason = `Merged into ${target}. ${note ?? ''}`.trim();
    const claimed = 'EXISTS (SELECT 1 FROM business_change_history WHERE id=?)';
    // The selected match must still be public and eligible. Never confirm all
    // links on a candidate as the same entity, especially other branches.
    const [claim] = await db.batch([
      db.prepare(`INSERT INTO business_change_history
        (id, discovered_business_id, field_changed, old_value, new_value, change_source,
         actor_id, actor_email, reason, applied_mode, created_at)
        SELECT ?,d.id,'lifecycle_status',d.lifecycle_status,'duplicate','admin_review',?,?,?,'admin_approved',?
        FROM discovered_businesses d JOIN bot_review_queue q ON q.discovered_business_id=d.id
        JOIN business_identity_links l ON l.discovered_business_id=d.id
        LEFT JOIN discovered_businesses t ON t.id=l.matched_discovered_business_id
        LEFT JOIN businesses b ON b.id=l.matched_business_id
        WHERE q.id=? AND q.review_status IN ('pending','in_review') AND d.id=? AND d.review_status='needs_review'
        AND d.published_business_id IS NULL AND l.decision!='distinct_branch' AND l.resolution_status='open'
        AND ((t.id=? AND t.review_status='approved' AND t.lifecycle_status='published' AND t.published_business_id IS NULL)
          OR (b.id=? AND b.status='approved')) LIMIT 1`)
        .bind(historyId,admin.id,admin.email,reason,now,reviewId,discId,target,target),
      db.prepare(`UPDATE discovered_businesses SET review_status='duplicate',lifecycle_status='duplicate',
        updated_at=? WHERE id=? AND ${claimed}`).bind(now,discId,historyId),
      db.prepare(`UPDATE business_identity_links SET resolution_status='confirmed_same_entity',
        decision='exact_duplicate',canonical_group_id=?,resolved_by=?,resolved_at=?,updated_at=?
        WHERE discovered_business_id=? AND (matched_discovered_business_id=? OR matched_business_id=?)
        AND resolution_status='open' AND decision!='distinct_branch' AND ${claimed}`)
        .bind('grp_'+target,admin.email,now,now,discId,target,target,historyId),
      db.prepare(`UPDATE bot_review_queue SET review_status='merged',admin_decision='merge_duplicate',
        admin_note=?,decided_by=?,decided_at=?,updated_at=? WHERE id=? AND ${claimed}`)
        .bind(reason,admin.email,now,now,reviewId,historyId),
      db.prepare(`INSERT INTO audit_log (id,admin_id,admin_email,action,target_type,target_id,summary,created_at)
        SELECT ?,?,?,'discovery.review.merge_duplicate','bot_review_queue',?,?,? WHERE ${claimed}`)
        .bind(crypto.randomUUID(),admin.id,admin.email,reviewId,reason.slice(0,500),now,historyId),
    ]);
    if (!claim.meta.changes) throw new ValidationError('This match is no longer available. Refresh the queue.',409,'REVIEW_CONFLICT');
    return { updated: true, reviewStatus: 'merged' };
  }
  // Only take ownership after validating edits. A failed form submission
  // must not prevent the scheduled review from processing an untouched task.
  async function reserveManualReview() {
    if (!discId || !item || item.review_reason !== 'possible_duplicate' || item.review_status !== 'pending') return;
    const reserved = await db.prepare(`UPDATE bot_review_queue SET review_status='in_review',updated_at=?
      WHERE id=? AND review_status='pending'`).bind(now,reviewId).run();
    if (!reserved.meta.changes) throw new ValidationError('Refresh the review queue.',409,'REVIEW_CONFLICT');
    item.review_status = 'in_review';
  }
  if (discId && payload.edits && payload.action !== 'dismiss_alert') {
    const e = payload.edits;
    const existing = await db
      .prepare('SELECT name, category, state, lga, address, phone, website, email FROM discovered_businesses WHERE id = ?')
      .bind(discId)
      .first<Record<string, string | null>>();

    if (existing) {
      const nextName = e.name ? cleanText(e.name, 140) : existing.name;
      const nextCat = e.category ? cleanText(e.category, 60) : existing.category;
      const nextState = e.state ? cleanText(e.state, 60) : existing.state;
      const nextLga = e.lga !== undefined ? cleanText(e.lga, 80) || null : existing.lga;
      const nextAddr = e.address !== undefined ? cleanText(e.address, 240) || null : existing.address;
      const nextPhone = e.phone !== undefined ? (cleanPhone(e.phone) || null) : existing.phone;
      const nextNormPhone = nextPhone ? (normalizeNigerianPhone(nextPhone)?.e164 ?? null) : null;
      let nextWebsite = existing.website;
      if (e.website !== undefined) {
        const trimmedWebsite = e.website.trim();
        if (!trimmedWebsite) {
          nextWebsite = null;
        } else {
          const validUrl = safeHttpUrl(trimmedWebsite, { max: 300 });
          if (!validUrl) {
            throw new ValidationError(
              'Website must be a valid http:// or https:// URL.',
              400,
              'INVALID_URL',
            );
          }
          nextWebsite = validUrl;
        }
      }
      const nextDomain = nextWebsite ? extractCanonicalDomain(nextWebsite) : null;
      const nextEmail = e.email !== undefined ? (cleanEmail(e.email) || null) : existing.email;
      await reserveManualReview();

      await db
        .prepare(
          `UPDATE discovered_businesses
           SET name = ?, category = ?, state = ?, lga = ?, address = ?,
               phone = ?, normalized_phone = ?, website = ?, canonical_domain = ?, email = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          nextName,
          nextCat,
          nextState,
          nextLga,
          nextAddr,
          nextPhone,
          nextNormPhone,
          nextWebsite,
          nextDomain,
          nextEmail,
          now,
          discId,
        )
        .run();

      await recordBusinessChangeHistory(db, {
        discoveredBusinessId: discId,
        fieldChanged: 'admin_edit',
        oldValue: JSON.stringify(existing),
        newValue: JSON.stringify({
          name: nextName,
          category: nextCat,
          state: nextState,
          lga: nextLga,
          address: nextAddr,
          phone: nextPhone,
          website: nextWebsite,
        }),
        changeSource: 'admin_review',
        actorId: admin.id,
        actorEmail: admin.email,
        reason: note ?? 'Admin updated candidate fields during review.',
        appliedMode: 'admin_approved',
        now,
      });
    }
  }

  await reserveManualReview();
  let nextQueueStatus = 'approved';
  let summary = `Admin ${payload.action} on review item ${reviewId}`;

  switch (payload.action) {
    case 'approve_publish':
    case 'keep_separate_branch': {
      if (discId) {
        await db
          .prepare(
            `UPDATE discovered_businesses
             SET review_status = 'approved',
                 lifecycle_status = 'published',
                 verification_tier = CASE
                   WHEN verification_tier = 'discovered' THEN 'evidence_checked'
                   ELSE verification_tier
                 END,
                 verified_at = ?,
                 verification_notes = COALESCE(?, verification_notes),
                 updated_at = ?
             WHERE id = ?`,
          )
          .bind(now, note, now, discId)
          .run();

        await ensureMonitoringRecord(db, { discoveredBusinessId: discId, now });
        if (payload.action === 'keep_separate_branch') {
          await db
            .prepare(
              `UPDATE business_identity_links
               SET resolution_status = 'confirmed_distinct_branch', decision = 'distinct_branch',
                   canonical_group_id = 'grp_' || discovered_business_id,
                   resolved_by = ?,
                   resolved_at = ?,
                   updated_at = ?
               WHERE discovered_business_id = ? AND resolution_status = 'open'`,
            )
            .bind(admin.email, now, now, discId)
            .run()
            .catch(() => {});
        }
        await recordBusinessChangeHistory(db, {
          discoveredBusinessId: discId,
          fieldChanged: 'lifecycle_status',
          oldValue: 'pending_admin_review',
          newValue: 'published',
          changeSource: 'admin_review',
          actorId: admin.id,
          actorEmail: admin.email,
          reason: note ?? `Approved via ${payload.action}.`,
          appliedMode: 'admin_approved',
          now,
        });
      }
      nextQueueStatus = 'approved';
      summary = `Published discovered candidate ${discId ?? reviewId}`;
      break;
    }

    case 'reject': {
      if (discId) {
        await db
          .prepare(
            `UPDATE discovered_businesses
             SET review_status = 'rejected',
                 lifecycle_status = 'rejected',
                 verification_notes = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .bind(note ?? 'Rejected by administrator.', now, discId)
          .run();
        await recordBusinessChangeHistory(db, {
          discoveredBusinessId: discId,
          fieldChanged: 'lifecycle_status',
          oldValue: 'pending_admin_review',
          newValue: 'rejected',
          changeSource: 'admin_review',
          actorId: admin.id,
          actorEmail: admin.email,
          reason: note ?? 'Rejected candidate.',
          appliedMode: 'admin_approved',
          now,
        });
      }
      nextQueueStatus = 'rejected';
      summary = `Rejected candidate ${discId ?? reviewId}`;
      break;
    }

    case 'dismiss_alert': {
      nextQueueStatus = 'dismissed';
      summary = `Dismissed verification alert for ${item.business_id ?? discId}`;
      break;
    }
    case 'request_verification': {
      if (discId && item.review_reason !== 'manual_escalation') {
        await db
          .prepare(
            `UPDATE discovered_businesses
             SET lifecycle_status = CASE WHEN lifecycle_status = 'published' THEN 'published' ELSE 'pending_verification' END,
                 verification_notes = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .bind(note ?? 'Additional verification requested by admin.', now, discId)
          .run();
      }
      nextQueueStatus = 'in_review';
      summary = `Requested additional verification for ${discId ?? reviewId}`;
      break;
    }

    case 'confirm_relocation': {
      if (discId) {
        await db
          .prepare(
            `UPDATE discovered_businesses
             SET lifecycle_status = 'published',
                 review_status = 'approved',
                 verification_notes = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .bind(note ?? 'Relocation confirmed and address updated by admin.', now, discId)
          .run();
        await db
          .prepare(
            `UPDATE business_monitoring
             SET health_status = 'healthy',
                 consecutive_failures = 0,
                 closure_signal_count = 0,
                 monitoring_notes = ?,
                 updated_at = ?
             WHERE discovered_business_id = ?`,
          )
          .bind(note ?? 'Relocation confirmed by admin.', now, discId)
          .run();
        await recordBusinessChangeHistory(db, {
          discoveredBusinessId: discId,
          fieldChanged: 'relocation_confirmed',
          oldValue: 'relocated',
          newValue: 'published',
          changeSource: 'admin_review',
          actorId: admin.id,
          actorEmail: admin.email,
          reason: note ?? 'Admin confirmed business relocation.',
          appliedMode: 'admin_approved',
          now,
        });
      }
      nextQueueStatus = 'approved';
      summary = `Confirmed relocation for ${discId ?? reviewId}`;
      break;
    }

    case 'confirm_closure': {
      if (discId) {
        await db
          .prepare(
            `UPDATE discovered_businesses
             SET lifecycle_status = 'archived',
                 review_status = 'archived',
                 verification_notes = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .bind(note ?? 'Confirmed permanently closed by administrator.', now, discId)
          .run();
        await db
          .prepare(
            `UPDATE business_monitoring
             SET health_status = 'archived',
                 last_known_status = 'confirmed_closed',
                 monitoring_notes = ?,
                 updated_at = ?
             WHERE discovered_business_id = ?`,
          )
          .bind(note ?? 'Confirmed closed and archived by administrator.', now, discId)
          .run();
        await recordBusinessChangeHistory(db, {
          discoveredBusinessId: discId,
          fieldChanged: 'lifecycle_status',
          oldValue: 'under_investigation',
          newValue: 'archived',
          changeSource: 'admin_review',
          actorId: admin.id,
          actorEmail: admin.email,
          reason: note ?? 'Confirmed permanently closed and archived (history preserved).',
          appliedMode: 'admin_approved',
          now,
        });
      }
      nextQueueStatus = 'approved';
      summary = `Confirmed closure & archived ${discId ?? reviewId}`;
      break;
    }

    case 'restore_archived': {
      if (discId) {
        await db
          .prepare(
            `UPDATE discovered_businesses
             SET lifecycle_status = 'published',
                 review_status = 'approved',
                 verification_notes = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .bind(note ?? 'Restored from archive by administrator.', now, discId)
          .run();
        await db
          .prepare(
            `UPDATE business_monitoring
             SET health_status = 'healthy',
                 consecutive_failures = 0,
                 closure_signal_count = 0,
                 last_known_status = 'active',
                 monitoring_notes = ?,
                 updated_at = ?
             WHERE discovered_business_id = ?`,
          )
          .bind(note ?? 'Restored from archive.', now, discId)
          .run();
        await recordBusinessChangeHistory(db, {
          discoveredBusinessId: discId,
          fieldChanged: 'lifecycle_status',
          oldValue: 'archived',
          newValue: 'published',
          changeSource: 'admin_review',
          actorId: admin.id,
          actorEmail: admin.email,
          reason: note ?? 'Restored archived listing.',
          appliedMode: 'admin_approved',
          now,
        });
      }
      nextQueueStatus = 'approved';
      summary = `Restored archived listing ${discId ?? reviewId}`;
      break;
    }

    case 'edit_candidate': {
      nextQueueStatus = item.review_status;
      summary = `Edited candidate ${discId ?? reviewId}`;
      break;
    }
  }

  const queueUpdate = await db
    .prepare(
      isTerminalOpenCheck
        ? `UPDATE bot_review_queue
           SET review_status = ?,
               admin_decision = ?,
               admin_note = COALESCE(?, admin_note),
               decided_by = ?,
               decided_at = ?,
               updated_at = ?
           WHERE id = ? AND review_status IN ('pending', 'in_review')`
        : `UPDATE bot_review_queue
           SET review_status = ?,
               admin_decision = ?,
               admin_note = COALESCE(?, admin_note),
               decided_by = ?,
               decided_at = ?,
               updated_at = ?
           WHERE id = ?`,
    )
    .bind(nextQueueStatus, payload.action, note, admin.email, now, now, reviewId)
    .run();

  if (isTerminalOpenCheck && Number(queueUpdate.meta?.changes ?? 0) !== 1) {
    throw new ValidationError(
      `Review queue task "${reviewId}" was concurrently decided by another administrator.`,
      409,
      'REVIEW_CONFLICT',
    );
  }

  await auditStmt(
    db,
    admin,
    `discovery.review.${payload.action}`,
    'bot_review_queue',
    reviewId,
    summary,
    now,
  ).run();

  return { updated: true, reviewStatus: nextQueueStatus };
}

export async function updateAdminDiscoverySource(
  db: D1Database,
  admin: AuthSessionUser,
  sourceId: string,
  patch: {
    permissionStatus?: 'pending_review' | 'approved' | 'restricted' | 'rejected' | 'revoked';
    enabled?: boolean;
    rateLimitPerMinute?: number;
    resetCircuitBreaker?: boolean;
  },
) {
  const now = Date.now();
  const existing = await db
    .prepare('SELECT id, permission_status, enabled, rate_limit_per_minute FROM discovery_sources WHERE id = ?')
    .bind(sourceId)
    .first<{ id: string; permission_status: string; enabled: number; rate_limit_per_minute: number }>();

  if (!existing) {
    throw new ValidationError('Discovery source not found.', 404, 'NOT_FOUND');
  }

  const nextPermission = patch.permissionStatus ?? existing.permission_status;
  let nextEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled;
  if (nextPermission !== 'approved') {
    nextEnabled = 0; // Enforce DB CHECK constraint strictly
  }
  const nextRateLimit =
    patch.rateLimitPerMinute !== undefined
      ? Math.max(1, Math.min(300, Math.trunc(patch.rateLimitPerMinute)))
      : existing.rate_limit_per_minute;

  const stmts = [
    db
      .prepare(
        `UPDATE discovery_sources
         SET permission_status = ?,
             enabled = ?,
             rate_limit_per_minute = ?,
             consecutive_failures = CASE WHEN ? = 1 THEN 0 ELSE consecutive_failures END,
             circuit_open_until = CASE WHEN ? = 1 THEN NULL ELSE circuit_open_until END,
             health_status = CASE WHEN ? = 1 THEN 'healthy' ELSE health_status END,
             updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        nextPermission,
        nextEnabled,
        nextRateLimit,
        patch.resetCircuitBreaker ? 1 : 0,
        patch.resetCircuitBreaker ? 1 : 0,
        patch.resetCircuitBreaker ? 1 : 0,
        now,
        sourceId,
      ),
    auditStmt(
      db,
      admin,
      'discovery.source.update',
      'discovery_source',
      sourceId,
      `Source ${sourceId}: permission=${nextPermission}, enabled=${Boolean(nextEnabled)}, rateLimit=${nextRateLimit}/min`,
      now,
    ),
  ];

  await db.batch(stmts);
  return { id: sourceId, permissionStatus: nextPermission, enabled: Boolean(nextEnabled) };
}

export async function listAdminDiscoveryJobs(db: D1Database, limit = 50) {
  const safeLimit = Math.min(200, Math.max(1, limit));
  const res = await db
    .prepare(
      `SELECT id, source_id, job_type, country, state, lga, category, status, priority,
              attempts, discovered_count, processed_count, accepted_count, rejected_count,
              duplicate_count, error_count, error_message, created_at, started_at, completed_at
       FROM discovery_jobs
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .bind(safeLimit)
    .all<Record<string, unknown>>();
  return (res.results ?? []).map((r) => ({
    id: String(r.id),
    sourceId: String(r.source_id),
    jobType: String(r.job_type),
    state: r.state ? String(r.state) : null,
    lga: r.lga ? String(r.lga) : null,
    category: r.category ? String(r.category) : null,
    status: String(r.status),
    priority: Number(r.priority ?? 100),
    attempts: Number(r.attempts ?? 0),
    discoveredCount: Number(r.discovered_count ?? 0),
    processedCount: Number(r.processed_count ?? 0),
    acceptedCount: Number(r.accepted_count ?? 0),
    rejectedCount: Number(r.rejected_count ?? 0),
    duplicateCount: Number(r.duplicate_count ?? 0),
    errorCount: Number(r.error_count ?? 0),
    errorMessage: r.error_message ? String(r.error_message) : null,
    createdAt: Number(r.created_at),
    startedAt: r.started_at ? Number(r.started_at) : null,
    completedAt: r.completed_at ? Number(r.completed_at) : null,
  }));
}

export async function runManualAdminDiscoveryJob(
  db: D1Database,
  queue: DiscoveryQueueBinding | undefined,
  admin: AuthSessionUser,
  input: {
    sourceId: string;
    state: string;
    lga?: string;
    category?: string;
    maxResults?: number;
    endpointUrl?: string;
  },
) {
  const now = Date.now();
  const stateRef = getNigeriaStateRef(input.state);
  if (!stateRef) {
    throw new ValidationError(`Unknown Nigerian state "${input.state}".`, 400, 'INVALID_STATE');
  }

  const lga = cleanText(input.lga ?? '', 80) || stateRef.lgas[0] || stateRef.capital;
  const category = cleanText(input.category ?? '', 60) || undefined;

  const { job } = await createDiscoveryJob(db, {
    sourceId: input.sourceId,
    jobType: 'lga_sweep',
    country: 'Nigeria',
    state: stateRef.name,
    lga,
    category,
    geographicFilter: { bbox: stateRef.pilotBbox },
    searchParameters: {
      maxResults: Math.min(200, Math.max(1, Math.trunc(input.maxResults ?? 50))),
      endpointUrl: input.endpointUrl?.trim() || undefined,
      triggeredBy: admin.email,
    },
    priority: 25,
    requireApprovedSource: true,
    now,
  });

  let enqueued = false;
  if (queue) {
    await enqueueDiscoveryJob(db, queue, job.id, {
      correlationId: `admin:${admin.id}:${job.id}`,
      now,
    });
    enqueued = true;
  }

  await auditStmt(
    db,
    admin,
    'discovery.job.manual_run',
    'discovery_job',
    job.id,
    `Manual discovery job created for ${input.sourceId} (${stateRef.name} / ${lga})`,
    now,
  ).run();

  return { job, enqueued };
}

export async function retryAdminDiscoveryJob(
  db: D1Database,
  queue: DiscoveryQueueBinding | undefined,
  admin: AuthSessionUser,
  jobId: string,
) {
  const now = Date.now();
  let job;
  let enqueued = false;

  if (queue) {
    const res = await retryDiscoveryJob(db, queue, jobId, {
      resetAttempts: true,
      correlationId: `admin-retry:${admin.id}:${jobId}`,
      now,
    });
    job = res.job;
    enqueued = true;
  } else {
    await db
      .prepare(
        `UPDATE discovery_jobs
         SET status = 'queued', attempts = 0, completed_at = NULL, error_message = NULL, updated_at = ?
         WHERE id = ? AND status IN ('failed', 'partially_completed', 'queued')`,
      )
      .bind(now, jobId)
      .run();
    const row = await db.prepare('SELECT id, status, attempts FROM discovery_jobs WHERE id = ?').bind(jobId).first();
    if (!row) {
      throw new ValidationError('Discovery job not found.', 404, 'NOT_FOUND');
    }
    job = row;
  }

  await auditStmt(
    db,
    admin,
    'discovery.job.retry',
    'discovery_job',
    jobId,
    `Retried failed discovery job ${jobId}`,
    now,
  ).run();
  return { job, enqueued };
}

export async function recoverAdminDiscoveryJobs(
  db: D1Database,
  queue: DiscoveryQueueBinding | undefined,
  admin: AuthSessionUser,
  opts: { staleTimeoutMs?: number; limit?: number } = {},
) {
  const now = Date.now();
  const stale = await recoverStaleRunningJobs(db, {
    staleTimeoutMs: opts.staleTimeoutMs ?? 300_000,
    limit: opts.limit ?? 25,
    now,
  });

  const enqueuedStale: string[] = [];
  const errors: string[] = [];
  if (queue) {
    for (const jobId of stale.requeuedIds) {
      try {
        await enqueueDiscoveryJob(db, queue, jobId, {
          correlationId: `admin-recover:${admin.id}:${jobId}`,
          now,
        });
        enqueuedStale.push(jobId);
      } catch (err) {
        errors.push(`stale(${jobId}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  const outbox = queue
    ? await recoverUndispatchedJobs(db, queue, {
        limit: opts.limit ?? 25,
        includePausedDeferred: true,
        ignoreBackoff: true,
        correlationPrefix: `admin-outbox:${admin.id}`,
        now,
      })
    : { recoveredJobIds: [], failedJobIds: [], errors: [] };

  errors.push(...outbox.errors);

  await auditStmt(
    db,
    admin,
    'discovery.jobs.recover',
    'discovery_job',
    'batch',
    `Recovered stale=${stale.requeuedIds.length} (failed=${stale.failedIds.length}), outbox=${outbox.recoveredJobIds.length}`,
    now,
  ).run();

  return {
    recoveredStaleJobIds: stale.requeuedIds,
    failedStaleJobIds: stale.failedIds,
    enqueuedStaleJobIds: enqueuedStale,
    recoveredOutboxJobIds: outbox.recoveredJobIds,
    staleRecoveredCount: stale.requeuedIds.length,
    staleFailedCount: stale.failedIds.length,
    outboxDispatchedCount: outbox.recoveredJobIds.length,
    outboxFailedCount: outbox.failedJobIds.length,
    errors,
  };
}

export async function listAdminMonitoringRecords(db: D1Database, limit = 60) {
  const safeLimit = Math.min(200, Math.max(1, limit));
  const res = await db
    .prepare(
      `SELECT m.*,
              d.name AS discovered_name,
              d.state AS discovered_state,
              d.lga AS discovered_lga,
              d.lifecycle_status AS discovered_lifecycle,
              b.name AS business_name,
              b.state AS business_state,
              b.lga AS business_lga
       FROM business_monitoring m
       LEFT JOIN discovered_businesses d ON d.id = m.discovered_business_id
       LEFT JOIN businesses b ON b.id = m.business_id
       ORDER BY m.updated_at DESC
       LIMIT ?`,
    )
    .bind(safeLimit)
    .all<Record<string, unknown>>();

  return (res.results ?? []).map((r) => ({
    id: String(r.id),
    discoveredBusinessId: r.discovered_business_id ? String(r.discovered_business_id) : null,
    businessId: r.business_id ? String(r.business_id) : null,
    businessName: String(r.discovered_name ?? r.business_name ?? 'Unnamed listing'),
    state: String(r.discovered_state ?? r.business_state ?? ''),
    lga: String(r.discovered_lga ?? r.business_lga ?? ''),
    healthStatus: String(r.health_status),
    monitoringTier: String(r.monitoring_tier),
    checkIntervalDays: Number(r.check_interval_days ?? 30),
    verificationAttempts: Number(r.verification_attempts ?? 0),
    failedChecks: Number(r.failed_checks ?? 0),
    consecutiveFailures: Number(r.consecutive_failures ?? 0),
    closureSignalCount: Number(r.closure_signal_count ?? 0),
    lastKnownStatus: String(r.last_known_status ?? 'active'),
    monitoringNotes: r.monitoring_notes ? String(r.monitoring_notes) : null,
    lastVerifiedAt: r.last_verified_at ? Number(r.last_verified_at) : null,
    nextCheckAt: Number(r.next_check_at),
  }));
}

export async function actOnAdminMonitoringRecord(
  db: D1Database,
  admin: AuthSessionUser,
  monitoringId: string,
  action: 'confirm_closure' | 'confirm_relocation' | 'restore_archived' | 'mark_healthy',
  note?: string,
) {
  const now = Date.now();
  const row = await db
    .prepare('SELECT id, discovered_business_id, business_id, health_status FROM business_monitoring WHERE id = ?')
    .bind(monitoringId)
    .first<{ id: string; discovered_business_id: string | null; business_id: string | null; health_status: string }>();
  if (!row) throw new ValidationError('Monitoring record not found.', 404, 'NOT_FOUND');

  const cleanNote = cleanText(note ?? '', 500) || null;
  const nextHealth = action === 'confirm_closure' ? 'archived' : 'healthy';
  const nextLifecycle = action === 'confirm_closure' ? 'archived' : 'published';
  const nextReview = action === 'confirm_closure' ? 'archived' : 'approved';

  await db
    .prepare(
      `UPDATE business_monitoring
       SET health_status = ?,
           consecutive_failures = CASE WHEN ? = 'healthy' THEN 0 ELSE consecutive_failures END,
           closure_signal_count = CASE WHEN ? = 'healthy' THEN 0 ELSE closure_signal_count END,
           last_known_status = ?,
           monitoring_notes = COALESCE(?, monitoring_notes),
           updated_at = ?
       WHERE id = ?`,
    )
    .bind(nextHealth, nextHealth, nextHealth, nextLifecycle, cleanNote, now, monitoringId)
    .run();

  if (row.discovered_business_id) {
    await db
      .prepare(
        `UPDATE discovered_businesses
         SET lifecycle_status = ?,
             review_status = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .bind(nextLifecycle, nextReview, now, row.discovered_business_id)
      .run();
  }

  await recordBusinessChangeHistory(db, {
    discoveredBusinessId: row.discovered_business_id,
    businessId: row.business_id,
    fieldChanged: 'monitoring_action',
    oldValue: row.health_status,
    newValue: nextHealth,
    changeSource: 'admin_review',
    actorId: admin.id,
    actorEmail: admin.email,
    reason: cleanNote ?? `Admin executed ${action}.`,
    appliedMode: 'admin_approved',
    now,
  });

  await auditStmt(
    db,
    admin,
    `discovery.monitoring.${action}`,
    'business_monitoring',
    monitoringId,
    `Monitoring ${action} on ${monitoringId}`,
    now,
  ).run();

  return { updated: true, healthStatus: nextHealth };
}

export async function listAdminBotHistory(db: D1Database, limit = 100) {
  const safeLimit = Math.min(250, Math.max(1, limit));
  const res = await db
    .prepare(
      `SELECT id, discovered_business_id, business_id, field_changed, old_value, new_value,
              change_source, actor_email, reason, applied_mode, created_at
       FROM business_change_history
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .bind(safeLimit)
    .all<Record<string, unknown>>();
  return (res.results ?? []).map((r) => ({
    id: String(r.id),
    discoveredBusinessId: r.discovered_business_id ? String(r.discovered_business_id) : null,
    businessId: r.business_id ? String(r.business_id) : null,
    fieldChanged: String(r.field_changed),
    oldValue: r.old_value ? String(r.old_value) : null,
    newValue: r.new_value ? String(r.new_value) : null,
    changeSource: String(r.change_source),
    actorEmail: r.actor_email ? String(r.actor_email) : null,
    reason: r.reason ? String(r.reason) : null,
    appliedMode: String(r.applied_mode),
    createdAt: Number(r.created_at),
  }));
}

export async function saveAdminDiscoverySettings(
  db: D1Database,
  admin: AuthSessionUser,
  patch: Partial<Omit<DiscoveryBotSettings, 'updatedBy' | 'updatedAt'>>,
) {
  const now = Date.now();
  const updated = await updateDiscoveryBotSettings(db, patch, admin.email, now);
  await auditStmt(
    db,
    admin,
    'discovery.settings.update',
    'discovery_bot_settings',
    'default',
    `Updated discovery bot settings (globalPaused=${updated.globalPaused}, discoveryPaused=${updated.discoveryPaused}, monitoringPaused=${updated.monitoringPaused}, dailyLimit=${updated.dailyJobLimit})`,
    now,
  ).run();
  return updated;
}
