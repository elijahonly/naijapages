/**
 * End-to-end integration & acceptance test suite (Phases 12 & 13, Acceptance Tests A–F)
 * for the repaired & production-hardened NaijaPages Business Discovery, Verification,
 * Deduplication, Controlled Publishing, Monitoring, and Operational Recovery system.
 *
 * Strictly zero live external HTTP calls: uses Miniflare local D1 with migrations 0001..0010,
 * deterministic in-memory fetch fixtures, and an in-memory Cloudflare Queue harness.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getPlatformProxy } from 'wrangler';
import worker from './index';
import { advanceScan, nationalGrid, nigeriaStateAt, readNationalScan } from './services/discovery/nationalScan';
import { STATE_CAPITALS } from '../../src/data/geo/capitals';
import { geminiReviewAssist } from './services/discovery/gemini';
import { decideIdentity, resolvePendingIdentities } from './services/discovery/identityResolution';
import { previewNonBusinesses, hideNonBusinesses } from './services/discovery/nonBusinessCleanup';
import {
  acquireSourceRateLimitSlot,
  applyMonitoringSignalToD1,
  probeBusinessWebsite,
  getDiscoveryBotSettings,
  DISCOVERY_CRON, MONITORING_CRON,
  createDiscoveryJob,
  decideAdminReviewQueueItem,
  enqueueDiscoveryJob,
  ensureDefaultDiscoverySources,
  ensureMonitoringRecord,
  evaluateCandidateAuthenticity,
  executeMonitoringCheck,
  getAdminDiscoveryOverview,
  getAdminReviewPage,
  handleDiscoveryQueueBatch,
  handleDiscoveryScheduled,
  ingestDiscoveredCandidates,
  listAdminReviewQueue,
  OSM_ATTRIBUTION,
  osmSourceAdapter,
  recoverAdminDiscoveryJobs,
  recoverStaleRunningJobs,
  recoverUndispatchedJobs,
  registryFeedSourceAdapter,
  releaseSourceRateLimitSlot,
  selectDueMonitoringRecords,
  updateDiscoveryBotSettings,
  websiteStructuredSourceAdapter,
} from './services/discovery';
import { getBusinessById, listBusinesses } from './services/directoryService';
import type {
  Bindings,
  DiscoveryQueueBatch,
  DiscoveryQueueMessage,
  DiscoveryQueueMessageItem,
} from './types';

const MIGRATION_FILES = [
  'worker/migrations/0001_initial_schema.sql',
  'worker/migrations/0002_phase4_relational_data.sql',
  'worker/migrations/0003_phase5_r2_media.sql',
  'worker/migrations/0004_business_discovery.sql',
  'worker/migrations/0005_discovery_intelligence_monitoring.sql',
  'worker/migrations/0006_discovery_production_hardening.sql',
  'worker/migrations/0007_national_business_bots.sql',
  'worker/migrations/0008_discovery_read_budget.sql',
  'worker/migrations/0009_auto_publish_confidence.sql',
  'worker/migrations/0010_market_watch.sql',
];

const MIGRATION_SQLS = MIGRATION_FILES.map((file) =>
  fs.readFileSync(path.resolve(process.cwd(), file), 'utf8'),
);

const ADMIN_ACTOR = {
  id: 'usr_admin_e2e',
  email: 'admin@naijapages.com.ng',
  name: 'Platform Admin',
  role: 'admin' as const,
  emailVerified: true,
};

async function setupE2ED1(overrides: Partial<Bindings> = {}, migrations = MIGRATION_SQLS) {
  const proxy = await getPlatformProxy<Bindings>({ environment: 'development', persist: false });
  for (const sqlText of migrations) {
    const statements = sqlText
      .split(';')
      .map((s) =>
        s
          .split('\n')
          .filter((line) => !line.trimStart().startsWith('--'))
          .join('\n')
          .trim(),
      )
      .filter((s) => s && !/^PRAGMA/i.test(s));

    for (const stmt of statements) {
      await proxy.env.DB.prepare(stmt).run();
    }
  }

  const sentMessages: DiscoveryQueueMessage[] = [];
  let failNextSend = false;

  const mockQueue = {
    async send(body: DiscoveryQueueMessage) {
      if (failNextSend) {
        failNextSend = false;
        throw new Error('Simulated Cloudflare Queue transient send failure');
      }
      sentMessages.push(body);
    },
    async sendBatch(items: Iterable<{ body: DiscoveryQueueMessage }>) {
      for (const item of items) {
        await mockQueue.send(item.body);
      }
    },
  };

  const env: Bindings = {
    ...proxy.env,
    APP_ENV: 'development',
    APP_NAME: 'NaijaPages',
    APP_URL: 'http://localhost:8787',
    CORS_ORIGINS: 'http://localhost:3000,http://localhost:8787',
    BETTER_AUTH_SECRET: 'e2e-test-secret-for-naijapages-discovery-32bytes!',
    REQUIRE_VERIFIED_EMAIL: 'false',
    DISCOVERY_ENABLED: 'true',
    DISCOVERY_SCHEDULER_ENABLED: 'true',
    DISCOVERY_DRY_RUN: 'false',
    OSM_OVERPASS_URL: 'https://overpass.example.org/api/interpreter',
    DISCOVERY_QUEUE: mockQueue as unknown as Bindings['DISCOVERY_QUEUE'],
    ...overrides,
  };

  return {
    env,
    sentMessages,
    failNextQueueSend: () => {
      failNextSend = true;
    },
    dispose: () => proxy.dispose(),
  };
}

function buildQueueBatch(messages: DiscoveryQueueMessage[], attempts = 1) {
  const ackedIds: string[] = [];
  const retriedIds: string[] = [];
  const items: DiscoveryQueueMessageItem[] = messages.map((body, idx) => ({
    id: `msg_${idx}_${body.jobId}`,
    timestamp: new Date(),
    body,
    attempts,
    ack() {
      ackedIds.push(body.jobId);
    },
    retry() {
      retriedIds.push(body.jobId);
    },
  }));

  const batch: DiscoveryQueueBatch = {
    queue: 'naijapages-discovery-dev',
    messages: items,
    ackAll() {
      for (const m of messages) ackedIds.push(m.jobId);
    },
    retryAll() {
      for (const m of messages) retriedIds.push(m.jobId);
    },
  };

  return { batch, ackedIds, retriedIds };
}

function makeOverpassResponse(elements: Array<Record<string, unknown>>) {
  return new Response(
    JSON.stringify({
      version: 0.6,
      generator: 'Overpass API fixture',
      osm3s: { timestamp_osm_base: '2026-11-20T01:00:00Z' },
      elements,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

// ============================================================================
// ACCEPTANCE TEST A — COMPLETE DISCOVERY PIPELINE
// Scheduler -> Queue -> OSM Adapter -> Atomic Candidate + Evidence -> Review Queue (Hidden from Public)
// ============================================================================

test('Acceptance Test A: Complete scheduled discovery -> queue -> OSM ingestion -> atomic evidence -> review queue (hidden from public)', async () => {
  const ctx = await setupE2ED1();
  const now = 1763600000000;

  try {
    await ensureDefaultDiscoverySources(ctx.env.DB, now);
    await ctx.env.DB.prepare(
      `UPDATE discovery_sources SET permission_status = 'approved', enabled = 1 WHERE id = 'openstreetmap_overpass'`,
    ).run();

    // 1. Cron scheduler creates a bounded cell job and enqueues it
    const sched = await handleDiscoveryScheduled(
      { cron: '0 1 * * *', scheduledTime: now },
      ctx.env,
      undefined,
      { now },
    );
    assert.equal(sched.executed, true);
    assert.equal(sched.createdJobIds.length, 1);
    assert.equal(ctx.sentMessages.length, 1);

    // 2. Queue consumer executes the job against a mocked Overpass API response
    const osmFetch: typeof fetch = async () =>
      makeOverpassResponse([
        {
          type: 'node',
          id: 500101,
          lat: 6.4531,
          lon: 3.3958,
          tags: {
            name: 'Marina Heritage Pharmacy',
            amenity: 'pharmacy',
            'addr:street': '15 Broad Street, Marina',
            'addr:city': 'Lagos',
            phone: '0803 451 9920',
            website: 'https://marinaheritagepharmacy.example.ng',
            opening_hours: 'Mo-Sa 08:00-20:00',
          },
        },
        {
          // Unnamed element must be rejected cleanly without failing the batch
          type: 'node',
          id: 500102,
          lat: 6.454,
          lon: 3.396,
          tags: { amenity: 'cafe' },
        },
      ]);

    const { batch, ackedIds, retriedIds } = buildQueueBatch(ctx.sentMessages);
    const consumeRes = await handleDiscoveryQueueBatch(batch, ctx.env, undefined, {
      now: now + 5000,
      fetchImpl: osmFetch,
    });

    assert.equal(consumeRes.results.length, 1);
    assert.equal(consumeRes.results[0].outcome, 'completed');
    assert.deepEqual(ackedIds, [sched.createdJobIds[0]]);
    assert.equal(retriedIds.length, 0);

    // 3. Candidate stored in discovered_businesses with attribution, licence, and verification notes
    const cand = await ctx.env.DB.prepare(
      `SELECT id, name, source_id, attribution_text, source_licence_url,
              lifecycle_status, review_status, verification_status, confidence_score, verification_notes
       FROM discovered_businesses WHERE source_record_id = 'node/500101'`,
    ).first<{
      id: string;
      name: string;
      source_id: string;
      attribution_text: string;
      source_licence_url: string;
      lifecycle_status: string;
      review_status: string;
      verification_status: string;
      confidence_score: number;
      verification_notes: string | null;
    }>();

    assert.ok(cand, 'Candidate must be persisted in discovered_businesses');
    assert.equal(cand.name, 'Marina Heritage Pharmacy');
    assert.equal(cand.attribution_text, '© OpenStreetMap contributors');
    assert.equal(cand.source_licence_url, 'https://www.openstreetmap.org/copyright');
    assert.equal(cand.lifecycle_status, 'pending_admin_review');
    assert.equal(cand.review_status, 'needs_review');
    assert.notEqual(cand.verification_status, 'owner_verified');
    assert.ok(cand.verification_notes, 'Verification rationale must be persisted');

    // 4. Atomic evidence records persisted alongside candidate
    const evCount = await ctx.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM business_evidence WHERE discovered_business_id = ?`,
    )
      .bind(cand.id)
      .first<{ cnt: number }>();
    assert.ok(Number(evCount?.cnt ?? 0) >= 1, 'Evidence must be stored atomically with candidate');

    // 5. Idempotent bot_review_queue task exists
    const reviewTasks = await listAdminReviewQueue(ctx.env.DB, { status: 'pending', limit: 20 });
    assert.equal(reviewTasks.length, 1);
    assert.equal(reviewTasks[0].discoveredBusinessId, cand.id);
    assert.ok(reviewTasks[0].evidence.length >= 1);

    // 6. Candidate is STRICTLY hidden from public directory search & detail lookup before approval
    const publicSearch = await listBusinesses(ctx.env.DB, { q: 'Marina Heritage' });
    assert.equal(publicSearch.items.length, 0, 'Unapproved candidate must NOT appear in public directory');
    assert.equal(await getBusinessById(ctx.env.DB, cand.id), null);
  } finally {
    await ctx.dispose();
  }
});

// ============================================================================
// ACCEPTANCE TEST B — CROSS-SOURCE IDENTITY LINKING, CORROBORATION & BRANCH PROTECTION
// ============================================================================

test('Acceptance Test B: 3 independent sources raise corroboration & confidence, branches stay distinct, and same dataset_family is not double-counted', async () => {
  const ctx = await setupE2ED1();
  const now = 1763610000000;

  try {
    await ensureDefaultDiscoverySources(ctx.env.DB, now);
    await ctx.env.DB.prepare(
      `UPDATE discovery_sources SET permission_status = 'approved', enabled = 1`,
    ).run();

    // 1. Source 1: OpenStreetMap
    await ingestDiscoveredCandidates(ctx.env.DB, {
      attribution: OSM_ATTRIBUTION,
      retrievedAt: now,
      candidates: [
        {
          sourceRecordId: 'node/8801',
          sourceRecordType: 'node',
          sourceUrl: 'https://www.openstreetmap.org/node/8801',
          name: 'Apex Diagnostics Centre',
          normalizedName: 'apex diagnostics centre',
          category: 'Health',
          subcategory: 'clinic',
          country: 'Nigeria',
          state: 'Lagos',
          lga: 'Ikeja',
          city: 'Ikeja',
          address: '42 Allen Avenue, Ikeja',
          phone: '+234 803 881 4455',
          secondaryPhone: null,
          email: null,
          website: 'https://apexdiagnostics.example.ng',
          latitude: 6.6018,
          longitude: 3.3515,
          openingHours: 'Mo-Sa 08:00-18:00',
          description: null,
          rawSourceData: { id: 8801 },
          normalizedData: { name: 'Apex Diagnostics Centre' },
          identityHash: 'h_apex_osm',
          confidenceScore: 0.72,
          sourceTimestamp: now,
          evidence: [
            {
              evidenceType: 'source_record',
              fieldName: 'name',
              evidenceValue: 'Apex Diagnostics Centre',
              sourceUrl: 'https://www.openstreetmap.org/node/8801',
              sourceRecordId: 'node/8801',
              confidence: 0.75,
            },
          ],
        },
      ],
    });

    // 2. Source 2: Official Business Website (same business, Ikeja branch)
    await ingestDiscoveredCandidates(ctx.env.DB, {
      attribution: {
        sourceId: 'official_website_structured',
        sourceName: 'Official Business Websites (Structured Public Metadata)',
        licenceName: 'Publicly Published First-Party Business Metadata',
        licenceUrl: 'https://schema.org/LocalBusiness',
        attributionText: 'Verified from official business website',
      },
      retrievedAt: now + 10_000,
      candidates: [
        {
          sourceRecordId: 'web:apexdiagnostics.example.ng/ikeja',
          sourceRecordType: 'website_jsonld',
          sourceUrl: 'https://apexdiagnostics.example.ng',
          name: 'Apex Diagnostics Centre',
          normalizedName: 'apex diagnostics centre',
          category: 'Health',
          subcategory: 'clinic',
          country: 'Nigeria',
          state: 'Lagos',
          lga: 'Ikeja',
          city: 'Ikeja',
          address: '42 Allen Avenue, Ikeja',
          phone: '0803 881 4455',
          secondaryPhone: null,
          email: 'care@apexdiagnostics.example.ng',
          website: 'https://apexdiagnostics.example.ng',
          latitude: 6.6019,
          longitude: 3.3516,
          openingHours: 'Mo-Sa 08:00-18:00',
          description: 'Medical diagnostics laboratory in Ikeja',
          rawSourceData: { url: 'https://apexdiagnostics.example.ng' },
          normalizedData: { name: 'Apex Diagnostics Centre' },
          identityHash: 'h_apex_web',
          confidenceScore: 0.82,
          sourceTimestamp: now + 10_000,
          evidence: [
            {
              evidenceType: 'website_check',
              fieldName: 'website',
              evidenceValue: 'https://apexdiagnostics.example.ng',
              sourceUrl: 'https://apexdiagnostics.example.ng',
              sourceRecordId: 'web:apexdiagnostics.example.ng/ikeja',
              confidence: 0.85,
            },
          ],
        },
      ],
    });

    // 3. Source 3: Authorised Open Registry Feed (same business, Ikeja branch)
    await ingestDiscoveredCandidates(ctx.env.DB, {
      attribution: {
        sourceId: 'authorised_open_registry',
        sourceName: 'Authorised Open Business Registries & Chambers',
        licenceName: 'Authorised Open Data Feed',
        licenceUrl: 'https://opendatacommons.org/',
        attributionText: 'Authorised open business registry feed',
      },
      retrievedAt: now + 20_000,
      candidates: [
        {
          sourceRecordId: 'reg:lagos-8801',
          sourceRecordType: 'registry_record',
          sourceUrl: 'https://registry.example.ng/records/8801',
          name: 'Apex Diagnostics Centre Ltd',
          normalizedName: 'apex diagnostics centre',
          category: 'Health',
          subcategory: 'clinic',
          country: 'Nigeria',
          state: 'Lagos',
          lga: 'Ikeja',
          city: 'Ikeja',
          address: '42 Allen Avenue, Ikeja',
          phone: '+2348038814455',
          secondaryPhone: null,
          email: null,
          website: 'https://apexdiagnostics.example.ng',
          latitude: 6.6018,
          longitude: 3.3515,
          openingHours: null,
          description: null,
          rawSourceData: { id: 'lagos-8801' },
          normalizedData: { name: 'Apex Diagnostics Centre Ltd' },
          identityHash: 'h_apex_reg',
          confidenceScore: 0.88,
          sourceTimestamp: now + 20_000,
          evidence: [
            {
              evidenceType: 'registry_match',
              fieldName: 'registration',
              evidenceValue: 'lagos-8801',
              sourceUrl: 'https://registry.example.ng/records/8801',
              sourceRecordId: 'reg:lagos-8801',
              confidence: 0.9,
            },
          ],
        },
      ],
    });

    // All 3 source records preserved non-destructively!
    const allApex = await ctx.env.DB.prepare(
      `SELECT id, source_id, corroborating_source_count, confidence_score, verification_tier
       FROM discovered_businesses WHERE normalized_name = 'apex diagnostics centre' ORDER BY created_at ASC`,
    ).all<{
      id: string;
      source_id: string;
      corroborating_source_count: number;
      confidence_score: number;
      verification_tier: string;
    }>();
    assert.equal(allApex.results.length, 3, 'Source records must never be destructively deleted');

    const latestReg = allApex.results[2];
    assert.equal(
      latestReg.corroborating_source_count,
      3,
      '3rd independent source must see corroborating_source_count === 3 via durable identity links',
    );
    assert.ok(
      latestReg.confidence_score >= 0.85,
      `Expected corroborated confidence >= 0.85, got ${latestReg.confidence_score}`,
    );

    // Durable identity links persisted in business_identity_links
    const linksRes = await ctx.env.DB.prepare(
      `SELECT decision, resolution_status FROM business_identity_links`,
    ).all<{ decision: string; resolution_status: string }>();
    assert.ok(
      linksRes.results.some(
        (l) =>
          l.decision === 'corroborating_source' ||
          l.decision === 'exact_duplicate' ||
          l.decision === 'likely_duplicate',
      ),
      'Cross-source identity links must be recorded durably',
    );

    // 4. Separate branch of Apex Diagnostics in Abuja -> classified as distinct_branch, NOT merged!
    await ingestDiscoveredCandidates(ctx.env.DB, {
      attribution: OSM_ATTRIBUTION,
      retrievedAt: now + 30_000,
      candidates: [
        {
          sourceRecordId: 'node/8802',
          sourceRecordType: 'node',
          sourceUrl: 'https://www.openstreetmap.org/node/8802',
          name: 'Apex Diagnostics Centre',
          normalizedName: 'apex diagnostics centre',
          category: 'Health',
          subcategory: 'clinic',
          country: 'Nigeria',
          state: 'FCT',
          lga: 'Abuja Municipal',
          city: 'Abuja',
          address: '18 Gimbiya Street, Garki',
          phone: '+234 809 770 1122',
          secondaryPhone: null,
          email: null,
          website: 'https://apexdiagnostics.example.ng',
          latitude: 9.0355,
          longitude: 7.4951,
          openingHours: null,
          description: null,
          rawSourceData: { id: 8802 },
          normalizedData: { name: 'Apex Diagnostics Centre' },
          identityHash: 'h_apex_abuja',
          confidenceScore: 0.72,
          sourceTimestamp: now + 30_000,
          evidence: [],
        },
      ],
    });

    const branchLinks = await ctx.env.DB.prepare(
      `SELECT decision, resolution_status FROM business_identity_links WHERE decision = 'distinct_branch'`,
    ).all<{ decision: string; resolution_status: string }>();
    assert.ok(branchLinks.results.length >= 1, 'Multi-branch business must be preserved as distinct_branch');
    assert.equal(branchLinks.results[0].resolution_status, 'confirmed_distinct_branch');

    // 5. Source independence check: two sources in the SAME dataset_family only count as 1 independent source
    const sameFamilyEval = evaluateCandidateAuthenticity([
      {
        sourceId: 'osm_mirror_a',
        datasetFamily: 'openstreetmap',
        sourceType: 'open_data',
        evidenceType: 'source_record',
        isAddressCorroborated: true,
      },
      {
        sourceId: 'osm_mirror_b',
        datasetFamily: 'openstreetmap',
        sourceType: 'open_data',
        evidenceType: 'source_record',
        isAddressCorroborated: true,
      },
    ]);
    assert.equal(
      sameFamilyEval.corroboratingSourceCount,
      1,
      'Mirror sources sharing dataset_family must NOT double-count as independent corroboration',
    );
  } finally {
    await ctx.dispose();
  }
});

// ============================================================================
// ACCEPTANCE TEST C — HUMAN PUBLICATION TO REAL PUBLIC DIRECTORY + CONCURRENCY GUARD
// ============================================================================

test('Acceptance Test C: Admin approves candidate -> live in GET /api/v1/businesses with honest attribution & monitoring; concurrent second decision returns 409', async () => {
  const ctx = await setupE2ED1();
  const now = 1763620000000;

  try {
    await ensureDefaultDiscoverySources(ctx.env.DB, now);
    await ctx.env.DB.prepare(
      `UPDATE discovery_sources SET permission_status = 'approved', enabled = 1 WHERE id = 'openstreetmap_overpass'`,
    ).run();

    await ingestDiscoveredCandidates(ctx.env.DB, {
      attribution: OSM_ATTRIBUTION,
      retrievedAt: now,
      candidates: [
        {
          sourceRecordId: 'node/7701',
          sourceRecordType: 'node',
          sourceUrl: 'https://www.openstreetmap.org/node/7701',
          name: 'Enugu Coal City Bookshop',
          normalizedName: 'enugu coal city bookshop',
          category: 'Retail',
          subcategory: 'books',
          country: 'Nigeria',
          state: 'Enugu',
          lga: 'Enugu North',
          city: 'Enugu',
          address: '21 Okpara Avenue, Enugu',
          phone: '+234 806 334 7810',
          secondaryPhone: null,
          email: null,
          website: 'https://coalcitybooks.example.ng',
          latitude: 6.4402,
          longitude: 7.4943,
          openingHours: 'Mo-Sa 09:00-18:00',
          description: null,
          rawSourceData: { id: 7701 },
          normalizedData: { name: 'Enugu Coal City Bookshop' },
          identityHash: 'h_enugu_bookshop',
          confidenceScore: 0.78,
          sourceTimestamp: now,
          evidence: [],
        },
      ],
    });

    const queue = await listAdminReviewQueue(ctx.env.DB, { status: 'pending' });
    assert.equal(queue.length, 1);
    const reviewId = queue[0].id;
    const candidateId = queue[0].discoveredBusinessId!;

    // 1. Admin approves & publishes candidate
    await decideAdminReviewQueueItem(ctx.env.DB, ADMIN_ACTOR, reviewId, {
      action: 'approve_publish',
      note: 'Verified phone and address against Enugu directory.',
    });

    // 2. Concurrent second admin attempt on already-decided review task -> 409 REVIEW_CONFLICT
    await assert.rejects(
      () =>
        decideAdminReviewQueueItem(ctx.env.DB, ADMIN_ACTOR, reviewId, {
          action: 'reject',
          note: 'Stale concurrent click',
        }),
      (err: unknown) => {
        const e = err as { status?: number; code?: string };
        return e.status === 409 && e.code === 'REVIEW_CONFLICT';
      },
    );

    // 3. Real HTTP call to public GET /api/v1/directory/businesses returns the published listing
    const execCtx = {
      waitUntil() {},
      passThroughOnException() {},
    } as unknown as ExecutionContext;
    const httpRes = await worker.fetch!(
      new Request('http://localhost:8787/api/v1/directory/businesses?q=Coal+City+Bookshop'),
      ctx.env,
      execCtx,
    );
    assert.equal(httpRes.status, 200);
    const body = (await httpRes.json()) as {
      ok: boolean;
      data: {
        items: Array<{
          id: string;
          name: string;
          isVerified: boolean;
          originType?: string;
          sourceAttribution?: string;
        }>;
      };
    };
    assert.equal(body.ok, true);
    assert.equal(body.data.items.length, 1);
    assert.equal(body.data.items[0].id, candidateId);
    assert.equal(body.data.items[0].isVerified, false, 'Discovered business must NEVER get Owner Verified badge');
    assert.equal(body.data.items[0].originType, 'bot_discovered');
    assert.equal(body.data.items[0].sourceAttribution, '© OpenStreetMap contributors');

    // 4. Monitoring record, change history, and audit log all exist
    const monRow = await ctx.env.DB.prepare(
      `SELECT id, health_status FROM business_monitoring WHERE discovered_business_id = ?`,
    )
      .bind(candidateId)
      .first<{ id: string; health_status: string }>();
    assert.equal(monRow?.health_status, 'healthy');

    const histRow = await ctx.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM business_change_history WHERE discovered_business_id = ?`,
    )
      .bind(candidateId)
      .first<{ cnt: number }>();
    assert.ok(Number(histRow?.cnt ?? 0) >= 1);

    const auditRow = await ctx.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM audit_log WHERE target_id = ?`,
    )
      .bind(reviewId)
      .first<{ cnt: number }>();
    assert.equal(Number(auditRow?.cnt ?? 0), 1);
  } finally {
    await ctx.dispose();
  }
});

// ============================================================================
// ACCEPTANCE TEST D — AUTOMATIC PUBLICATION POLICY (OFF BY DEFAULT, SAFE WHEN ENABLED)
// ============================================================================

test('Acceptance Test D: Auto-publish is OFF by default; the 85% two-source policy holds single-source candidates for review', async () => {
  const ctx = await setupE2ED1();
  const now = 1763630000000;

  try {
    await ensureDefaultDiscoverySources(ctx.env.DB, now);
    await ctx.env.DB.prepare(
      `UPDATE discovery_sources SET permission_status = 'approved', enabled = 1`,
    ).run();

    // Verify default setting has autoPublishEnabled === false
    const settingsBefore = await ctx.env.DB.prepare(
      `SELECT auto_publish_enabled FROM discovery_bot_settings WHERE id = 'default'`,
    ).first<{ auto_publish_enabled: number }>();
    assert.equal(settingsBefore?.auto_publish_enabled, 0);

    // 1. Even with 3 independent evidence signals, default auto_publish_enabled = 0 keeps candidate in review!
    await ingestDiscoveredCandidates(ctx.env.DB, {
      attribution: {
        sourceId: 'authorised_open_registry',
        sourceName: 'Authorised Open Business Registries & Chambers',
        licenceName: 'Authorised Open Data Feed',
        licenceUrl: 'https://opendatacommons.org/',
        attributionText: 'Authorised open business registry feed',
      },
      retrievedAt: now,
      candidates: [
        {
          sourceRecordId: 'reg:kaduna-default-off',
          sourceRecordType: 'registry_record',
          sourceUrl: 'https://registry.example.ng/kaduna-1',
          name: 'Kaduna Agro Mills Ltd',
          normalizedName: 'kaduna agro mills',
          category: 'Agriculture',
          subcategory: 'milling',
          country: 'Nigeria',
          state: 'Kaduna',
          lga: 'Kaduna North',
          city: 'Kaduna',
          address: '10 Ahmadu Bello Way, Kaduna',
          phone: '+234 803 221 9090',
          secondaryPhone: null,
          email: null,
          website: 'https://kadunaagromills.example.ng',
          latitude: 10.5264,
          longitude: 7.4388,
          openingHours: null,
          description: null,
          rawSourceData: { id: 'kaduna-1' },
          normalizedData: { name: 'Kaduna Agro Mills Ltd' },
          identityHash: 'h_kaduna_off',
          confidenceScore: 0.92,
          sourceTimestamp: now,
          evidence: [
            {
              evidenceType: 'registry_match',
              fieldName: 'registration',
              evidenceValue: 'RC-991001',
              confidence: 0.92,
            },
          ],
        },
      ],
    });

    const offRow = await ctx.env.DB.prepare(
      `SELECT lifecycle_status FROM discovered_businesses WHERE source_record_id = 'reg:kaduna-default-off'`,
    ).first<{ lifecycle_status: string }>();
    assert.equal(
      offRow?.lifecycle_status,
      'pending_admin_review',
      'With default auto_publish_enabled=0, candidates must NEVER auto-publish',
    );

    // 2. Admin explicitly enables auto_publish_enabled = true (threshold 0.85, min 2 sources)
    await updateDiscoveryBotSettings(
      ctx.env.DB,
      { autoPublishEnabled: true, autoPublishMinConfidence: 0.85, autoPublishMinSources: 2 },
      ADMIN_ACTOR.email,
      now + 1000,
    );

    // 3. Single-source record MUST STILL go to review even when autoPublishEnabled = true
    const singleSummary = await ingestDiscoveredCandidates(ctx.env.DB, {
      attribution: OSM_ATTRIBUTION,
      retrievedAt: now + 2000,
      candidates: [
        {
          sourceRecordId: 'node/single-only',
          sourceRecordType: 'node',
          sourceUrl: 'https://www.openstreetmap.org/node/single-only',
          name: 'Port Harcourt Marine Hardware',
          normalizedName: 'port harcourt marine hardware',
          category: 'Retail',
          subcategory: 'hardware',
          country: 'Nigeria',
          state: 'Rivers',
          lga: 'Port Harcourt',
          city: 'Port Harcourt',
          address: '5 Aba Road, Port Harcourt',
          phone: '+234 805 612 3344',
          secondaryPhone: null,
          email: null,
          website: null,
          latitude: 4.8156,
          longitude: 7.0498,
          openingHours: null,
          description: null,
          rawSourceData: { id: 'single-only' },
          normalizedData: { name: 'Port Harcourt Marine Hardware' },
          identityHash: 'h_ph_single',
          confidenceScore: 0.9,
          sourceTimestamp: now + 2000,
          evidence: [],
        },
      ],
    });
    assert.equal(singleSummary.autoPublishedCount, 0);
    assert.equal(singleSummary.queuedForReviewCount, 1);

    // 4. Multi-source clean candidate (3 independent sources, zero conflicts) -> auto-publishes safely!
    // Pre-seed corroborating OSM + Website evidence for a candidate re-ingested from Registry Feed
    await ingestDiscoveredCandidates(ctx.env.DB, {
      attribution: {
        sourceId: 'authorised_open_registry',
        sourceName: 'Authorised Open Business Registries & Chambers',
        licenceName: 'Authorised Open Data Feed',
        licenceUrl: 'https://opendatacommons.org/',
        attributionText: 'Authorised open business registry feed',
      },
      retrievedAt: now + 3000,
      candidates: [
        {
          sourceRecordId: 'reg:ibadan-clean-01',
          sourceRecordType: 'registry_record',
          sourceUrl: 'https://registry.example.ng/ibadan-clean-01',
          name: 'Ibadan University Press Bookshop',
          normalizedName: 'ibadan university press bookshop',
          category: 'Education',
          subcategory: 'bookshop',
          country: 'Nigeria',
          state: 'Oyo',
          lga: 'Ibadan North',
          city: 'Ibadan',
          address: '1 University Road, Ibadan',
          phone: '+234 802 441 8899',
          secondaryPhone: null,
          email: 'sales@iupbookshop.example.ng',
          website: 'https://iupbookshop.example.ng',
          latitude: 7.4443,
          longitude: 3.8995,
          openingHours: 'Mo-Fr 08:00-17:00',
          description: null,
          rawSourceData: { id: 'ibadan-clean-01' },
          normalizedData: { name: 'Ibadan University Press Bookshop' },
          identityHash: 'h_iup_clean',
          confidenceScore: 0.9,
          sourceTimestamp: now + 3000,
          evidence: [
            {
              evidenceType: 'registry_match',
              fieldName: 'registration',
              evidenceValue: 'RC-IUP-01',
              confidence: 0.9,
            },
          ],
        },
      ],
    });

    // Attach 2 independent corroborating evidence rows (OSM + Website) and trigger re-ingestion update
    const iupRow = await ctx.env.DB.prepare(
      `SELECT id FROM discovered_businesses WHERE source_record_id = 'reg:ibadan-clean-01'`,
    ).first<{ id: string }>();
    assert.ok(iupRow?.id);

    await ctx.env.DB.batch([
      ctx.env.DB.prepare(
        `INSERT INTO business_evidence (
          id, discovered_business_id, source_id, evidence_type, field_name, evidence_value,
          confidence, collected_at, created_at
        ) VALUES ('ev_iup_osm', ?, 'openstreetmap_overpass', 'source_record', 'address', '1 University Road, Ibadan', 0.85, ?, ?)`,
      ).bind(iupRow.id, now + 3500, now + 3500),
      ctx.env.DB.prepare(
        `INSERT INTO business_evidence (
          id, discovered_business_id, source_id, evidence_type, field_name, evidence_value,
          confidence, collected_at, created_at
        ) VALUES ('ev_iup_web', ?, 'official_website_structured', 'website_check', 'website', 'https://iupbookshop.example.ng', 0.9, ?, ?)`,
      ).bind(iupRow.id, now + 3600, now + 3600),
    ]);

    const autoPubSummary = await ingestDiscoveredCandidates(ctx.env.DB, {
      attribution: {
        sourceId: 'authorised_open_registry',
        sourceName: 'Authorised Open Business Registries & Chambers',
        licenceName: 'Authorised Open Data Feed',
        licenceUrl: 'https://opendatacommons.org/',
        attributionText: 'Authorised open business registry feed',
      },
      retrievedAt: now + 4000,
      candidates: [
        {
          sourceRecordId: 'reg:ibadan-clean-01',
          sourceRecordType: 'registry_record',
          sourceUrl: 'https://registry.example.ng/ibadan-clean-01',
          name: 'Ibadan University Press Bookshop',
          normalizedName: 'ibadan university press bookshop',
          category: 'Education',
          subcategory: 'bookshop',
          country: 'Nigeria',
          state: 'Oyo',
          lga: 'Ibadan North',
          city: 'Ibadan',
          address: '1 University Road, Ibadan',
          phone: '+234 802 441 8899',
          secondaryPhone: null,
          email: 'sales@iupbookshop.example.ng',
          website: 'https://iupbookshop.example.ng',
          latitude: 7.4443,
          longitude: 3.8995,
          openingHours: 'Mo-Fr 08:00-17:00',
          description: 'Academic and general books',
          rawSourceData: { id: 'ibadan-clean-01', rev: 2 },
          normalizedData: { name: 'Ibadan University Press Bookshop' },
          identityHash: 'h_iup_clean',
          confidenceScore: 0.92,
          sourceTimestamp: now + 4000,
          evidence: [],
        },
      ],
    });

    assert.equal(autoPubSummary.autoPublishedCount, 1);
    assert.equal(await ctx.env.DB.prepare(
      "SELECT count(*) AS n FROM bot_review_queue WHERE discovered_business_id=? AND review_status='pending'",
    ).bind(iupRow.id).first('n'), 0);

    const publishedIup = await getBusinessById(ctx.env.DB, iupRow.id);
    assert.ok(publishedIup, 'Auto-published multi-source business must appear in public directory');
    assert.equal(publishedIup.isVerified, false, 'Auto-published business must NEVER be Owner Verified');

    const iupMon = await ctx.env.DB.prepare(
      `SELECT health_status FROM business_monitoring WHERE discovered_business_id = ?`,
    )
      .bind(iupRow.id)
      .first<{ health_status: string }>();
    assert.equal(iupMon?.health_status, 'healthy', 'Auto-published listing must be auto-enrolled in monitoring');
  } finally {
    await ctx.dispose();
  }
});

// ============================================================================
// ACCEPTANCE TEST E — SCHEDULED AUTOMATED BUSINESS MONITORING
// Outage Protection -> Relocation -> Corroborated Closure -> No Silent Revival -> Explicit Restore
// ============================================================================

test('Acceptance Test E: Scheduled monitoring locks due records, protects against false closures, detects relocations, archives corroborated closures, and blocks silent auto-revival', async () => {
  const ctx = await setupE2ED1();
  const now = 1763640000000;

  try {
    await ensureDefaultDiscoverySources(ctx.env.DB, now);
    // Pause discovery sweeps so scheduler runs ONLY monitoring checks in this test
    await updateDiscoveryBotSettings(
      ctx.env.DB,
      { discoveryPaused: true, monitoringPaused: false, closureConfirmThreshold: 3 },
      ADMIN_ACTOR.email,
      now,
    );

    // Seed a published discovered listing with an official website
    await ctx.env.DB.prepare(
      `INSERT INTO discovered_businesses (
        id, source_id, source_record_id, name, normalized_name, category, state, lga, address,
        phone, website, confidence_score, verification_status, review_status, lifecycle_status,
        verification_tier, attribution_text, first_seen_at, last_seen_at, created_at, updated_at
      ) VALUES (
        'disc_mon_e2e', 'openstreetmap_overpass', 'node/6601', 'Abeokuta Heritage Bakery', 'abeokuta heritage bakery',
        'Food', 'Ogun', 'Abeokuta South', '12 Lalubu Street, Oke-Ilewo',
        '+234 803 661 2200', 'https://abeokutabakery.example.ng',
        0.85, 'source_corroborated', 'approved', 'published', 'listing_verified',
        '© OpenStreetMap contributors', ?, ?, ?, ?
      )`,
    )
      .bind(now - 90 * 86_400_000, now - 35 * 86_400_000, now - 90 * 86_400_000, now - 35 * 86_400_000)
      .run();

    const monId = await ensureMonitoringRecord(ctx.env.DB, {
      discoveredBusinessId: 'disc_mon_e2e',
      now: now - 35 * 86_400_000,
    });
    // Force due now
    await ctx.env.DB.prepare(`UPDATE business_monitoring SET next_check_at = ? WHERE id = ?`)
      .bind(now - 60_000, monId)
      .run();

    // 1. Scheduler selects due record and creates a reverification monitoring job
    const sched = await handleDiscoveryScheduled(
      { cron: '0 1 * * *', scheduledTime: now },
      ctx.env,
      undefined,
      { now },
    );
    assert.equal(sched.monitoringJobIds.length, 1);

    // Concurrent due selection must return empty because atomic check_in_progress_until lock is held!
    const concurrentDue = await selectDueMonitoringRecords(ctx.env.DB, { limit: 10, now: now + 1000 });
    assert.equal(concurrentDue.length, 0, 'Locked monitoring record must not be double-selected');

    // 2. Queue consumer runs check #1: temporary 503 outage -> watch, stays published!
    const { batch: b1, ackedIds: ack1 } = buildQueueBatch(ctx.sentMessages);
    const res1 = await handleDiscoveryQueueBatch(b1, ctx.env, undefined, {
      now: now + 2000,
      fetchImpl: async () => new Response('Service Unavailable', { status: 503 }),
    });
    assert.equal(res1.results[0].outcome, 'completed');
    assert.deepEqual(ack1, [sched.monitoringJobIds[0]]);

    const afterOutage1 = await ctx.env.DB.prepare(
      `SELECT health_status, consecutive_failures, closure_signal_count, check_in_progress_until
       FROM business_monitoring WHERE id = ?`,
    )
      .bind(monId)
      .first<{
        health_status: string;
        consecutive_failures: number;
        closure_signal_count: number;
        check_in_progress_until: number | null;
      }>();
    assert.equal(afterOutage1?.health_status, 'watch');
    assert.equal(afterOutage1?.consecutive_failures, 1);
    assert.equal(afterOutage1?.check_in_progress_until, null, 'Monitoring lock must be released after execution');
    assert.ok(await getBusinessById(ctx.env.DB, 'disc_mon_e2e'), 'Listing must remain public after 1st outage');

    // 3. Repeated unreachable outages (5x) MUST stop at under_investigation and NEVER auto-archive!
    for (let i = 2; i <= 5; i += 1) {
      await executeMonitoringCheck(ctx.env.DB, monId, {
        now: now + i * 86_400_000,
        fetchImpl: async () => new Response('Gateway Timeout', { status: 504 }),
      });
    }
    const after5Outages = await ctx.env.DB.prepare(
      `SELECT health_status, consecutive_failures FROM business_monitoring WHERE id = ?`,
    )
      .bind(monId)
      .first<{ health_status: string; consecutive_failures: number }>();
    assert.equal(
      after5Outages?.health_status,
      'under_investigation',
      'Website outage alone must NEVER auto-archive a business',
    );
    assert.ok(await getBusinessById(ctx.env.DB, 'disc_mon_e2e'), 'Listing stays visible while under investigation');

    // 4. Relocation notice detected -> healthStatus='relocated', original address preserved, review task created
    await executeMonitoringCheck(ctx.env.DB, monId, {
      now: now + 6 * 86_400_000,
      fetchImpl: async () =>
        new Response(
          '<html><body>We have moved to 99 IBB Boulevard, Kuto, Abeokuta. Call 0803 661 2200.</body></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    });
    const afterReloc = await ctx.env.DB.prepare(
      `SELECT health_status FROM business_monitoring WHERE id = ?`,
    )
      .bind(monId)
      .first<{ health_status: string }>();
    assert.equal(afterReloc?.health_status, 'relocated');

    const origAddr = await ctx.env.DB.prepare(
      `SELECT address FROM discovered_businesses WHERE id = 'disc_mon_e2e'`,
    ).first<{ address: string }>();
    assert.equal(
      origAddr?.address,
      '12 Lalubu Street, Oke-Ilewo',
      'Unverified relocation notice must NOT overwrite original address silently',
    );

    const relocReview = await ctx.env.DB.prepare(
      `SELECT id FROM bot_review_queue WHERE discovered_business_id = 'disc_mon_e2e' AND review_reason = 'suspected_relocation' AND review_status = 'pending'`,
    ).first<{ id: string }>();
    assert.ok(relocReview?.id, 'Relocation must create a pending human review task');

    // 5. A missing page is not a closure. Separate corroboration is required.

    await executeMonitoringCheck(ctx.env.DB, monId, {
      now: now + 7 * 86_400_000,
      fetchImpl: async () => new Response('Gone', { status: 410 }),
    });
    const afterClosure1 = await ctx.env.DB.prepare(
      `SELECT closure_signal_count, health_status FROM business_monitoring WHERE id = ?`,
    )
      .bind(monId)
      .first<{ closure_signal_count: number; health_status: string }>();
    assert.equal(afterClosure1?.closure_signal_count, 0);

    await executeMonitoringCheck(ctx.env.DB, monId, {
      now: now + 8 * 86_400_000,
      fetchImpl: async () => new Response('Gone', { status: 410 }),
    });
    const afterDupClosure = await ctx.env.DB.prepare(
      `SELECT closure_signal_count, health_status FROM business_monitoring WHERE id = ?`,
    )
      .bind(monId)
      .first<{ closure_signal_count: number; health_status: string }>();
    assert.equal(
      afterDupClosure?.closure_signal_count,
      0,
      'Repeated HTTP 410 is insufficient evidence of closure',
    );

    // Two website notices alone still require independent evidence.
    await executeMonitoringCheck(ctx.env.DB, monId, {
      now: now + 9 * 86_400_000,
      fetchImpl: async () =>
        new Response('<html><body>This branch is permanently closed as of November 2026.</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    });
    await executeMonitoringCheck(ctx.env.DB, monId, {
      now: now + 10 * 86_400_000,
      fetchImpl: async () =>
        new Response('<html><body>We have ceased operations and are no longer operating.</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    });

    await executeMonitoringCheck(ctx.env.DB, monId, {
      now: now + 10 * 86_400_000 + 1,
      fetchImpl: async () => new Response('We have ceased operations and are no longer operating.'),
    });
    assert.equal((await ctx.env.DB.prepare(
      'SELECT closure_signal_count FROM business_monitoring WHERE id = ?',
    ).bind(monId).first())?.closure_signal_count, 2, 'Do not double-count identical notices');
    assert.ok(await getBusinessById(ctx.env.DB, 'disc_mon_e2e'));
    await applyMonitoringSignalToD1(ctx.env.DB, monId, {
      kind: 'corroborated_closure', detail: 'Independent confirmation by business owner',
      now: now + 10 * 86_400_000 + 2,
    });
    const afterArchived = await ctx.env.DB.prepare(
      `SELECT health_status, closure_signal_count FROM business_monitoring WHERE id = ?`,
    )
      .bind(monId)
      .first<{ health_status: string; closure_signal_count: number }>();
    assert.equal(afterArchived?.health_status, 'archived');
    assert.equal(afterArchived?.closure_signal_count, 3);
    assert.equal(
      await getBusinessById(ctx.env.DB, 'disc_mon_e2e'),
      null,
      'Archived listing must be removed from public directory',
    );

    // 6. Archived listing MUST NOT silently auto-revive if website returns HTTP 200 later!
    await executeMonitoringCheck(ctx.env.DB, monId, {
      now: now + 11 * 86_400_000,
      fetchImpl: async () =>
        new Response('<html><body>Domain parked for sale</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    });
    assert.equal(
      await getBusinessById(ctx.env.DB, 'disc_mon_e2e'),
      null,
      'Archived listing must NEVER silently auto-revive on HTTP 200',
    );
  } finally {
    await ctx.dispose();
  }
});

// ============================================================================
// ACCEPTANCE TEST F — OPERATIONAL RECOVERY, OUTBOX, RATE LIMITER, PAUSE & ADAPTER HARDENING
// ============================================================================

test('Acceptance Test F: Queue send failure outbox recovery, stale crash recovery, distributed rate limiter, durable pause/resume, adapter security & Phase 10 observability', async () => {
  const ctx = await setupE2ED1();
  const now = 1763650000000;

  try {
    await ensureDefaultDiscoverySources(ctx.env.DB, now);
    await ctx.env.DB.prepare(
      `UPDATE discovery_sources SET permission_status = 'approved', enabled = 1, rate_limit_per_minute = 2 WHERE id = 'openstreetmap_overpass'`,
    ).run();

    // 1. Outbox reliability: queue.send() throws -> job recorded as dispatch_failed (NOT stranded behind idempotency key)
    const { job: outboxJob } = await createDiscoveryJob(ctx.env.DB, {
      sourceId: 'openstreetmap_overpass',
      jobType: 'lga_sweep',
      state: 'Lagos',
      lga: 'Ikeja',
      geographicFilter: { bbox: { south: 6.57, west: 3.31, north: 6.64, east: 3.38 } },
      idempotencyKey: 'outbox-test-key',
      now,
    });

    ctx.failNextQueueSend();
    await assert.rejects(() =>
      enqueueDiscoveryJob(ctx.env.DB, ctx.env.DISCOVERY_QUEUE!, outboxJob.id, { now }),
    );

    const failedDispatch = await ctx.env.DB.prepare(
      `SELECT status, dispatch_status, dispatch_attempts, next_dispatch_after FROM discovery_jobs WHERE id = ?`,
    )
      .bind(outboxJob.id)
      .first<{
        status: string;
        dispatch_status: string;
        dispatch_attempts: number;
        next_dispatch_after: number | null;
      }>();
    assert.equal(failedDispatch?.status, 'queued');
    assert.equal(failedDispatch?.dispatch_status, 'dispatch_failed');
    assert.equal(failedDispatch?.dispatch_attempts, 1);
    assert.ok((failedDispatch?.next_dispatch_after ?? 0) > now);

    // After backoff elapses, recoverUndispatchedJobs dispatches it cleanly!
    const outboxRecovery = await recoverUndispatchedJobs(ctx.env.DB, ctx.env.DISCOVERY_QUEUE!, {
      now: now + 60_000,
    });
    assert.deepEqual(outboxRecovery.recoveredJobIds, [outboxJob.id]);
    assert.equal(ctx.sentMessages.length, 1);

    // 2. Worker crash stale job recovery
    await ctx.env.DB.prepare(
      `UPDATE discovery_jobs SET status = 'running', started_at = ?, updated_at = ?, attempts = 1 WHERE id = ?`,
    )
      .bind(now - 3_600_000, now - 3_600_000, outboxJob.id)
      .run();

    const stale = await recoverStaleRunningJobs(ctx.env.DB, {
      staleTimeoutMs: 600_000,
      maxAttempts: 3,
      now: now + 120_000,
    });
    assert.deepEqual(stale.requeuedIds, [outboxJob.id]);

    // Admin recovery helper also recovers & returns structured counts
    const adminRecovery = await recoverAdminDiscoveryJobs(
      ctx.env.DB,
      ctx.env.DISCOVERY_QUEUE,
      ADMIN_ACTOR,
      { staleTimeoutMs: 600_000, limit: 25 },
    );
    assert.equal(typeof adminRecovery.outboxDispatchedCount, 'number');
    assert.equal(typeof adminRecovery.staleRecoveredCount, 'number');

    // 3. Distributed D1 rate limiter enforces rate_limit_per_minute = 2 across isolates
    const slot1 = await acquireSourceRateLimitSlot(ctx.env.DB, {
      sourceId: 'openstreetmap_overpass',
      rateLimitPerMinute: 2,
      maxConcurrent: 2,
      now: now + 200_000,
    });
    assert.equal(slot1.allowed, true);
    await releaseSourceRateLimitSlot(ctx.env.DB, 'openstreetmap_overpass', now + 200_100);

    const slot2 = await acquireSourceRateLimitSlot(ctx.env.DB, {
      sourceId: 'openstreetmap_overpass',
      rateLimitPerMinute: 2,
      maxConcurrent: 2,
      now: now + 200_200,
    });
    assert.equal(slot2.allowed, true);
    await releaseSourceRateLimitSlot(ctx.env.DB, 'openstreetmap_overpass', now + 200_300);

    const slot3 = await acquireSourceRateLimitSlot(ctx.env.DB, {
      sourceId: 'openstreetmap_overpass',
      rateLimitPerMinute: 2,
      maxConcurrent: 2,
      now: now + 200_400,
    });
    assert.equal(slot3.allowed, false);
    assert.equal(slot3.reason, 'rate_limit_exceeded');
    assert.ok(slot3.retryAfterSeconds >= 5);

    // 4. Adapter security & honest health checks
    // 4a. Unconfigured registry feed & website sources report ok: false, configured: false
    const unconfReg = await registryFeedSourceAdapter.healthCheck(ctx.env);
    assert.equal(unconfReg.ok, false);
    assert.equal(unconfReg.configured, false);

    const unconfWeb = await websiteStructuredSourceAdapter.healthCheck(ctx.env);
    assert.equal(unconfWeb.ok, false);
    assert.equal(unconfWeb.configured, false);

    // 4b. OSM adapter rejects private/SSRF endpoint URLs & 3xx redirects
    const badOsmHealth = await osmSourceAdapter.healthCheck({
      ...ctx.env,
      OSM_OVERPASS_URL: 'http://127.0.0.1:8080/api/interpreter',
    });
    assert.equal(badOsmHealth.ok, false);

    const validOsmQuery = osmSourceAdapter.validateQuery({
      country: 'Nigeria',
      state: 'Lagos',
      bbox: { south: 6.42, west: 3.4, north: 6.46, east: 3.46 },
      maxResults: 10,
    });
    await assert.rejects(
      () =>
        osmSourceAdapter.discover(validOsmQuery, ctx.env, {
          fetchImpl: async () =>
            new Response(null, {
              status: 302,
              headers: { location: 'http://169.254.169.254/latest/meta-data' },
            }),
        }),
      /redirect/i,
    );

    // 5. Phase 10 Admin Observability overview exposes real rate-limit snapshots, outbox counts & honest coverage metadata
    const overview = await getAdminDiscoveryOverview(ctx.env.DB);
    assert.equal(overview.coverage.totalStates, 37);
    assert.equal(overview.coverage.canonicalTotalLgas, 774);
    assert.equal(overview.coverage.boundaryAvailableLgas, 37);
    assert.equal(overview.coverage.datasetMetadata.boundaryCoverageMode, 'capital_pilot_bbox_only');
    assert.equal(typeof overview.metrics.totalEvidenceRecords, 'number');
    assert.equal(typeof overview.metrics.undispatchedJobs, 'number');
    assert.equal(typeof overview.metrics.pausedDeferredJobs, 'number');
    const osmOverviewSource = overview.sources.find((s) => s.id === 'openstreetmap_overpass');
    assert.equal(
      typeof osmOverviewSource?.remainingInCurrentMinute,
      'number',
      'Admin overview must include live per-source rate limit budget',
    );
  } finally {
    await ctx.dispose();
  }
});

test('National grid includes every state capital, stays bounded and wraps after the final tile', () => {
  for (const [key, [lat, lon]] of Object.entries(STATE_CAPITALS)) {
    assert.equal(nigeriaStateAt(lat, lon)?.toLowerCase().replace(/ /g, '-'), key);
    assert.ok(nationalGrid.some(b => lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east));
  }
  for (const bbox of nationalGrid) osmSourceAdapter.validateQuery({ bbox });
  assert.equal(nigeriaStateAt(6.37, 2.6), null);
  assert.equal(nigeriaStateAt(6.4531, 3.3958), 'Lagos');
  const last = { cycle: 1, cell: nationalGrid.length - 1, after: null };
  assert.deepEqual(advanceScan(last, [], 2), { cycle: 2, cell: 0, after: null });
  assert.throws(() => advanceScan(last, [{ type: 'way', id: 2 }, { type: 'node', id: 3 }], 2));
});

test('Hourly discovery processes 50 features, holds a duplicate and resumes at feature 51', async () => {
  const ctx = await setupE2ED1();
  const { DB } = ctx.env;
  const start = Date.UTC(2026, 11, 18, 8);
  try {
    await ensureDefaultDiscoverySources(DB, start);
    await DB.prepare("UPDATE discovery_sources SET permission_status='approved', enabled=1, reliability_score=0.6 WHERE id='openstreetmap_overpass'").run();
    const settings = await updateDiscoveryBotSettings(DB, {
      autoPublishEnabled: true, autoPublishMinConfidence: 0.4, autoPublishMinSources: 1,
    }, ADMIN_ACTOR.email, start);
    assert.equal(settings.maxBatchSize, 50);

    // Many branches exercise the full identity shortlist. The final node
    // shares a pin with the first, but has a separate unit number.
    const rows = Array.from({ length: 49 }, (_, i) => ({
      type: 'node', id: i + 1, lat: 5.525 + Math.floor(i / 7) * 0.005, lon: 7.45 + (i % 7) * 0.005,
      tags: { name: 'Cedar Market', shop: 'supermarket' },
    }));
    const otherUnit = { ...rows[0].tags, 'addr:unit': '4A' };
    rows.push({ ...rows[0], id: 50, tags: otherUnit });
    const runPage = async (time: number, elements: typeof rows) => {
      const tick = await handleDiscoveryScheduled({ cron: DISCOVERY_CRON, scheduledTime: time }, ctx.env);
      assert.equal(tick.enqueuedJobIds.length, 1);
      const queries: string[] = [];
      const result = await handleDiscoveryQueueBatch(
        buildQueueBatch(ctx.sentMessages.splice(0)).batch, ctx.env, undefined,
        { now: time + 500, skipCache: true, fetchImpl: async (_url, init) => {
          queries.push(new URLSearchParams(String(init?.body)).get('data') ?? '');
          return makeOverpassResponse(elements);
        } },
      );
      assert.equal(result.results[0].outcome, 'completed');
      assert.equal(queries.length, 1);
      assert.match(queries[0], /out body center asc 50;$/);
      return queries[0];
    };
    await runPage(start, rows);
    assert.equal(await DB.prepare("SELECT count(*) AS n FROM discovered_businesses WHERE lifecycle_status='published'").first('n'), 49);
    assert.equal(await DB.prepare("SELECT count(*) AS n FROM business_monitoring").first('n'), 49);
    assert.equal(await DB.prepare(`SELECT d.source_record_id FROM bot_review_queue q
      JOIN discovered_businesses d ON d.id = q.discovered_business_id
      WHERE q.review_status='pending' AND q.review_reason='possible_duplicate' AND d.review_status='needs_review'`
    ).first('source_record_id'), 'node/50');
    assert.deepEqual((await readNationalScan(DB)).cursor.after, { type: 'node', id: 50 });

    await updateDiscoveryBotSettings(DB, { maxBatchSize: 500 }, ADMIN_ACTOR.email, start + 1000);
    // Fifty older results in this state must not hide a new duplicate.
    const bakery = { ...rows[0], id: 51, tags: { name: 'Amber Foods', shop: 'bakery' } };
    const nextQuery = await runPage(start + 3600000, [bakery, { ...bakery, id: 52 }]);
    assert.match(nextQuery, /\(if:id\(\) > 50\)/);
    assert.equal((await readNationalScan(DB)).cursor.cell, 1);
    assert.equal(await DB.prepare("SELECT review_status FROM discovered_businesses WHERE source_record_id='node/52'").first('review_status'), 'duplicate');
    assert.equal(await DB.prepare("SELECT count(*) AS n FROM discovered_businesses WHERE lifecycle_status='published'").first('n'), 50);
  } finally { await ctx.dispose(); }
});

test('Hourly scan does not skip a full page, a rejected last row, in-flight work or a failed request', async () => {
  const ctx = await setupE2ED1();
  const { DB } = ctx.env;
  const start = Date.UTC(2026, 11, 12, 8);
  const tick = (hour: number, overrides: Partial<Bindings> = {}) =>
    handleDiscoveryScheduled({ cron: DISCOVERY_CRON, scheduledTime: start + hour * 3600000 }, { ...ctx.env, ...overrides });
  const run = (hour: number, fetchImpl: typeof fetch) => handleDiscoveryQueueBatch(
    buildQueueBatch(ctx.sentMessages.splice(0)).batch, ctx.env, undefined,
    { now: start + hour * 3600000 + 500, fetchImpl, skipCache: true },
  );
  try {
    await ensureDefaultDiscoverySources(DB, start);
    assert.equal((await tick(0)).createdJobIds.length, 0);
    await DB.prepare("UPDATE discovery_sources SET permission_status='approved', enabled=1 WHERE id='openstreetmap_overpass'").run();
    await updateDiscoveryBotSettings(DB, { maxBatchSize: 2 }, ADMIN_ACTOR.email, start);
    assert.equal((await tick(0, { OSM_OVERPASS_URL: '' })).createdJobIds.length, 0);
    await tick(0, { DISCOVERY_DRY_RUN: 'true' });
    let networkCalls = 0;
    await run(0, async () => { networkCalls++; return makeOverpassResponse([]); });
    assert.equal(networkCalls, 0);
    assert.equal((await readNationalScan(DB)).lastRun, null);
    assert.equal((await tick(1)).createdJobIds.length, 1);
    assert.equal((await tick(2)).createdJobIds.length, 0);
    const row = { type: 'node', id: 11000000000, lat: 5.525, lon: 7.49, tags: { name: 'Abia Bakery', shop: 'bakery' } };
    const result = await run(2, async () => makeOverpassResponse([row, { ...row, id: row.id + 1, tags: {} }]));
    assert.equal(result.results[0].outcome, 'completed');
    const progress = (await readNationalScan(DB)).cursor;
    assert.deepEqual(progress, { cell: 0, cycle: 1, after: { type: 'node', id: row.id + 1 } });
    assert.equal((await DB.prepare('SELECT state FROM discovered_businesses').first())?.state, 'Abia');
    await tick(3);
    const failure = await run(3, async () => new Response('bad request', { status: 400 }));
    assert.notEqual(failure.results[0].outcome, 'completed');
    assert.deepEqual((await readNationalScan(DB)).cursor, progress);
    await tick(4);
    let query = '';
    await run(4, async (_url, init) => {
      query = new URLSearchParams(String(init?.body)).get('data') ?? '';
      return makeOverpassResponse([{ type: 'way', id: 1, center: { lat: 5.54, lon: 7.48 },
        tags: { name: 'Abia Books', shop: 'books' } }]);
    });
    assert.ok(query.includes('node["name"][~"^(shop|'));
    assert.ok(query.includes('(if:id() > 11000000001)'));
    assert.ok(query.includes('way["name"][~"^(shop|'));
    assert.equal(query.split('\n').filter(line => line.startsWith('  ')).length, 6);
    assert.equal((await readNationalScan(DB)).cursor.cell, 1);
    assert.equal((await tick(4)).createdJobIds.length, 0);
    await tick(5);
    await run(5, async () => Response.json({ remark: 'runtime error: timed out', elements: [] }));
    assert.equal((await readNationalScan(DB)).cursor.cell, 1);
  } finally { await ctx.dispose(); }
});

test('Verifier enrolls existing public listings without discovery, checks identity and rechecks eligibility', async () => {
  const ctx = await setupE2ED1({ OSM_OVERPASS_URL: '' });
  const now = Date.UTC(2026, 11, 13);
  const { DB } = ctx.env;
  const tick = (delta: number) => handleDiscoveryScheduled({ cron: MONITORING_CRON, scheduledTime: now + delta }, ctx.env);
  try {
    await DB.prepare("INSERT INTO user (id,email,created_at,updated_at) VALUES ('naijapages_verified_directory','seed@example.ng',0,0)").run();
    for (const id of ['missing', 'match', 'unrelated', 'pending', 'removed', 'later']) {
      await DB.prepare(`INSERT INTO businesses
        (id,owner_id,name,category,state,lga,address,phone,website,google_map_url,status,created_at,updated_at)
        VALUES (?, 'naijapages_verified_directory','Bakery Ltd','Food','Lagos','Ikeja','Main Road','08035555777',?,'',?,?,0)`)
        .bind(id, id === 'missing' ? null : `https://${id}.example.ng`,
          id === 'pending' ? 'pending' : 'approved', id === 'later' ? 1 : 0).run();
    }
    await updateDiscoveryBotSettings(DB, { discoveryPaused: true, dailyMonitoringLimit: 4 }, ADMIN_ACTOR.email, now);
    const result = await tick(0);
    assert.equal(result.monitoringJobIds.length, 4);
    await DB.prepare("UPDATE businesses SET status='removed' WHERE id='removed'").run();
    const probed: string[] = [];
    const checks = await handleDiscoveryQueueBatch(buildQueueBatch(ctx.sentMessages).batch, ctx.env, undefined, {
      now: now + 1000, fetchImpl: async input => {
        probed.push(String(input));
        return new Response(String(input).includes('match.') ? 'Welcome to Bakery Ltd' : 'Generic landing page');
      },
    });
    assert.ok(checks.results.every(r => r.outcome === 'completed'));
    assert.equal(probed.length, 2);
    assert.ok(probed.every(u => !u.includes('removed')));
    const rows = await DB.prepare('SELECT business_id, last_verified_at, health_status FROM business_monitoring').all();
    assert.deepEqual(rows.results.filter(r => r.last_verified_at).map(r => r.business_id), ['match']);
    assert.equal((await DB.prepare("SELECT count(*) AS n FROM bot_review_queue WHERE review_reason='manual_escalation'").first())?.n, 2);
    const alerts = await listAdminReviewQueue(DB);
    assert.equal(alerts[0].business?.name, 'Bakery Ltd');
    assert.ok(alerts[0].signalDetail);
    const overview = await getAdminDiscoveryOverview(DB, { ...ctx.env, GEMINI_API_KEY: 'secret-test-key' });
    assert.equal(overview.automation.endpointReady, false);
    assert.equal(overview.automation.geminiConfigured, true);
    assert.doesNotMatch(JSON.stringify(overview), /secret-test-key/);
    assert.equal((await tick(600000)).createdJobIds.length, 0);
    assert.equal((await tick(86400000)).monitoringJobIds.length, 1);
    assert.equal((await DB.prepare("SELECT COUNT(*) AS n FROM business_monitoring WHERE business_id='later'").first())?.n, 1);
  } finally { await ctx.dispose(); }
});

test('Gemini is optional, uses a shared daily budget and only accepts a quote from the public excerpt', async () => {
  const ctx = await setupE2ED1();
  const now = Date.UTC(2026, 11, 13);
  const env = { ...ctx.env, GEMINI_API_KEY: 'test-secret' };
  const text = 'We are moving to a new shop. 0803 456 7812 help@example.ng';
  let calls = 0;
  const model: typeof fetch = async (url, init) => {
    ++calls;
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'test-secret');
    assert.doesNotMatch(String(url) + init?.body, /test-secret|456 7812|help@example.ng/);
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
      notice: 'relocation', quote: calls === 1 ? 'We are moving to a new shop' : 'Fabricated quote',
    }) }] } }] });
  };
  try {
    const settings = await getDiscoveryBotSettings(env.DB);
    assert.equal(geminiReviewAssist(env, settings, now, model), undefined);
    const enabled = { ...settings, aiExtractionEnabled: true, aiDailyBudgetCalls: 1 };
    assert.equal(geminiReviewAssist(ctx.env, enabled, now, model), undefined);
    await updateDiscoveryBotSettings(env.DB, { ...enabled, aiDailyBudgetCalls: 0 }, ADMIN_ACTOR.email, now);
    assert.equal(geminiReviewAssist(env, await getDiscoveryBotSettings(env.DB), now, model), undefined);
    const assist = geminiReviewAssist(env, enabled, now, model)!;
    assert.equal(await assist('A bakery'), null);
    const results = await Promise.all([assist(text), assist(text), assist(text)]);
    assert.equal(calls, 1);
    assert.match(results.find(Boolean)!, /moving to a new shop/);
    assert.equal(await geminiReviewAssist(env, enabled, now + 86400000, model)!(text), null);
    assert.equal(calls, 2);
    assert.equal(await geminiReviewAssist(env, enabled, now + 2 * 86400000, async () => new Response('', { status: 429 }))!(text), null);
  } finally { await ctx.dispose(); }
});

test('Website verification excludes maps, social profiles and redirects to them', async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls++;
    return Response.redirect('https://maps.app.goo.gl/example');
  };
  for (const url of ['https://www.google.com/maps', 'https://wa.me/123', 'https://bakery.example.ng']) {
    const probe = await probeBusinessWebsite(url, { fetchImpl });
    assert.deepEqual(probe.detectedSignals, ['excluded_website']);
  }
  assert.equal(calls, 1);
});

test('A scheduled 504 uses the same OSM identities, preserves richer data and resumes on live recovery', async () => {
  const start = Date.UTC(2026, 11, 17, 11);
  const bbox = nationalGrid[0];
  let assetReads = 0;
  const ctx = await setupE2ED1({
    OSM_SNAPSHOT_FALLBACK: 'true',
    ASSETS: { async fetch(req: Request) {
      assetReads++;
      assert.equal(new URL(req.url).pathname, '/api/osm-snapshot/0.json');
      return Response.json({ schema: 1, asOf: '2026-12-16T21:21:18Z', ...bbox, rows: [
        ['node', 4, 5.525, 7.49, 'Old name', 'shop', 'bakery'],
        ['node', 5, 5.529, 7.49, 'Abia Pharmacy', 'amenity', 'pharmacy'],
        ['way', 1, 5.528, 7.49, 'Abia Books', 'shop', 'books'],
        ['relation', 9, 5.530, 7.49, 'Abia Hotel', 'tourism', 'hotel'],
      ] });
    } } as unknown as Fetcher,
  });
  const { DB } = ctx.env;
  const page = async (hour: number, fetchImpl: typeof fetch) => {
    const scheduledTime = start + hour * 3600000;
    const tick = await handleDiscoveryScheduled({ cron: DISCOVERY_CRON, scheduledTime }, ctx.env);
    assert.equal(tick.createdJobIds.length, 1);
    const run = await handleDiscoveryQueueBatch(
      buildQueueBatch(ctx.sentMessages.splice(0)).batch, ctx.env, undefined,
      { now: scheduledTime + 500, fetchImpl, skipCache: true },
    );
    assert.equal(run.results[0].outcome, 'completed');
    return DB.prepare('SELECT accepted_count,duplicate_count,error_message FROM discovery_jobs WHERE id=?')
      .bind(tick.createdJobIds[0]).first();
  };
  try {
    await ensureDefaultDiscoverySources(DB, start);
    await DB.prepare("UPDATE discovery_sources SET permission_status='approved', enabled=1 WHERE id='openstreetmap_overpass'").run();
    await updateDiscoveryBotSettings(DB, { maxBatchSize: 2 }, ADMIN_ACTOR.email, start);
    const existing = await osmSourceAdapter.discover({ bbox, maxResults: 1 }, ctx.env, {
      now: start - 1000, skipCache: true,
      fetchImpl: async () => makeOverpassResponse([{ type: 'node', id: 4, lat: 5.525, lon: 7.49,
        tags: { name: 'Abia Bakery', shop: 'bakery', website: 'https://example.org' } }]),
    });
    await ingestDiscoveredCandidates(DB, { attribution: OSM_ATTRIBUTION, candidates: existing.candidates,
      retrievedAt: start - 1000 });
    const outage = async () => new Response('Gateway timeout', { status: 504 });
    const first = await page(0, outage);
    assert.equal(first?.accepted_count, 1);
    assert.equal(first?.duplicate_count, 1);
    assert.match(String(first?.error_message), /OSM snapshot .*OSM_HTTP_504/);
    const original = await DB.prepare("SELECT * FROM discovered_businesses WHERE source_record_id='node/4'").first();
    assert.equal(original?.name, 'Abia Bakery');
    assert.equal(original?.last_seen_at, start - 1000);
    assert.match(String(original?.website), /example.org/);
    assert.deepEqual((await readNationalScan(DB)).cursor.after, { type: 'node', id: 5 });
    const second = await page(1, outage);
    assert.equal(second?.accepted_count, 2);
    assert.deepEqual((await readNationalScan(DB)).cursor.after, { type: 'relation', id: 9 });
    await page(2, async (_url, init) => {
      const query = new URLSearchParams(String(init?.body)).get('data') ?? '';
      assert.match(query, /relation.*id\(\) > 9/);
      assert.doesNotMatch(query, /  (node|way)\[/);
      return makeOverpassResponse([]);
    });
    assert.equal(assetReads, 2);
    assert.equal((await readNationalScan(DB)).cursor.cell, 1);
    assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM discovered_businesses').first())?.n, 4);
    assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM businesses').first())?.n, 0);
  } finally { await ctx.dispose(); }
});

test('Snapshot fallback rejects missing data and never masks manual errors, provider denials or invalid requests', async () => {
  const scan = { cycle: 1, cell: 0, after: null };
  const request = { bbox: nationalGrid[0], maxResults: 2 };
  let reads = 0;
  const env = {
    OSM_SNAPSHOT_FALLBACK: 'true', OSM_OVERPASS_URL: 'https://overpass.example.org/api/interpreter',
    ASSETS: { async fetch() { reads++; return new Response('<html/>', { headers: { 'content-type': 'text/html' } }); } } as unknown as Fetcher,
  };
  const unavailable = async () => new Response('', { status: 504 });
  for (const status of [400, 403, 404]) {
    await assert.rejects(osmSourceAdapter.discover(request, env,
      { scan, fetchImpl: async () => new Response('', { status }) }), new RegExp('HTTP ' + status));
  }
  await assert.rejects(osmSourceAdapter.discover(request, env, { fetchImpl: unavailable }), /504/);
  await assert.rejects(osmSourceAdapter.discover({ ...request, endpointUrl: env.OSM_OVERPASS_URL },
    env, { scan, fetchImpl: unavailable }), /504/);
  assert.equal(reads, 0);
  await assert.rejects(osmSourceAdapter.discover(request, env, { scan, fetchImpl: unavailable }), /snapshot is unavailable/);
  assert.equal(reads, 1);
});

test('A lost scheduled delivery resumes its exact page after a database outage, even if the first message arrives late', async () => {
  const ctx = await setupE2ED1();
  const { DB } = ctx.env;
  const start = Date.UTC(2026, 11, 18);
  const tick = (delta: number) => handleDiscoveryScheduled(
    { cron: DISCOVERY_CRON, scheduledTime: start + delta }, ctx.env,
  );
  try {
    await ensureDefaultDiscoverySources(DB, start);
    await DB.prepare("UPDATE discovery_sources SET permission_status='approved', enabled=1 WHERE id='openstreetmap_overpass'").run();
    const first = await tick(0);
    const jobId = first.createdJobIds[0];
    assert.ok(jobId);
    const original = ctx.sentMessages.shift()!;
    assert.equal((await tick(600_000)).enqueuedJobIds.length, 0);
    await updateDiscoveryBotSettings(DB, { discoveryPaused: true }, ADMIN_ACTOR.email, start);
    assert.equal((await tick(3_600_000)).enqueuedJobIds.length, 0);
    await updateDiscoveryBotSettings(DB, { discoveryPaused: false }, ADMIN_ACTOR.email, start);
    const recovery = await tick(7_200_000);
    assert.deepEqual(recovery.recoveredOutboxJobIds, [jobId]);
    assert.equal(recovery.createdJobIds.length, 0);
    assert.equal(ctx.sentMessages.length, 1);
    assert.equal((await tick(7_201_000)).enqueuedJobIds.length, 0);
    const run = await handleDiscoveryQueueBatch(
      buildQueueBatch([...ctx.sentMessages, original]).batch, ctx.env, undefined,
      { now: start + 7_202_000, skipCache: true, fetchImpl: async () => makeOverpassResponse([]) },
    );
    assert.deepEqual(run.results.map(r => r.outcome), ['completed', 'skipped_completed']);
    assert.equal((await readNationalScan(DB)).cursor.cell, 1);
  } finally { await ctx.dispose(); }
});

test('Member matching shares directory reads per batch and preserves separate state, phone and domain matches', async () => {
  const ctx = await setupE2ED1();
  const { DB } = ctx.env;
  const now = Date.UTC(2026, 11, 18);
  try {
    await ensureDefaultDiscoverySources(DB, now);
    await DB.prepare("UPDATE discovery_sources SET permission_status='approved', enabled=1 WHERE id='openstreetmap_overpass'").run();
    await DB.prepare("INSERT INTO user (id,email,created_at,updated_at) VALUES ('owner','owner@example.ng',0,0)").run();
    const page = await osmSourceAdapter.discover({ bbox: nationalGrid[0], state: 'Abia', maxResults: 3 }, ctx.env, {
      now, skipCache: true, fetchImpl: async () => makeOverpassResponse([
        { type: 'node', id: 31, lat: 5.53, lon: 7.48, tags: { name: 'Mint Garden', shop: 'bakery', phone: '+2348034441234' } },
        { type: 'node', id: 32, lat: 5.54, lon: 7.48, tags: { name: 'Nneka Books', shop: 'books', website: 'https://books.example.ng/' } },
        { type: 'node', id: 33, lat: 5.55, lon: 7.48, tags: { name: 'Cloud Nine', tourism: 'hotel' } },
      ]),
    });
    assert.equal(page.candidates.length, 3);
    const member = DB.prepare(`INSERT INTO businesses
      (id, owner_id, name, category, state, lga, address, phone, secondary_phone, website, google_map_url, status, created_at, updated_at)
      VALUES (?, 'owner', ?, 'Other', ?, 'Town', 'Market road', '', ?, ?, '', ?, 0, 0)`);
    await DB.batch([
      member.bind('phone', 'Mint Garden', 'Lagos', page.candidates[0].phone, null, 'approved'),
      member.bind('website', 'Nneka Books', 'Kano', null, 'https://WWW.BOOKS.example.ng/find', 'approved'),
      member.bind('state', 'Cloud Nine', 'ABIA', null, null, 'approved'),
      member.bind('hidden', 'Cloud Nine', 'Abia', null, null, 'removed'),
    ]);
    let stateReads = 0;
    let contactReads = 0;
    const tracked = {
      prepare(sql: string) {
        if (sql.includes('FROM businesses') && sql.includes('LOWER(state)')) stateReads++;
        if (sql.includes('FROM businesses') && sql.includes('secondary_phone IN')) contactReads++;
        return DB.prepare(sql);
      },
      batch: DB.batch.bind(DB),
    } as D1Database;
    const result = await ingestDiscoveredCandidates(tracked, {
      attribution: OSM_ATTRIBUTION, candidates: page.candidates, retrievedAt: now,
    });
    assert.equal(result.acceptedCount, 3);
    assert.equal(stateReads, 1);
    assert.equal(contactReads, 1);
    const links = await DB.prepare(`SELECT d.source_record_id, l.matched_business_id
        FROM business_identity_links l JOIN discovered_businesses d ON l.discovered_business_id=d.id
        WHERE l.matched_business_id IS NOT NULL ORDER BY d.source_record_id`).all();
    assert.deepEqual(links.results, [
      { source_record_id: 'node/31', matched_business_id: 'phone' },
      { source_record_id: 'node/32', matched_business_id: 'website' },
      { source_record_id: 'node/33', matched_business_id: 'state' },
    ]);
    const overview = await getAdminDiscoveryOverview(DB);
    assert.equal(overview.metrics.memberListings, 3);
    assert.equal(overview.coverage.byState.find(s => s.state === 'Abia')?.memberListings, 1);
    assert.equal(overview.coverage.byState.find(s => s.state === 'Abia')?.discoveredCandidates, 3);
    assert.equal(overview.coverage.byCategory.find(c => c.category === 'Other')?.memberListings, 3);
  } finally { await ctx.dispose(); }
});

test('D1 persists a 40% minimum and publishes qualifying single-source listings without verifying ownership', async () => {
  const ctx = await setupE2ED1();
  const { DB } = ctx.env;
  const now = Date.UTC(2026, 11, 18);
  try {
    await ensureDefaultDiscoverySources(DB, now);
    await DB.prepare("UPDATE discovery_sources SET permission_status='approved', enabled=1, reliability_score=0.60 WHERE id='openstreetmap_overpass'").run();
    await updateDiscoveryBotSettings(DB, {
      autoPublishEnabled: true, autoPublishMinConfidence: 0.4, autoPublishMinSources: 1,
    }, ADMIN_ACTOR.email, now);
    assert.equal((await getDiscoveryBotSettings(DB)).autoPublishMinConfidence, 0.40);
    await assert.rejects(DB.prepare('UPDATE discovery_bot_settings SET auto_publish_min_confidence=0.399').run(), /CHECK/);
    const page = await osmSourceAdapter.discover({ bbox: nationalGrid[0], state: 'Abia', maxResults: 2 }, ctx.env, {
      now, skipCache: true, fetchImpl: async () => makeOverpassResponse([
        { type: 'node', id: 11, lat: 5.53, lon: 7.48, tags: { name: 'Riverbend Stationery', shop: 'stationery' } },
        { type: 'node', id: 12, lat: 5.54, lon: 7.48, tags: { name: 'Sunrise Tailoring', shop: 'tailor' } },
      ]),
    });
    assert.equal(page.candidates.length, 2);
    const ingest = (index: number) => ingestDiscoveredCandidates(DB, {
      attribution: OSM_ATTRIBUTION, candidates: [page.candidates[index]], retrievedAt: now,
    });
    assert.equal((await ingest(0)).autoPublishedCount, 1);
    const row = await DB.prepare("SELECT id,confidence_score FROM discovered_businesses WHERE source_record_id='node/11'")
      .first<{ id: string; confidence_score: number }>();
    assert.equal(row?.confidence_score, 0.4);
    assert.equal((await getBusinessById(DB, row.id))?.isVerified, false);
    assert.equal((await ingest(0)).autoPublishedCount, 0);
    assert.equal(await DB.prepare('SELECT count(*) AS n FROM business_monitoring').first('n'), 1);
    await DB.prepare("UPDATE discovery_sources SET reliability_score=0.596 WHERE id='openstreetmap_overpass'").run();
    assert.equal((await ingest(1)).queuedForReviewCount, 1);
    assert.equal(await DB.prepare("SELECT confidence_score FROM discovered_businesses WHERE review_status='needs_review'").first('confidence_score'), 0.399);
    assert.equal(await DB.prepare("SELECT count(*) AS n FROM bot_review_queue WHERE review_status='pending'").first('n'), 1);

    // An administrator's open investigation takes priority over an improved score.
    await DB.prepare("UPDATE bot_review_queue SET review_status='in_review' WHERE review_status='pending'").run();
    await DB.prepare("UPDATE discovery_sources SET reliability_score=0.80 WHERE id='openstreetmap_overpass'").run();
    const improved = await ingestDiscoveredCandidates(DB, {
      attribution: OSM_ATTRIBUTION, retrievedAt: now + 1000,
      candidates: [{ ...page.candidates[1], description: 'New opening hours', website: 'https://example.ng/' }],
    });
    assert.equal(improved.updatedCount, 1);
    assert.equal(improved.autoPublishedCount, 0);
    assert.equal(await DB.prepare("SELECT review_status FROM discovered_businesses WHERE source_record_id='node/12'").first('review_status'), 'needs_review');
  } finally { await ctx.dispose(); }
});

test('upgrading the confidence constraint preserves every existing bot control', async () => {
  const ctx = await setupE2ED1({}, MIGRATION_SQLS.slice(0, 8));
  const { DB } = ctx.env;
  try {
    const before = await updateDiscoveryBotSettings(DB, {
      autoPublishMinConfidence: 0.72, autoPublishEnabled: true, autoPublishMinSources: 3,
      aiExtractionEnabled: true, aiDailyBudgetCalls: 32, dailyMonitoringLimit: 53, discoveryPaused: true,
    }, ADMIN_ACTOR.email, 1234567);
    const statements = MIGRATION_SQLS[8].replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
    await DB.batch(statements.map(stmt => DB.prepare(stmt)));
    assert.deepEqual(await getDiscoveryBotSettings(DB), before);
    await updateDiscoveryBotSettings(DB, { autoPublishMinConfidence: 0.40 }, ADMIN_ACTOR.email, 1234568);
    assert.equal((await getDiscoveryBotSettings(DB)).autoPublishMinConfidence, 0.4);
  } finally { await ctx.dispose(); }
});

test('identity resolution needs an outlet-level match and protects different services, units and contacts', () => {
  const a = { name: 'Unity Market', category: 'Retail', state: 'Abia', lga: 'Umuahia North',
    phone: '08038032145', address: '12 Market Rd', website: 'https://example.org',
    latitude: 5.525, longitude: 7.45 };
  assert.equal(decideIdentity(a, { ...a, address: '12 Market Road', phone: '+2348038032145' })?.action, 'merge_duplicate');
  assert.equal(decideIdentity(a, { ...a, latitude: 5.59, address: '19 Central Avenue' })?.action, 'keep_separate_branch');
  assert.equal(decideIdentity(a, { ...a, latitude: 5.59 }), null);
  for (const change of [
    { name: 'Unity Market Annex' }, { category: 'Restaurants' }, { address: '13 Market Road' },
    { lga: 'Umuahia South' }, { phone: '08038032567' }, { website: 'https://different.example.org' },
    { state: 'Enugu' }, { latitude: 5.526 }, { latitude: -60 }, { longitude: null }, { address: null },
  ]) assert.equal(decideIdentity(a, { ...a, ...change }), null);
  const sparse = { name: 'Unity Market', category: 'Retail', state: 'Abia', website: 'https://example.org' };
  assert.equal(decideIdentity(sparse, sparse), null);
  assert.equal(decideIdentity({ ...sparse, phone: a.phone }, { ...sparse, phone: a.phone }), null);
  assert.equal(decideIdentity({ ...a, subcategory: 'amenity:bank' }, { ...a, subcategory: 'amenity:atm' }), null);
});

test('automatic merges use the inclusive 100 m radius without rounding or crossing branch boundaries', () => {
  const place = { name:'Unity Pharmacy',category:'Health',subcategory:'amenity:pharmacy',state:'Abia',
    latitude:5.525,longitude:7.45,source_id:'openstreetmap_overpass',source_record_type:'osm_node' };
  const north = (metres:number) => ({ ...place, latitude:place.latitude + (metres/6371000)*180/Math.PI });
  for (const distance of [0,0.25,15,55,99.99,100]) {
    const result = decideIdentity(place, { ...north(distance),name:' UNITY pharmacy ' });
    assert.equal(result?.action,'merge_duplicate',String(distance));
    assert.match(result!.reason,/100 m/);
  }
  for (const distance of [100.001,100.4,101,120,180]) {
    assert.equal(decideIdentity(place,north(distance)),null,String(distance));
  }
  for (const change of [{name:'Unity Dental'}, {category:'Beauty'}, {subcategory:'amenity:clinic'},
      {latitude:null,longitude:null}, {longitude:NaN}, {state:'Rivers'}, {address:'Unit 4 Market Plaza'}]) {
    assert.equal(decideIdentity(place,{...north(60),...change}),null);
  }
  for (const field of ['branch','ref','addr:unit','addr:floor','addr:housenumber','level']) {
    const raw = (value:string) => JSON.stringify({tags:{[field]:value}});
    assert.equal(decideIdentity({...place,raw_source_data_json:raw('1')},
      {...north(2),raw_source_data_json:raw('2')}),null,field);
  }
  const member = { ...place,latitude:null,longitude:null,source_id:null,source_record_type:null };
  assert.equal(decideIdentity(place,{...member,google_map_url:'https://maps.google.com/?q=5.5258,7.45'})?.action,'merge_duplicate');
  assert.equal(decideIdentity(place,{...member,google_map_url:'https://maps.google.com/?q=5.526,7.45'}),null);
  assert.equal(decideIdentity(place,{...member,google_map_url:'https://google.com/maps/place/Unity/@5.525,7.45,17z'}),null);
  const contact = { ...member,phone:'08031234567',address:'12 Main Street',city:'Aba' };
  assert.equal(decideIdentity(contact,contact),null);
});

test('national scan merges one point and outline, publishes separate bank branches and preserves ambiguous matches', async () => {
  const ctx = await setupE2ED1();
  const { DB } = ctx.env;
  const now = Date.UTC(2026, 11, 18, 18);
  try {
    await ensureDefaultDiscoverySources(DB, now);
    await DB.prepare("UPDATE discovery_sources SET permission_status='approved',enabled=1 WHERE id='openstreetmap_overpass'").run();
    await updateDiscoveryBotSettings(DB, { autoPublishEnabled: true, autoPublishMinConfidence: 0.4, autoPublishMinSources: 1 }, ADMIN_ACTOR.email, now);
    const elements = [
      { type: 'node', id: 1, lat: 5.525, lon: 7.45, tags: { name: 'River View Hospital', healthcare: 'hospital' } },
      { type: 'node', id: 2, lat: 5.545, lon: 7.45, tags: { name: 'Garden Bank', amenity: 'bank' } },
      { type: 'node', id: 3, lat: 5.5472, lon: 7.45, tags: { name: 'Garden Bank', amenity: 'bank' } },
      { type: 'node', id: 4, lat: 5.565, lon: 7.45, tags: { name: 'Sky Garden', amenity: 'restaurant' } },
      { type: 'node', id: 5, lat: 5.56503, lon: 7.45, tags: { name: 'Sky Garden', tourism: 'guest_house' } },
      { type: 'way', id: 6, center: { lat: 5.52583, lon: 7.45 }, tags: { name: 'River View Hospital', healthcare: 'hospital' } },
    ];
    await handleDiscoveryScheduled({ cron: DISCOVERY_CRON, scheduledTime: now }, ctx.env);
    const run = await handleDiscoveryQueueBatch(buildQueueBatch(ctx.sentMessages.splice(0)).batch, ctx.env, undefined,
      { now: now + 100, fetchImpl: async () => makeOverpassResponse(elements), skipCache: true });
    assert.equal(run.results[0].outcome, 'completed');
    const rows = (await DB.prepare('SELECT id,source_record_id,review_status FROM discovered_businesses ORDER BY source_record_id')
      .all<{id:string;source_record_id:string;review_status:string}>()).results;
    assert.deepEqual(rows.map(r => r.review_status), ['approved','approved','approved','approved','needs_review','duplicate']);
    assert.equal((await getBusinessById(DB, rows[5].id))?.id, rows[0].id);
    assert.equal((await getBusinessById(DB, rows[2].id))?.id, rows[2].id);
    assert.equal(await getBusinessById(DB, rows[4].id), null);
    assert.equal(await DB.prepare("SELECT count(*) AS n FROM business_monitoring").first('n'), 4);
    assert.ok(await DB.prepare("SELECT id FROM business_evidence WHERE discovered_business_id=?").bind(rows[5].id).first());
    const decisions = (await DB.prepare(`SELECT admin_decision,review_status FROM bot_review_queue
      WHERE decided_by='system:identity-resolution' ORDER BY admin_decision`).all()).results;
    assert.deepEqual(decisions, [{admin_decision:'keep_separate_branch',review_status:'approved'},
      {admin_decision:'merge_duplicate',review_status:'merged'}]);
    assert.equal((await resolvePendingIdentities(DB, now + 200)).merged, 0);
    assert.equal(await DB.prepare("SELECT count(*) AS n FROM business_change_history WHERE change_source='deduplication_engine'").first('n'), 2);
    await DB.prepare("UPDATE discovered_businesses SET lifecycle_status='archived' WHERE id=?").bind(rows[0].id).run();
    assert.equal(await getBusinessById(DB, rows[5].id), null);
  } finally { await ctx.dispose(); }
});

test('duplicate arbitration skips manual reviews, paused publishing, revoked sources and competing targets', async () => {
  const ctx = await setupE2ED1();
  const { DB } = ctx.env;
  const now = Date.UTC(2026, 11, 18, 19);
  try {
    await ensureDefaultDiscoverySources(DB, now);
    await DB.prepare("UPDATE discovery_sources SET permission_status='approved',enabled=1 WHERE id='openstreetmap_overpass'").run();
    await updateDiscoveryBotSettings(DB, { autoPublishEnabled: true, autoPublishMinConfidence: 0.4, autoPublishMinSources: 1 }, ADMIN_ACTOR.email, now);
    const place = { lat: 5.525, lon: 7.45 };
    const tags = { name: 'River View Hospital', healthcare: 'hospital' };
    const page = await osmSourceAdapter.discover({ bbox: nationalGrid[0], state: 'Abia', maxResults: 3 }, ctx.env, {
      now, skipCache:true, fetchImpl:async () => makeOverpassResponse([
        { type:'node',id:1,...place,tags },
        { type:'node',id:2,...place,tags:{ name:'Alpha Books',shop:'books' } },
        { type:'way',id:3,center:place,tags },
      ]),
    });
    await ingestDiscoveredCandidates(DB,{ attribution:OSM_ATTRIBUTION,candidates:page.candidates,retrievedAt:now });
    const [initial,other,duplicate] = (await DB.prepare('SELECT id FROM discovered_businesses ORDER BY source_record_id').all<{id:string}>()).results;
    const task = await DB.prepare("SELECT id FROM bot_review_queue WHERE discovered_business_id=?").bind(duplicate.id).first<{id:string}>();
    assert.ok(task);
    for (const [off,on] of [
      ["UPDATE bot_review_queue SET review_status='in_review'", "UPDATE bot_review_queue SET review_status='pending'"],
      ["UPDATE discovery_bot_settings SET discovery_paused=1", "UPDATE discovery_bot_settings SET discovery_paused=0"],
      ["UPDATE discovery_bot_settings SET auto_publish_enabled=0", "UPDATE discovery_bot_settings SET auto_publish_enabled=1"],
      ["UPDATE discovery_sources SET enabled=0", "UPDATE discovery_sources SET enabled=1 WHERE id='openstreetmap_overpass'"],
      ["UPDATE discovery_bot_settings SET auto_publish_min_confidence=0.9", "UPDATE discovery_bot_settings SET auto_publish_min_confidence=0.4"],
    ]) {
      await DB.prepare(off).run();
      assert.equal((await resolvePendingIdentities(DB,now+5)).checked,0);
      await DB.prepare(on).run();
    }
    await assert.rejects(decideAdminReviewQueueItem(DB,ADMIN_ACTOR,task.id,{
      action:'edit_candidate', edits:{website:'invalid url'},
    }), /valid http/);
    assert.equal(await DB.prepare('SELECT review_status FROM bot_review_queue WHERE id=?').bind(task.id).first('review_status'),'pending');
    await DB.prepare(`INSERT INTO business_identity_links (id,canonical_group_id,discovered_business_id,
      matched_discovered_business_id,decision,created_at,updated_at) VALUES ('extra','other',?,?,'possible_duplicate',0,0)`)
      .bind(duplicate.id,other.id).run();
    assert.equal((await resolvePendingIdentities(DB,now+10)).checked,0);
    await assert.rejects(decideAdminReviewQueueItem(DB,ADMIN_ACTOR,task.id,{action:'merge_duplicate'}), /Select one/);
    await decideAdminReviewQueueItem(DB,ADMIN_ACTOR,task.id,{action:'merge_duplicate',targetId:initial.id});
    assert.equal(await DB.prepare("SELECT resolution_status FROM business_identity_links WHERE id='extra'").first('resolution_status'),'open');
    assert.equal((await getBusinessById(DB,duplicate.id))?.id,initial.id);
  } finally { await ctx.dispose(); }
});

test('review page loads current comparisons, guards merge targets and filters across pages', async () => {
  const ctx = await setupE2ED1();
  const { DB } = ctx.env;
  const now = Date.UTC(2026,11,18,21);
  try {
    await ensureDefaultDiscoverySources(DB, now);
    await DB.prepare("UPDATE discovery_sources SET permission_status='approved',enabled=1 WHERE id='openstreetmap_overpass'").run();
    await updateDiscoveryBotSettings(DB, { autoPublishEnabled:true, autoPublishMinConfidence:0.4, autoPublishMinSources:1 }, ADMIN_ACTOR.email, now);
    const page = await osmSourceAdapter.discover({ bbox:nationalGrid[0],state:'Abia',maxResults:4 },ctx.env,{
      now,skipCache:true,fetchImpl:async()=>makeOverpassResponse([
        {type:'node',id:101,lat:5.525,lon:7.45,tags:{name:'North House',tourism:'guest_house'}},
        {type:'node',id:102,lat:5.5251,lon:7.45,tags:{name:'North House',amenity:'restaurant'}},
        {type:'node',id:103,lat:5.535,lon:7.46,tags:{name:'South House',tourism:'guest_house'}},
        {type:'node',id:104,lat:5.5351,lon:7.46,tags:{name:'South House',amenity:'restaurant'}},
      ]),
    });
    await ingestDiscoveredCandidates(DB,{attribution:OSM_ATTRIBUTION,candidates:page.candidates,retrievedAt:now});
    const [target,candidate] = (await DB.prepare('SELECT id FROM discovered_businesses ORDER BY source_record_id').all<{id:string}>()).results;
    await DB.prepare("UPDATE discovered_businesses SET name='North House Lodge',address='25 West Road',phone='08031111111' WHERE id=?").bind(target.id).run();
    await DB.prepare("UPDATE bot_review_queue SET duplicate_candidates_json='[]' WHERE discovered_business_id=?").bind(candidate.id).run();
    const options = {group:'duplicates',search:'north',limit:1};
    const queue = await getAdminReviewPage(DB,options);
    assert.equal(queue.items.length,1);
    const task = queue.items[0];
    assert.equal(task.candidate?.subcategory,'amenity:restaurant');
    assert.ok(task.evidence.length);
    const match = task.duplicateCandidates.find(m=>m.candidateId===target.id);
    assert.ok(match && match.canMerge && match.listing);
    assert.equal(match.listing.name,'North House Lodge');
    assert.equal(match.listing.address,'25 West Road');
    assert.equal(match.listing.phone,'08031111111');
    assert.equal(match.listing.subcategory,'tourism:guest_house');
    assert.ok('distanceMeters' in match && match.distanceMeters != null && Math.abs(match.distanceMeters - 11.1195) < 0.001);
    assert.equal('raw_source_data_json' in match.listing,false);
    const first = await getAdminReviewPage(DB,{status:'all',limit:1});
    const second = await getAdminReviewPage(DB,{status:'all',limit:1,offset:1});
    assert.equal(first.duplicates,2);
    assert.notEqual(first.items[0].id,second.items[0].id);
    assert.equal((await getAdminReviewPage(DB,{group:'other'})).items.length,0);
    await DB.prepare("UPDATE discovered_businesses SET lifecycle_status='archived' WHERE id=?").bind(target.id).run();
    await DB.prepare("INSERT INTO user (id,email,created_at,updated_at) VALUES ('owner','review@example.ng',0,0)").run();
    await DB.prepare(`INSERT INTO businesses
      (id,owner_id,name,category,state,lga,address,phone,google_map_url,status,created_at,updated_at)
      VALUES ('member','owner','North House','Food','Abia','Umuahia North','12 West Road','08033333333','','approved',0,0)`).run();
    await DB.prepare(`INSERT INTO business_identity_links
      (id,canonical_group_id,discovered_business_id,matched_business_id,decision,created_at,updated_at)
      VALUES ('link','group',?,'member','possible_duplicate',0,0)`).bind(candidate.id).run();
    const updated = (await getAdminReviewPage(DB,options)).items[0].duplicateCandidates;
    assert.equal(updated[0].candidateId,'member');
    assert.equal(updated[0].listing?.address,'12 West Road');
    assert.equal(updated[0].listing?.coordinates,null);
    assert.equal(updated[0].canMerge,true);
    assert.equal(updated.find(m=>m.candidateId===target.id)?.canMerge,false);
    const withMap = async (url: string) => {
      await DB.prepare("UPDATE businesses SET google_map_url=? WHERE id='member'").bind(url).run();
      return (await getAdminReviewPage(DB,options)).items[0].duplicateCandidates[0];
    };
    for (const url of ['https://maps.google.com/?q=5.525%2C+7.45',
      'https://www.google.com/maps/place/North/@6.1,7.5,17z/data=!8m2!3d5.525!4d7.45!16sabc']) {
      const pinned = await withMap(url);
      assert.deepEqual(pinned.listing?.coordinates,{latitude:5.525,longitude:7.45});
      assert.ok('distanceMeters' in pinned && pinned.distanceMeters != null && Math.abs(pinned.distanceMeters - 11.1195) < 0.001);
    }
    for (const url of ['https://google.com/maps/place/North/@6.1,7.5,17z',
      'https://google.com/maps/dir/North/South/data=!3d5.525!4d7.45',
      'https://google.com/maps/search/?query=0,0', 'https://maps.app.goo.gl/abc?q=5.525,7.45']) {
      assert.equal((await withMap(url)).listing?.coordinates,null);
    }
    await DB.prepare("UPDATE business_identity_links SET resolution_status='confirmed_distinct_branch' WHERE id='link'").run();
    const separate = (await getAdminReviewPage(DB,options)).items[0].duplicateCandidates;
    assert.equal(separate.some(m=>m.canMerge),false);
  } finally { await ctx.dispose(); }
});

test('screening precedes publication and identity resolution, cleanup protects edits and is repeatable', async () => {
  const ctx = await setupE2ED1();
  const { DB } = ctx.env;
  const now = Date.UTC(2026,11,19,9);
  try {
    await ensureDefaultDiscoverySources(DB, now);
    await DB.prepare("UPDATE discovery_sources SET permission_status='approved',enabled=1 WHERE id='openstreetmap_overpass'").run();
    await updateDiscoveryBotSettings(DB,{autoPublishEnabled:true,autoPublishMinConfidence:0.4,autoPublishMinSources:1},ADMIN_ACTOR.email,now);
    const page = await osmSourceAdapter.discover({ bbox:nationalGrid[0],state:'Abia',maxResults:7 },ctx.env,{
      now,skipCache:true,fetchImpl:async()=>makeOverpassResponse([
        'Ada Bakery','Aba Furniture','Pine Mart','Sunrise Electronics','Great Carpets','Luna Designs','690 Milford Okilo Road',
      ].map((name,i)=>({type:'node',id:100+i,lat:5.525+i/100,lon:7.45,tags:{name,shop:'variety_store'}}))),
    });
    assert.equal(page.candidates.length,6);
    assert.equal(page.rejectionReasons.address_only,1);
    const address = { ...page.candidates[0], sourceRecordId:'node/900',name:'28 Baybridge Road',confidenceScore:1 };
    const report = await ingestDiscoveredCandidates(DB,{attribution:OSM_ATTRIBUTION,candidates:[...page.candidates,address],retrievedAt:now});
    assert.equal(report.rejectionReasons.address_only,1);
    const rows = (await DB.prepare('SELECT id,name FROM discovered_businesses ORDER BY source_record_id').all<{id:string;name:string}>()).results;
    assert.equal(rows.length,6);
    const [good,road,house,reviewed,changed,inReview] = rows;
    const place = {name:'28 Baybridge Road',state:'Abia',category:'Retail',subcategory:'shop:variety_store',latitude:5.53,longitude:7.45};
    assert.equal(decideIdentity(place,{...place,longitude:7.48}),null);
    assert.equal(decideIdentity({...place,name:'Luna',raw_source_data_json:'{"tags":{"access":"private"}}'},
      {...place,name:'Luna',longitude:7.48}),null);

    // Simulate historic rows from the unfiltered snapshot.
    for (const [i,row] of [road,house,reviewed,changed,inReview].entries()) {
      await DB.prepare('UPDATE discovered_businesses SET name=? WHERE id=?')
        .bind(row===house?'Private Residence':(i+1)+' Baybridge Road',row.id).run();
    }
    for (const row of [house,inReview]) {
      await DB.prepare("UPDATE discovered_businesses SET review_status='needs_review',lifecycle_status='pending_admin_review' WHERE id=?").bind(row.id).run();
      await DB.prepare(`INSERT INTO bot_review_queue
        (id,discovered_business_id,review_reason,suggested_action,review_status,created_at,updated_at)
        VALUES (?,?,'possible_duplicate','merge_duplicate',?,0,0)`).bind('review-'+row.id,row.id,row===house?'pending':'in_review').run();
    }
    await DB.prepare(`INSERT INTO business_change_history
      (id,discovered_business_id,field_changed,change_source,applied_mode,created_at)
      VALUES ('manual',?,'name','admin_review','admin_approved',0)`).bind(reviewed.id).run();
    const result = await previewNonBusinesses(DB,0);
    assert.deepEqual(result.items.map(m=>m.id),[road.id,house.id,changed.id]);
    assert.ok(await getBusinessById(DB,road.id));
    await DB.prepare('UPDATE discovered_businesses SET updated_at=updated_at+1 WHERE id=?').bind(changed.id).run();
    const selections = [...result.items,{id:good.id,version:now},{id:reviewed.id,version:now}];
    assert.equal((await hideNonBusinesses(DB,ADMIN_ACTOR,selections,now+100)).hidden,2);
    assert.equal((await hideNonBusinesses(DB,ADMIN_ACTOR,selections,now+200)).hidden,0);
    assert.equal(await getBusinessById(DB,road.id),null);
    for (const row of [good,reviewed,changed]) assert.ok(await getBusinessById(DB,row.id));
    assert.equal(await DB.prepare('SELECT review_status FROM bot_review_queue WHERE discovered_business_id=?').bind(house.id).first('review_status'),'rejected');
    assert.equal(await DB.prepare('SELECT health_status FROM business_monitoring WHERE discovered_business_id=?').bind(road.id).first('health_status'),'archived');
    assert.equal(await DB.prepare("SELECT count(*) AS n FROM business_change_history WHERE id GLOB 'filter_*'").first('n'),2);
    assert.equal((await previewNonBusinesses(DB,0)).items.length,1);
    await assert.rejects(hideNonBusinesses(DB,ADMIN_ACTOR,[]));
  } finally { await ctx.dispose(); }
});

test('the bot skips a whole snapshot page of non-businesses and resumes at the next shop', async () => {
  const bbox = nationalGrid[0];
  const env = {
    OSM_SNAPSHOT_FALLBACK:'true', OSM_OVERPASS_URL:'https://overpass.example.org/api/interpreter',
    ASSETS: { async fetch() {
      return Response.json({ schema:1, asOf:'2026-12-16T21:21:18Z', ...bbox, rows:[
        ['node',4,5.525,7.49,'13 Market Road','shop','variety_store'],
        ['node',5,5.529,7.49,'28 Baybridge Road','tourism','apartment'],
        ['way',6,5.528,7.49,'Abia Books','shop','books'],
      ] });
    } } as unknown as Fetcher,
  };
  const request = { bbox,maxResults:2 };
  const options = { now:Date.UTC(2026,11,19),skipCache:true,fetchImpl:async()=>new Response('',{status:504}) };
  const first = await osmSourceAdapter.discover(request,env,{...options,scan:{cycle:1,cell:0,after:null}});
  assert.equal(first.candidates.length,0);
  assert.equal(first.rejectedCount,2);
  assert.deepEqual(first.nextScan?.after,{type:'node',id:5});
  const next = await osmSourceAdapter.discover(request,env,{...options,scan:first.nextScan});
  assert.deepEqual(next.candidates.map(c=>c.name),['Abia Books']);
  assert.equal(next.nextScan?.cell,1);
});

test('manual 100 m sweep keeps its position as rows disappear and does not publish branches', async () => {
  const ctx = await setupE2ED1();
  const {DB} = ctx.env;
  const now = Date.UTC(2026,11,22,15);
  try {
    await ensureDefaultDiscoverySources(DB,now);
    await DB.prepare("UPDATE discovery_sources SET permission_status='approved',enabled=1 WHERE id='openstreetmap_overpass'").run();
    await updateDiscoveryBotSettings(DB,{autoPublishEnabled:true,autoPublishMinConfidence:0.4,autoPublishMinSources:1},ADMIN_ACTOR.email,now);
    await DB.batch([
      DB.prepare(`WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM seq WHERE n<21)
        INSERT INTO discovered_businesses(id,source_id,source_record_id,source_record_type,name,normalized_name,category,subcategory,
          state,latitude,longitude,review_status,lifecycle_status,confidence_score,verification_notes,first_seen_at,last_seen_at,created_at,updated_at)
        SELECT printf('dbiz_%02d',n),'openstreetmap_overpass','node/'||(n+1),'osm_node','Unity Books','unity books','Retail','shop:books',
          'Abia',CASE WHEN n=0 THEN 5.525 WHEN n=10 THEN 5.527 WHEN n IN (1,21) THEN 5.5258 ELSE 5.526 END,7.45,
          CASE WHEN n=0 THEN 'approved' ELSE 'needs_review' END,CASE WHEN n=0 THEN 'published' ELSE 'pending_admin_review' END,
          0.8,'{"contradictionCount":0,"closureSignalCount":0}',0,0,0,0 FROM seq`),
      DB.prepare(`INSERT INTO business_evidence(id,discovered_business_id,source_id,evidence_type,field_name,collected_at,created_at)
        SELECT 'e'||id,id,source_id,'source_record','name',0,0 FROM discovered_businesses`),
      DB.prepare(`INSERT INTO business_identity_links(id,canonical_group_id,discovered_business_id,matched_discovered_business_id,decision,created_at,updated_at)
        SELECT 'l'||id,'group',id,'dbiz_00','possible_duplicate',0,0 FROM discovered_businesses WHERE id!='dbiz_00'`),
      DB.prepare(`INSERT INTO bot_review_queue(id,discovered_business_id,review_reason,suggested_action,confidence_score,created_at,updated_at)
        SELECT 'q'||id,id,'possible_duplicate','request_verification',0.8,0,0 FROM discovered_businesses WHERE id!='dbiz_00'`),
    ]);
    const first = await resolvePendingIdentities(DB,now,{after:'',includeBranches:false});
    assert.deepEqual(first,{checked:20,merged:1,branches:0,next:'qdbiz_20'});
    const second = await resolvePendingIdentities(DB,now+1,{after:first.next!,includeBranches:false});
    assert.deepEqual(second,{checked:1,merged:1,branches:0,next:null});
    assert.equal((await getBusinessById(DB,'dbiz_21'))?.id,'dbiz_00');
    assert.equal(await DB.prepare("SELECT count(*) AS n FROM bot_review_queue WHERE review_status='pending' AND updated_at=0").first('n'),19);
    assert.equal(await DB.prepare("SELECT count(*) AS n FROM business_change_history WHERE reason LIKE '%100 m%'").first('n'),2);
    const rerun = await resolvePendingIdentities(DB,now+2,{after:'',includeBranches:true});
    assert.equal(rerun.merged,0);
    assert.equal(rerun.branches,1);
  } finally { await ctx.dispose(); }
});

import { marketLinks, marketOverview, moderateMarket, previewWatchEnabled, runMarketWatch } from './services/market/watch';
import { deferOnQuota, PREVIEW_PUBLIC_WRITE_BUDGET, previewRetryAt } from './services/market/previewQuota';
import { categoryPage, connection, discoverLinks, hour, pageStatus, readSiteRules, robotRules, secureUrl, sources as marketSources } from './services/market/sources';

const marketAd='https://jiji.ng/ikeja/mobile-phones/apple-iphone-14-pro-128-gb-silver-aa1234bb5678cc99.html';
const listingHtml='<title>Phone ▷ Price: ₦ 325,000 on Jiji.ng</title><link href="'+marketAd+'" rel="canonical">Show contact';
const listingIndex='<a href="'+marketAd+'?tracking=1">Private seller name</a><a href="'+marketAd+'">Duplicate</a>';

test('market watch filters unsafe destinations and honours the source rules and product identity',()=>{
  const source=marketSources[0];
  const allowed=robotRules('User-agent: *\nDisallow: /private/\nDisallow: /*?sort=\nAllow: /private/public$\nUser-agent: other\nDisallow: /');
  for(const x of ['/private/hidden','/private/public/other','/search?sort=3']) assert.equal(allowed(new URL(x,'https://jiji.ng')),false);
  assert.equal(allowed(new URL('https://jiji.ng/private/public')),true);
  assert.throws(()=>robotRules('<html>just a moment</html>'));
  for(const x of ['http://jiji.ng','https://x:jiji@jiji.ng','https://jiji.ng.evil.org','https://jiji.ng:444','https://localhost']) assert.equal(secureUrl(x,source.host),null);
  const offers=discoverLinks(source,listingIndex+'<a href="https://other.ng/test">Wrong</a>',allowed);
  assert.equal(offers.length,1);
  assert.equal(offers[0].url,marketAd);
  assert.equal(offers[0].title,'Apple iPhone 14 Pro 128GB');
  assert.equal(discoverLinks(source,listingIndex,()=>false).length,0);
  assert.equal(pageStatus(source,marketAd,200,'<title>Sign in</title>'+listingHtml),null);
  assert.equal(pageStatus(source,marketAd,200,listingHtml.replace('ikeja','abuja')),null);
  const structured=(url:string)=>'<script type="application/ld+json">'+JSON.stringify({'@type':'Product',url,offers:{availability:'https://schema.org/SoldOut'}})+'</script>';
  assert.equal(pageStatus(source,marketAd,200,listingHtml+structured('https://jiji.ng/other'))?.state,'live');
  assert.equal(pageStatus(source,marketAd,200,listingHtml+structured(marketAd))?.state,'ended');
  assert.equal(discoverLinks(marketSources[1],'<a href="/infinix-smart-6-plus-9141">Item</a>',allowed)[0].id,'selloff:9141');
});

test('Preview marketplace checks require explicit opt-in and leave directory dry runs and cooldowns intact', async () => {
  const ctx = await setupE2ED1({
    APP_ENV: 'preview', MARKET_WATCH_ENABLED: 'true', DISCOVERY_DRY_RUN: 'true', DISCOVERY_ENABLED: 'false',
  });
  try {
    const env = { ...ctx.env, MARKET_WATCH_DRY_RUN: 'false' };
    assert.equal(previewWatchEnabled(ctx.env), false);
    assert.equal(previewWatchEnabled({ ...env, MARKET_WATCH_ENABLED: 'false' }), false);
    assert.equal(previewWatchEnabled({ ...env, APP_ENV: 'production' }), false);
    const fixture = async (url: string) => new Response(url.endsWith('/robots.txt')
      ? 'User-agent: *\nAllow: /' : url === marketAd ? listingHtml : listingIndex);
    const now = Date.now();
    assert.equal(await runMarketWatch(ctx.env, undefined, fixture, now), null);
    assert.equal(await runMarketWatch({ ...env, APP_ENV: 'production' }, undefined, fixture, now), null);
    const first = await runMarketWatch(env, undefined, fixture, now);
    assert.equal(first?.source, 'Jiji');
    assert.equal(first?.active, 1);
    assert.equal((await marketLinks(env, {})).items.length, 1);
    await assert.rejects(runMarketWatch(env, 'jiji', fixture, now + 30_000), /cooling down/);
    await env.DB.prepare('UPDATE discovery_bot_settings SET global_paused=1').run();
    const tasks: Promise<unknown>[] = [];
    const execution = { waitUntil(job: Promise<unknown>) { tasks.push(job); } } as ExecutionContext;
    const read = async (bindings: Bindings, page: number) => {
      const response = await worker.fetch!(new Request('https://preview.example/api/v1/marketplace/links?view=grid&page='+page), bindings, execution);
      assert.equal(response.status, 200);
      return (await response.json() as {data: {refreshPreview?: boolean}}).data.refreshPreview;
    };
    assert.equal(await read({...env, APP_ENV: 'production'}, 1), undefined);
    assert.equal(await read(env, 2), undefined);
    assert.equal(tasks.length, 0);
    assert.equal(await read(env, 1), true);
    assert.equal(tasks.length, 1);
    await Promise.all(tasks);
    assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM market_sources WHERE last_run IS NOT NULL').first('n')), 1);
    assert.equal(ctx.sentMessages.length, 0);
    assert.equal(env.DISCOVERY_DRY_RUN, 'true');
  } finally { await ctx.dispose(); }
});

test('market watch checks before indexing, rejects concurrent runs, hides stale offers, and respects moderation',async()=>{
  const ctx=await setupE2ED1({MARKET_WATCH_ENABLED:'true'});
  const {env}=ctx;
  const now=Date.now();
  let response=200;
  const calls:string[]=[];
  const fetcher=async (url:string,init:RequestInit)=>{
    assert.equal(init.redirect,'manual');
    calls.push(url);
    if(url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /private/');
    return url===marketAd ? new Response(listingHtml,{status:response}):new Response(listingIndex);
  };
  try {
    assert.deepEqual((await marketOverview(env)).sources.filter(x=>x.mode==='pending').map(s=>s.id),['konga','shop_later']);
    assert.equal(await runMarketWatch({...env,DISCOVERY_DRY_RUN:'true'},undefined,fetcher,now),null);
    const attempts=await Promise.allSettled([1,2].map(()=>runMarketWatch(env,'jiji',fetcher,now)));
    assert.equal(attempts.filter(a=>a.status==='fulfilled'&&a.value?.active===1).length,1);
    assert.equal(calls.length,4);
    const first=await marketLinks(env,{query:'ikeja'});
    assert.equal(first.items.length,1);
    assert.equal(first.items[0].price,325000);
    assert.equal(await env.DB.prepare('SELECT count(*) AS n FROM marketplace_items').first('n'),0);
    assert.equal((await worker.fetch!(new Request('http://localhost:8787/api/v1/admin/market-watch'),env,{} as ExecutionContext)).status,401);
    await runMarketWatch(env,'jiji',fetcher,now+hour);
    assert.ok(calls.includes('https://jiji.ng/computers-and-laptops'));
    assert.equal((await marketLinks(env,{})).items.length,1);
    const id=first.items[0].id;
    await moderateMarket(env,ADMIN_ACTOR,{id,action:'hide'});
    assert.equal((await marketLinks(env,{})).items.length,0);
    await moderateMarket(env,ADMIN_ACTOR,{id,action:'restore'});
    assert.equal(await env.DB.prepare("SELECT count(*) AS n FROM audit_log WHERE target_type='market_link'").first('n'),2);
    response=503;
    const failed=await runMarketWatch(env,'jiji',fetcher,now+25*hour);
    assert.match(failed!.note,/503/);
    assert.equal((await marketLinks(env,{})).items.length,1);
    response=404;
    await runMarketWatch(env,'jiji',fetcher,now+27*hour);
    assert.equal((await marketLinks(env,{})).items[0].status,'missing');
    await runMarketWatch(env,'jiji',fetcher,now+34*hour);
    assert.equal((await marketLinks(env,{})).items.length,0);
    assert.equal((await marketLinks(env,{},true)).items[0].status,'ended');
    await moderateMarket(env,ADMIN_ACTOR,{id:'jiji',action:'pause'});
    await assert.rejects(runMarketWatch(env,'jiji',fetcher,now+40*hour));
    await env.DB.prepare('UPDATE discovery_bot_settings SET global_paused=1').run();
    assert.equal(await runMarketWatch(env,undefined,fetcher,now+40*hour),null);
  } finally {await ctx.dispose();}
});

test('market feed advances only on valid snapshots and handles withdrawals, price changes and old data',async()=>{
  const ctx=await setupE2ED1({MARKET_WATCH_ENABLED:'true',MARKET_FEEDS:JSON.stringify({jumia:{url:'https://feed.jumia.com.ng/all',token:'example-fixture'}})});
  const {env}=ctx;
  const now=Date.now();
  const item={id:'p1',title:'Speaker',url:'https://www.jumia.com.ng/speaker.html',category:'Electronics & Appliances',price:18000,currency:'NGN',availability:'in_stock'};
  const second={...item,id:'p2',url:'https://www.jumia.com.ng/music.html'};
  const page=async(data:unknown,at:number,cursor='')=>runMarketWatch(env,'jumia',async(url,init)=>{
    assert.equal(new URL(url).searchParams.get('cursor')||'',cursor);
    assert.equal(new Headers(init.headers).get('authorization'),'Bearer example-fixture');
    return Response.json(data);
  },now+at*hour);
  try {
    assert.equal((await page({items:[item],next:'page2'},0))?.active,1);
    assert.match((await page({items:[{...item,url:'https://wrong.org'}],complete:true},1,'page2'))!.note,/Expected/);
    await page({items:[second],complete:true},3,'page2');
    assert.equal((await marketLinks(env,{})).items.length,2);
    await page({items:[{...item,price:21000}],complete:true},10);
    assert.equal((await marketLinks(env,{})).items.length,2);
    await page({items:[{...item,price:21000}],complete:true},17);
    const live=await marketLinks(env,{});
    assert.equal(live.items.length,1);
    assert.equal(live.items[0].price,21000);
    assert.ok(!JSON.stringify(await marketOverview(env)).includes('example-fixture'));
    await env.DB.prepare('UPDATE market_links SET last_seen=?').bind(now-73*hour).run();
    assert.equal((await marketLinks(env,{})).items.length,0);
    await page({items:[{...item,availability:'sold'}],complete:true},24);
    assert.equal((await marketOverview(env)).sources.find(s=>s.id==='jumia')?.ended,2);
    const repeated=await page({items:[{...item,availability:'sold'}],complete:true},31);
    assert.equal(repeated!.rowsWritten,2,'unchanged withdrawn offers only need the lease and release writes');
    await page({items:[item],complete:true},38);
    assert.equal((await marketLinks(env,{})).items.length,1,'restocked offers become visible again');
  } finally {await ctx.dispose();}
});

test('marketplace preview and grid count only public offers and filter before paging', async () => {
  const ctx = await setupE2ED1({ MARKET_WATCH_ENABLED: 'true' });
  const { env } = ctx;
  const now = Date.now();
  try {
    const insert = env.DB.prepare("INSERT INTO market_links(id,source,url,title,category,area,price,status,hidden,created_at,last_seen,due) " +
      "VALUES(?, 'jiji', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    await env.DB.batch(Array.from({ length: 31 }, (_, i) => insert.bind(
      'link' + i, 'https://jiji.ng/ikeja/mobile-phones/example' + i + '.html',
      i === 25 ? 'Last phone' : 'Offer ' + i, i === 26 ? 'Vehicles' : 'Phones & Tablets',
      i === 25 ? 'Wuse Ii' : i === 26 ? null : 'Ikeja', i === 26 ? null : (i + 1) * 10000,
      i === 28 ? 'ended' : i === 29 ? 'queued' : 'live', Number(i === 27), now, i === 30 ? now - 73 * hour : now - i, now,
    )));
    const preview = await marketLinks(env, { view: 'preview' });
    assert.equal(preview.items.length, 8);
    assert.deepEqual(preview.counts, { 'Phones & Tablets': 26, Vehicles: 1 });
    const grid = { view: 'grid', sort: 'priceDesc' };
    const first = await marketLinks(env, grid);
    assert.deepEqual(first.counts, preview.counts);
    assert.equal(first.items.length, 24);
    assert.equal(first.items[0].price, 260000);
    assert.equal(first.more, true);
    const second = await marketLinks(env, { ...grid, page: 2 });
    assert.equal(second.more, false);
    assert.deepEqual(second.items.map(row => row.price), [20000, 10000, null]);
    assert.equal(new Set([...first.items, ...second.items].map(row => row.id)).size, 27);
    const lagos = await marketLinks(env, { view: 'grid', query: 'Jiji', state: 'Lagos', price: 'under100k', sort: 'priceAsc' });
    assert.deepEqual(lagos.counts, { 'Phones & Tablets': 9 });
    assert.equal(lagos.items[0].price, 10000);
    assert.equal((await marketLinks(env, { view: 'grid', query: 'lagos' })).counts?.['Phones & Tablets'], 25);
    const url = 'http://localhost:8787/api/v1/marketplace/links?view=grid&state=FCT&price=100k-500k&q=Last&category=Phones%20%26%20Tablets';
    const response = await worker.fetch!(new Request(url), env, {} as ExecutionContext);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json() as { data: { items: { id: string }[] } }).data.items.map(r => r.id), ['link25']);
    assert.equal((await marketLinks(env, {})).items.length, 12);
    assert.equal((await marketLinks(env, { view: 'grid' }, true)).items.length, 12);
  } finally { await ctx.dispose(); }
});

test('market catalogues use source-specific product URLs and require matching stock evidence', () => {
  const source = (id:string) => marketSources.find(s=>s.id===id)!;
  const fixtures = [
    ['jumia','/samsung-galaxy-a37-6.7-fhd-8gb-ram256gb-rom-android-16-420374699.html','jumia:420374699','Phones & Tablets'],
    ['payporte','/collections/dresses/products/plaid-midi-dress','payporte:plaid-midi-dress','Fashion & Beauty'],
    ['selloff','/iphone-11-pro-max-8234','selloff:8234','Phones & Tablets'],
    ['kusnap','/products/dell-laptop-16gb/sku241','kusnap:sku241','Electronics & Appliances'],
    ['konga','/product/asus-vivobook-go-laptop-6855237','konga:6855237','Electronics & Appliances'],
  ];
  for (const [id,path,key,category] of fixtures) {
    const src = source(id);
    const page = categoryPage(src,0);
    const html = '<a href="'+path+'?tracking=1">Product</a><a href="'+path+'">Again</a>';
    const rows = discoverLinks(src,html,()=>true,page);
    assert.equal(rows.length,1,id);
    const item=rows[0];
    assert.equal(item.id,key);
    assert.equal(item.category,category);
    assert.equal(item.url,page.origin+path.replace('/collections/dresses',''));
    assert.equal(discoverLinks(src,html,()=>false,page).length,0);
    const canonical='<link rel="canonical" href="'+item.url+'">';
    const ld=(offers:unknown)=>canonical+'<script type="application/ld+json">'+JSON.stringify({
      '@type':'Product',url:item.url,offers,
    })+'</script>';
    const live={url:item.url+'?variant=1',priceCurrency:'NGN',price:'35,000.00',availability:'https://schema.org/InStock'};
    const sold={...live,availability:'https://schema.org/OutOfStock'};
    assert.deepEqual(pageStatus(src,item.url,200,ld([sold,live])),{state:'live',price:35000});
    assert.equal(pageStatus(src,item.url,200,ld([sold,sold]))?.state,'ended');
    assert.equal(pageStatus(src,item.url,200,ld({...live,url:page.origin+'/other'})),null);
    assert.equal(pageStatus(src,item.url,200,ld({...live,priceCurrency:'USD'})),null);
    assert.equal(pageStatus(src,item.url,200,canonical+'<h1>Product</h1><h2>Related products</h2>₦4,000 In stock Add to cart'),null);
  }
  const jumia=source('jumia');
  const url='https://www.jumia.com.ng/samsung-galaxy-420374699.html';
  const html='<link rel="canonical" href="'+url+'"><h1>Samsung Galaxy</h1><span>₦ 549,015</span><s>₦600,000</s>Few units left<button>Add to cart</button>';
  assert.deepEqual(pageStatus(jumia,url,200,html),{state:'live',price:549015});
  assert.equal(pageStatus(jumia,url,200,html.replace('Few units left','Out of stock')),null);
  assert.equal(discoverLinks(jumia,'<a href="/rifle-420374699.html">No</a><a href="https://evil.com/laptop-1234567.html">No</a>',()=>true,categoryPage(jumia,1)).length,0);
  assert.equal(categoryPage(jumia,4).href,'https://www.jumia.com.ng/smartphones/?page=2');
  assert.equal(categoryPage(jumia,24).href,categoryPage(jumia,0).href);
  const payporte='https://payporte.com/products/plaid-midi-dress';
  const meta='<meta property="og:url" content="'+payporte+'"><meta property="og:price:amount" content="11000"><meta property="og:price:currency" content="NGN"><meta property="og:availability" content="in stock">';
  assert.deepEqual(pageStatus(source('payporte'),payporte,200,meta),{state:'live',price:11000});
  const schema='<script type="application/ld+json">'+JSON.stringify({'@type':'ItemList',itemListElement:[{item:{url:payporte}}]})+'</script>';
  assert.equal(discoverLinks(source('payporte'),schema,()=>true)[0].url,payporte);
  assert.equal(connection(source('konga'),{} as Bindings).mode,'pending');
  assert.equal(connection(source('konga'),{MARKET_FEEDS:'{"konga":{"publicIndex":true}}'} as Bindings).mode,'index');
  assert.equal(connection(source('jumia'),{MARKET_FEEDS:'{"jumia":{"url":"https://wrong.example/"}}'} as Bindings).mode,'invalid');
});

test('market watch checks 20 of 60 new links, drains saved links and reserves capacity for rechecks',async()=>{
  const ctx=await setupE2ED1({MARKET_WATCH_ENABLED:'true'});
  const {env}=ctx;
  const now=Date.now();
  const seen:string[]=[];
  const pages:string[]=[];
  const fake=async (url:string)=>{
    if(url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /private');
    if(!url.endsWith('.html')) {
      pages.push(url);
      const links = Array.from({length:36},(_,i)=>'<a href="/ikeja/mobile-phones/apple-iphone-15-128-gb-black-jijiTestAbc'+
        String.fromCharCode(64+pages.length)+String(i).padStart(3,'0')+'.html">Phone</a>');
      return new Response(links.join(''));
    }
    seen.push(url);
    return new Response(listingHtml.replace(marketAd,url));
  };
  try {
    const first = await runMarketWatch(env,'jiji',fake,now);
    assert.equal(first!.found,60);
    assert.equal(first!.checked,20);
    assert.equal(first!.active,20);
    assert.ok(first!.rowsWritten <= 122, 'only 20 checked offers plus the two source writes');
    const stats = (await marketOverview(env)).sources.find(s=>s.id==='jiji')!;
    assert.equal(stats.queued,40);
    assert.equal(stats.active,20);
    assert.equal((await marketLinks(env,{view:'grid'})).items.length,20);
    assert.deepEqual(pages,['https://jiji.ng/mobile-phones','https://jiji.ng/cars']);
    const second = await runMarketWatch(env,'jiji',fake,now+hour);
    assert.equal(second!.found,40);
    assert.equal(second!.active,20);
    assert.equal(new Set(seen).size,40);
    assert.ok(pages.includes('https://jiji.ng/furniture'));
    const third = await runMarketWatch(env,'jiji',fake,now+26*hour);
    assert.equal(third!.checked,20);
    assert.equal(new Set(seen).size,48);
    assert.equal((await marketOverview(env)).sources.find(s=>s.id==='jiji')!.active,48);
    assert.equal(await env.DB.prepare("SELECT count(*) AS n FROM market_links WHERE misses>0").first('n'),0);
  } finally {await ctx.dispose();}
});

test('scheduled Preview verifies 60 distinct offers in two batches without indexed staging writes', async () => {
  const ctx = await setupE2ED1({
    APP_ENV:'preview', MARKET_WATCH_ENABLED:'true', MARKET_WATCH_DRY_RUN:'false', DISCOVERY_DRY_RUN:'true',
  });
  const {env} = ctx;
  const now = Date.now();
  const ads = Array.from({length:60}, (_,i) => marketAd.replace('cc99','cc'+String(i).padStart(2,'0')));
  const index = ads.map(ad => '<a href="'+ad+'">Phone</a>').join('');
  const visits: string[] = [];
  const fake = async (url:string) => {
    if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    if (!url.endsWith('.html')) return new Response(index);
    visits.push(url);
    return new Response(listingHtml.replace(marketAd,url));
  };
  const run = (hourOffset:number) => runMarketWatch(env,'jiji',fake,now+hourOffset*hour,true);
  try {
    const first = await run(0);
    assert.equal(first?.checked,30);
    assert.equal(first?.active,30);
    assert.equal(first?.found,60);
    assert.equal(await env.DB.prepare('SELECT COUNT(*) AS n FROM market_links').first('n'),30);
    const report = (await marketOverview(env)).sources.find(s=>s.id==='jiji')!;
    assert.deepEqual([report.active,report.queued,report.total],[30,30,60]);
    assert.equal(report.result.estimatedWrites,first?.rowsWritten);
    assert.equal((await marketLinks(env,{source:'jiji',view:'grid'})).counts?.['Phones & Tablets'],30);
    const second = await run(1);
    assert.equal(second?.found,0);
    assert.equal(second?.active,30);
    assert.equal(new Set(visits).size,60);
    assert.equal(visits.length,60);
    assert.ok(first!.rowsWritten + second!.rowsWritten <= 364);
    const empty = await run(2);
    assert.equal(empty?.rowsWritten,2);
    assert.equal(empty?.checked,0);
    assert.equal((await run(26))?.checked,20,'extra slots only apply to new offers');
  } finally { await ctx.dispose(); }
});

test('Preview marketplace reserves writes across sources and resumes at midnight UTC', async () => {
  const ctx = await setupE2ED1({
    APP_ENV:'preview', MARKET_WATCH_ENABLED:'true', MARKET_WATCH_DRY_RUN:'false', DISCOVERY_DRY_RUN:'true',
  });
  const {env} = ctx;
  const day = 24*hour;
  const writeDay = Math.floor(Date.now()/day);
  const now = writeDay*day + hour;
  const reset = (writeDay+1)*day;
  let requests = 0;
  const fake = async () => {
    requests++;
    return new Response('User-agent: *\nAllow: /');
  };
  const run = (id:string,time:number,scheduled=true) => runMarketWatch(env,id,fake,time,scheduled);
  try {
    await env.DB.prepare("UPDATE market_sources SET last_result=? WHERE id='jumia'")
      .bind(JSON.stringify({writeDay,estimatedWrites:PREVIEW_PUBLIC_WRITE_BUDGET-182})).run();
    await env.DB.prepare("UPDATE market_sources SET lease_until=? WHERE id='kusnap'").bind(now+1000).run();
    assert.equal(await run('jiji',now),null,'an in-flight batch reserves its worst-case cost');
    assert.equal(requests,0);
    const first = await run('jiji',now+1001);
    assert.equal(first?.rowsWritten,2);
    const before = requests;
    assert.ok(before > 0);
    await assert.rejects(run('payporte',now+1002),/write budget/);
    assert.equal(await deferOnQuota(env.RATE_LIMIT_KV,run('payporte',now+1003)),null);
    assert.equal(requests,before,'no provider requests when a full batch cannot fit');
    assert.equal(await env.DB.prepare("SELECT lease FROM market_sources WHERE id='payporte'").first('lease'),null);
    assert.equal(await previewRetryAt(env.RATE_LIMIT_KV,now),reset);
    assert.equal(await previewRetryAt(env.RATE_LIMIT_KV,reset),undefined);
    assert.equal((await run('payporte',reset))?.rowsWritten,2);
  } finally { await ctx.dispose(); }
});

test('pending marketplace links remain private, searchable by admins and safe to hide during a check', async () => {
  const ctx = await setupE2ED1({MARKET_WATCH_ENABLED:'true'});
  const {env} = ctx;
  const now = Date.now();
  const ads = Array.from({length:21},(_,i) => marketAd.replace('cc99','cc'+String(i).padStart(2,'0')));
  const index = ads.map(ad => '<a href="'+ad+'">Phone</a>').join('');
  const id = 'jiji:aa1234bb5678cc20';
  let hide = false;
  const fake = async (url:string) => {
    if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    if (!url.endsWith('.html')) return new Response(index);
    if (hide && url===ads[20]) await moderateMarket(env,ADMIN_ACTOR,{id,action:'hide'});
    return new Response(listingHtml.replace(marketAd,url));
  };
  try {
    await runMarketWatch(env,'jiji',fake,now);
    const adminPage = await marketLinks(env,{source:'jiji',query:'Ikeja',page:2},true);
    assert.equal(adminPage.items.find(item=>item.id===id)?.status,'queued');
    assert.ok(!(await marketLinks(env,{view:'grid'})).items.some(item=>item.id===id));
    hide = true;
    await runMarketWatch(env,'jiji',fake,now+hour);
    assert.equal(await env.DB.prepare('SELECT hidden FROM market_links WHERE id=?').bind(id).first('hidden'),1);
    assert.ok(!(await marketLinks(env,{view:'grid'})).items.some(item=>item.id===id));
    const report = (await marketOverview(env)).sources.find(s=>s.id==='jiji')!;
    assert.deepEqual([report.active,report.queued,report.total],[20,0,21]);
    hide = false;
    await moderateMarket(env,ADMIN_ACTOR,{id,action:'restore'});
    assert.equal((await runMarketWatch(env,'jiji',fake,now+2*hour))?.active,1);
    assert.equal((await marketLinks(env,{view:'grid'})).items.length,21);
  } finally { await ctx.dispose(); }
});

test('market watch isolates a redirect, stops on rate limiting and resumes its saved queue',async()=>{
  const ctx=await setupE2ED1({MARKET_WATCH_ENABLED:'true'});
  const {env}=ctx;
  const now=Date.now();
  const calls:string[]=[];
  const fetcher=async (url:string)=>{
    if(url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    if(!url.endsWith('.html')) return new Response([1,2,3,4].map(i=>'<a href="/samsung-galaxy-42037469'+i+'.html">Phone</a>').join(''));
    calls.push(url);
    if(calls.length===1) return new Response('',{status:302,headers:{location:'https://example.invalid/other'}});
    if(calls.length===3) return new Response('',{status:429,headers:{'retry-after':'25200'}});
    return new Response('<link rel="canonical" href="'+url+'"><h1>Galaxy</h1>₦ 20,000 In stock Add to cart');
  };
  try {
    const first=await runMarketWatch(env,'jumia',fetcher,now);
    assert.equal(first!.found,4);
    assert.equal(first!.active,1);
    assert.match(first!.note,/Product verification.*429/);
    assert.equal(calls.length,3);
    assert.equal((await marketOverview(env)).sources.find(s=>s.id==='jumia')!.next,now+7*hour);
    await assert.rejects(runMarketWatch(env,'jumia',fetcher,now+hour));
    const next=await runMarketWatch(env,'jumia',fetcher,now+8*hour);
    assert.equal(next!.found,0);
    assert.equal(next!.active,3);
    assert.equal((await marketLinks(env,{})).items.length,4);
    assert.ok(calls.every(url=>url.startsWith('https://www.jumia.com.ng/')));
  } finally {await ctx.dispose();}
});

test('market watch honours a denied rules request, then checks saved offers before the catalogue',async()=>{
  const ctx=await setupE2ED1({MARKET_WATCH_ENABLED:'true'});
  const {env}=ctx;
  const now=Date.now();
  const urls:string[]=[];
  try {
    await env.DB.prepare("INSERT INTO market_links(id,source,url,title,category,status,created_at,due) VALUES(?, 'jiji', ?, 'Phone','Phones & Tablets','queued',?,?)")
      .bind('jiji:aa1234bb5678cc99',marketAd,now,now).run();
    const run=async (url:string)=>{
      urls.push(url);
      if(urls.length===1) return new Response('Denied',{status:403});
      if(url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
      if(url===marketAd) return new Response(listingHtml);
      return new Response('Slow down',{status:429});
    };
    const blocked=await runMarketWatch(env,'jiji',run,now);
    assert.match(blocked!.note,/Site rules.*403/);
    assert.equal(blocked!.checked,0);
    await assert.rejects(runMarketWatch(env,'jiji',run,now+5*hour));
    assert.equal(urls.length,1);
    const resumed=await runMarketWatch(env,'jiji',run,now+6*hour);
    assert.equal(urls[2],marketAd);
    assert.match(resumed!.note,/Catalogue.*429/);
    assert.equal(resumed!.active,1);
    assert.equal((await marketLinks(env,{})).items.length,1);
    assert.equal(await env.DB.prepare("SELECT cursor FROM market_sources WHERE id='jiji'").first('cursor'),'');
  } finally { await ctx.dispose(); }
});

test('Jiji reuses only explicitly fresh rules and never falls back to expired permissions',async()=>{
  const jiji=marketSources.find(s=>s.id==='jiji')!;
  const now=Date.now();
  let hits=0;
  const allowed=async(url:string,init:RequestInit)=>{
    hits++;
    assert.equal(url,'https://jiji.ng/robots.txt');
    const headers=new Headers(init.headers);
    assert.match(headers.get('user-agent')!,/^NaijaPagesBot/);
    assert.match(headers.get('accept')!,/^text\/plain/);
    return new Response('User-agent: *\nDisallow: /cars',{headers:{'Cache-Control':'public, max-age=3600',Age:'30'}});
  };
  const first=await readSiteRules(jiji,allowed,now);
  assert.equal(first.cached?.expires,now+3570000);
  const cached=await readSiteRules(jiji,allowed,now+1000,first.cached);
  assert.equal(hits,1);
  assert.equal(cached.allowed(new URL('https://jiji.ng/cars')),false);
  await assert.rejects(readSiteRules(jiji,async()=>new Response('',{status:403}),now+3570000,first.cached),/403/);
  for(const policy of ['no-store, max-age=60','private, max-age=60','no-cache','max-age=0','']) {
    const rules=await readSiteRules(jiji,async()=>new Response('User-agent: *\nAllow: /',{headers:{'Cache-Control':policy}}),now);
    assert.equal(rules.cached,undefined);
  }
});

test('Jiji resumes gradually after a 403 without publishing unchecked offers or losing queued work',async()=>{
  const ctx=await setupE2ED1({APP_ENV:'preview',MARKET_WATCH_ENABLED:'true',MARKET_WATCH_DRY_RUN:'false'});
  const {env}=ctx;
  const now=Date.now();
  const ads=Array.from({length:30},(_,i)=>marketAd.replace('cc99','cc'+String(i).padStart(2,'0')));
  let rules=0,products=0,scans=0;
  const fake=async(url:string)=>{
    if(url.endsWith('/robots.txt')) {
      rules++;
      return new Response('User-agent: *\nAllow: /',{headers:{'Cache-Control':'max-age=7200'}});
    }
    if (!url.endsWith('.html')) {
      scans++;
      return new Response(ads.map(ad=>'<a href="'+ad+'">ad</a>').join(''));
    }
    if (++products===1) return new Response('Access denied',{status:403,headers:{'Retry-After':'25200'}});
    return new Response(listingHtml.replace(marketAd,url));
  };
  const run=(hours:number)=>runMarketWatch(env,'jiji',fake,now+hours*hour,true);
  try {
    const denied=await run(0);
    assert.match(denied!.note,/403/);
    assert.equal(denied?.rowsWritten,2);
    assert.equal(products,1);
    assert.equal((await marketOverview(env)).sources.find(s=>s.id==='jiji')!.queued,30);
    assert.equal((await marketLinks(env,{})).items.length,0);
    await assert.rejects(run(6),/cooling down/);
    const before=scans;
    assert.equal((await run(7))?.active,4);
    assert.equal(rules,2,'denial invalidates even successful cached rules');
    assert.equal((await run(7.5))?.active,8);
    assert.equal((await run(8))?.active,16);
    assert.equal(scans,before,'no more catalogue requests while the backlog fills recovery batches');
    assert.equal(rules,2);
    assert.equal((await run(8.5))?.active,2);
    assert.equal((await marketOverview(env)).sources.find(s=>s.id==='jiji')!.active,30);
  } finally {await ctx.dispose();}
});

test('Selloff recognises current card URLs, primary price and enabled seller actions',()=>{
  const source=marketSources.find(s=>s.id==='selloff')!;
  const url='https://selloff.ng/iphone-12-pro-max-13024';
  const cards=['iphone-12-pro-max-13024','iphone-12-pro-max-13024','infinix-smart-20','iphone-20','dell-latitude-3190-2in1'];
  const page=categoryPage(source,0);
  assert.equal(page.href,'https://selloff.ng/products');
  const found=discoverLinks(source,cards.map(s=>'<a class="product-card-stretched-link" href="/'+s+'"> Item </a>').join('')+
    '<a href="/iphone-17">Unrelated navigation</a>',()=>true,page);
  assert.deepEqual(found.map(r=>r.id),['selloff:13024','selloff:infinix-smart-20','selloff:iphone-20','selloff:dell-latitude-3190-2in1']);
  const html='<title>iPhone 12 Pro max | Selloff.ng</title><h1 class="product-title">iPhone 12 Pro max</h1>'+
    '<span class="final-price">₦380,000.00</span><span class="original-price">₦450,000.00</span>'+
    '<button>Send Message to Seller</button><button>Report as Unavailable</button>';
  assert.deepEqual(pageStatus(source,url,200,html),{state:'live',price:380000});
  assert.equal(pageStatus(source,url,200,html.replace('<button>','<button disabled>')),null);
  assert.equal(pageStatus(source,url,200,html.replace('final-price','old-price')),null);
  assert.equal(pageStatus(source,url,200,html.replace('<button>','<h2>Related products</h2><button>')),null);
  assert.equal(pageStatus(source,url,200,'<link rel="canonical" href="https://selloff.ng/other">'+html),null);
  assert.equal(pageStatus(source,'https://selloff.ng/iphone-14',200,html),null);
  assert.equal(pageStatus(source,url,200,'<div id="root"></div>'),null);
});

test('Konga requires an explicit connection and imports an approved feed without scraping',async()=>{
  const ctx=await setupE2ED1({MARKET_WATCH_ENABLED:'true'});
  const {env}=ctx;
  const now=Date.now();
  const product='https://www.konga.com/product/vivobook-laptop-6855237';
  let calls=0;
  const fake=async(url:string,init:RequestInit)=>{
    calls++;
    assert.equal(url,'https://affiliate.konga.com/test-catalogue');
    assert.equal(new Headers(init.headers).get('accept'),'application/json');
    return Response.json({complete:true,items:[{id:'6855237',title:'Vivobook Laptop',category:'Electronics & Appliances',
      price:500000,currency:'NGN',availability:'in_stock',url:product}]});
  };
  try {
    await assert.rejects(runMarketWatch(env,'konga',fake,now),/awaiting a feed/);
    assert.equal(calls,0);
    const configured={...env,MARKET_FEEDS:JSON.stringify({konga:{url:'https://affiliate.konga.com/test-catalogue'}})};
    assert.equal((await runMarketWatch(configured,'konga',fake,now))?.active,1);
    assert.equal(calls,1);
    assert.equal((await marketLinks(configured,{source:'konga'})).items[0].url,product);
    assert.equal((await marketLinks(env,{source:'konga'})).items.length,0);
  } finally {await ctx.dispose();}
});
