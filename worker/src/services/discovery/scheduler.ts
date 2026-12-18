import type { Bindings, DiscoveryScheduledController } from '../../types';
import { getDiscoveryBotSettings, isSourceCircuitOpen } from './botSettingsService';
import { parseDiscoveryConfig } from './config';
import {
  DISCOVERY_CATEGORIES,
  NIGERIA_GEOGRAPHY,
  selectNextUnderservedCells,
} from './coverageEngine';
import { sanitizeDiscoveryErrorMessage } from './errors';
import {
  countActiveQueuedBacklog,
  countJobsCreatedToday,
  createDiscoveryJob,
  enqueueDiscoveryJob,
  recoverStaleRunningJobs,
  recoverUndispatchedJobs,
} from './jobService';
import { enrollPublicListings, selectDueMonitoringRecords } from './monitoring';
import { readNationalScan, SCAN_PREFIX } from './nationalScan';
import { OSM_SOURCE_ID, resolveOsmEndpoint } from './sources/osmSource';
import { WEBSITE_SOURCE_ID } from './sources/websiteSource';
import { getSourceRateLimitSnapshots } from './rateLimiter';
import { ensureDefaultDiscoverySources, getDiscoverySourceAdapter } from './sources/registry';

export const DISCOVERY_CRON = '0 * * * *';
export const MONITORING_CRON = '5,15,25,35,45,55 * * * *';

// One national page runs in a single queue invocation, including duplicate
// checks, evidence, publication and monitoring. Allow smaller operator limits.
const NATIONAL_PAGE_LIMIT = 50;

export interface SchedulerRunSummary {
  executed: boolean;
  reason:
    | 'scheduled'
    | 'discovery_disabled'
    | 'scheduler_disabled'
    | 'queue_unbound'
    | 'backlog_limit_reached'
    | 'daily_budget_exhausted'
    | 'no_approved_sources';
  cron: string;
  scheduledTime: number;
  utcDateKey: string;
  dryRun: boolean;
  activeBacklogBefore: number;
  jobsCreatedTodayBefore: number;
  recoveredStaleJobIds: string[];
  failedStaleJobIds: string[];
  recoveredOutboxJobIds: string[];
  createdJobIds: string[];
  enqueuedJobIds: string[];
  monitoringJobIds: string[];
  skippedExistingJobIds: string[];
  errors: string[];
}

function toUtcDateKey(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10);
}

function slugPart(value: string | null | undefined, fallback: string): string {
  const cleaned = (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

function logScheduler(event: string, payload: Record<string, unknown>) {
  console.log(
    JSON.stringify({
      scope: 'discovery.scheduler',
      event,
      timestamp: new Date().toISOString(),
      ...payload,
    }),
  );
}

/**
 * Lightweight Cloudflare Cron Trigger handler.
 *
 * Guarantees:
 * - Disabled by default until BOTH `DISCOVERY_ENABLED="true"` and `DISCOVERY_SCHEDULER_ENABLED="true"`.
 * - Performs ZERO external source HTTP requests directly; only recovers stuck/undispatched D1 jobs,
 *   creates idempotent D1 discovery & monitoring jobs, and enqueues compact pointer messages to `DISCOVERY_QUEUE`.
 * - Enforces TRUE daily budgets (`dailyJobLimit`, `dailyMonitoringLimit`), per-run caps (`maxJobsPerRun`),
 *   backlog ceilings (`maxQueuedBacklog`), source circuit breakers, and distributed per-source rate limits.
 * - Validates every source query against its registered adapter before persisting so doomed jobs are never created.
 */
export async function handleDiscoveryScheduled(
  controller: Pick<DiscoveryScheduledController, 'cron' | 'scheduledTime'>,
  env: Bindings,
  _ctx?: ExecutionContext,
  options: { now?: number; rotateCategories?: boolean } = {},
): Promise<SchedulerRunSummary> {
  const now = options.now ?? controller.scheduledTime ?? Date.now();
  const utcDateKey = toUtcDateKey(now);
  const config = parseDiscoveryConfig(env);

  const baseSummary: SchedulerRunSummary = {
    executed: false,
    reason: 'discovery_disabled',
    cron: controller.cron,
    scheduledTime: controller.scheduledTime,
    utcDateKey,
    dryRun: config.dryRun,
    activeBacklogBefore: 0,
    jobsCreatedTodayBefore: 0,
    recoveredStaleJobIds: [],
    failedStaleJobIds: [],
    recoveredOutboxJobIds: [],
    createdJobIds: [],
    enqueuedJobIds: [],
    monitoringJobIds: [],
    skippedExistingJobIds: [],
    errors: [],
  };

  const botSettings = await getDiscoveryBotSettings(env.DB);
  const national = controller.cron === DISCOVERY_CRON;
  const verification = controller.cron === MONITORING_CRON;
  // Preserve the legacy combined, bounded pilot trigger in development.
  const discover = !verification && !botSettings.discoveryPaused;
  const monitor = !national && !botSettings.monitoringPaused;

  // Global kill-switch or both pipelines paused -> skip cleanly
  if (
    !config.enabled ||
    botSettings.globalPaused ||
    (!discover && !monitor)
  ) {
    logScheduler('run.skipped', { reason: 'discovery_disabled', cron: controller.cron, utcDateKey });
    return { ...baseSummary, reason: 'discovery_disabled' };
  }

  if (!config.schedulerEnabled) {
    logScheduler('run.skipped', { reason: 'scheduler_disabled', cron: controller.cron, utcDateKey });
    return { ...baseSummary, reason: 'scheduler_disabled' };
  }

  if (!env.DISCOVERY_QUEUE) {
    logScheduler('run.skipped', { reason: 'queue_unbound', cron: controller.cron, utcDateKey });
    return { ...baseSummary, reason: 'queue_unbound' };
  }

  const enqueuedJobIds: string[] = [];
  const createdJobIds: string[] = [];
  const monitoringJobIds: string[] = [];
  const skippedExistingJobIds: string[] = [];
  const errors: string[] = [];

  // 1. Recover any stale interrupted `running` jobs so crashed workers never freeze the pipeline.
  const staleRecovery = await recoverStaleRunningJobs(env.DB, {
    staleTimeoutMs: config.staleJobTimeoutMs,
    maxAttempts: config.maxAttempts,
    limit: config.maxJobsPerRun,
    now,
  });

  for (const jobId of staleRecovery.requeuedIds) {
    try {
      await enqueueDiscoveryJob(env.DB, env.DISCOVERY_QUEUE, jobId, {
        correlationId: `recover:${utcDateKey}:${jobId}`,
        now,
      });
      enqueuedJobIds.push(jobId);
    } catch (err) {
      errors.push(`recover(${jobId}): ${sanitizeDiscoveryErrorMessage(err, 200)}`);
    }
  }

  // 2. Durable outbox recovery: re-enqueue jobs whose prior queue.send failed OR were paused_deferred.
  const outboxRecovery = await recoverUndispatchedJobs(env.DB, env.DISCOVERY_QUEUE, {
    limit: Math.max(1, config.maxJobsPerRun),
    includePausedDeferred: true,
    recoverLostScheduled: national || verification,
    skipDiscovery: !discover,
    skipMonitoring: !monitor,
    correlationPrefix: `outbox:${utcDateKey}`,
    now,
  });
  enqueuedJobIds.push(...outboxRecovery.recoveredJobIds);
  errors.push(...outboxRecovery.errors);

  // 3. Enforce backlog ceiling so an unhealthy queue never accumulates an invisible backlog.
  const activeBacklogBefore = await countActiveQueuedBacklog(env.DB);
  const remainingBacklogCapacity = Math.max(0, config.maxQueuedBacklog - activeBacklogBefore);

  // 4. Enforce TRUE daily job budget across all runs on this UTC day.
  const discoveryCreatedToday = await countJobsCreatedToday(env.DB, utcDateKey, {
    discoveryOnly: true,
  });
  const remainingDailyDiscoveryBudget = Math.max(
    0,
    botSettings.dailyJobLimit - discoveryCreatedToday,
  );
  const effectiveMaxDiscoveryThisRun = Math.max(
    0,
    Math.min(
      config.maxJobsPerRun - enqueuedJobIds.length,
      remainingDailyDiscoveryBudget,
      remainingBacklogCapacity,
    ),
  );

  if (remainingBacklogCapacity === 0) {
    logScheduler('run.backlog_capped', {
      cron: controller.cron,
      utcDateKey,
      activeBacklogBefore,
      maxQueuedBacklog: config.maxQueuedBacklog,
    });
    return {
      ...baseSummary,
      executed: true,
      reason: 'backlog_limit_reached',
      activeBacklogBefore,
      jobsCreatedTodayBefore: discoveryCreatedToday,
      recoveredStaleJobIds: staleRecovery.requeuedIds,
      failedStaleJobIds: staleRecovery.failedIds,
      recoveredOutboxJobIds: outboxRecovery.recoveredJobIds,
      enqueuedJobIds,
      errors,
    };
  }

  // 5. Scheduled Discovery Sweep Generation (when discovery pipeline is active)
  let approvedSourcesCount = 0;
  if (discover && effectiveMaxDiscoveryThisRun > 0) {
    const sourcesRes = await env.DB.prepare(
      `SELECT id, name, rate_limit_per_minute
       FROM discovery_sources
       WHERE permission_status = 'approved' AND enabled = 1
         AND (? = 0 OR id = ?)
       ORDER BY COALESCE(last_successful_sync, 0) ASC, created_at ASC
       LIMIT ?`,
    )
      .bind(national ? 1 : 0, OSM_SOURCE_ID, Math.max(1, effectiveMaxDiscoveryThisRun))
      .all<{ id: string; name: string; rate_limit_per_minute: number }>();

    const sources = sourcesRes.results ?? [];
    approvedSourcesCount = sources.length;

    const rateSnapshots = await getSourceRateLimitSnapshots(
      env.DB,
      sources.map((s) => ({
        id: s.id,
        rateLimitPerMinute: Number(s.rate_limit_per_minute) || 30,
      })),
      now,
    );

    const categoryPalette = options.rotateCategories
      ? DISCOVERY_CATEGORIES.slice(0, 6)
      : (['All'] as const);

    for (const source of sources) {
      if (createdJobIds.length >= effectiveMaxDiscoveryThisRun) break;

      const circuit = await isSourceCircuitOpen(env.DB, source.id, now);
      if (circuit.open) {
        logScheduler('source.circuit_open', {
          sourceId: source.id,
          openUntil: circuit.openUntil,
        });
        continue;
      }

      const rateSnap = rateSnapshots.get(source.id);
      if (rateSnap && rateSnap.remainingInWindow <= 0) {
        logScheduler('source.rate_limited_skip', {
          sourceId: source.id,
          requestsInWindow: rateSnap.requestsInWindow,
          limitPerMinute: rateSnap.limitPerMinute,
        });
        continue;
      }

      const adapter = getDiscoverySourceAdapter(source.id);

      try {
        if (national) {
          if (!config.dryRun) resolveOsmEndpoint(env);
          const position = await readNationalScan(env.DB);
          const hour = Math.floor(now / 3_600_000);
          if (position.pending || (position.lastRun !== null && position.lastRun >= hour * 3_600_000)) continue;
          if (!adapter) throw new Error('Missing Overpass connector.');
          const query = adapter.validateQuery({
            country: 'Nigeria', bbox: position.bbox, maxResults: Math.min(NATIONAL_PAGE_LIMIT, botSettings.maxBatchSize),
          });
          const { job, created } = await createDiscoveryJob(env.DB, {
            sourceId: source.id,
            jobType: 'state_sweep',
            country: 'Nigeria',
            geographicFilter: { bbox: query.bbox },
            idempotencyKey: `${config.dryRun ? 'preview:' : ''}${SCAN_PREFIX}${hour}`,
            searchParameters: {
              scheduledBy: 'cron', cron: controller.cron, utcDateKey,
              dryRun: config.dryRun, maxResults: query.maxResults, scan: position.cursor,
            },
            requireApprovedSource: true,
            now,
          });
          if (created) {
            createdJobIds.push(job.id);
            await enqueueDiscoveryJob(env.DB, env.DISCOVERY_QUEUE, job.id, { now });
            enqueuedJobIds.push(job.id);
          } else {
            skippedExistingJobIds.push(job.id);
          }
          continue;
        }
        const cells = await selectNextUnderservedCells(env.DB, source.id, {
          limit: 3,
          categories: categoryPalette,
          now,
        }).catch(() => []);

        const fallbackRef = NIGERIA_GEOGRAPHY[0];
        const targetCell = cells[0];
        const targetState = targetCell?.state ?? fallbackRef?.name ?? 'Lagos';
        const targetLga =
          targetCell?.lga ?? fallbackRef?.pilotLga ?? fallbackRef?.lgas[0] ?? fallbackRef?.capital ?? 'Ikeja';
        const targetCategory =
          targetCell?.category && targetCell.category !== 'All' ? targetCell.category : null;
        const targetBbox = targetCell?.pilotBbox ?? fallbackRef?.pilotBbox;

        // Validate generated query against adapter BEFORE persisting so misconfigured sources
        // (e.g. registry_feed with no feed URL) don't create doomed queue jobs.
        if (adapter) {
          try {
            adapter.validateQuery({
              country: 'Nigeria',
              state: targetState,
              lga: targetLga,
              category: targetCategory,
              bbox: targetBbox,
              maxResults: botSettings.maxBatchSize,
            });
          } catch (valErr) {
            logScheduler('source.query_not_schedulable', {
              sourceId: source.id,
              reason: sanitizeDiscoveryErrorMessage(valErr, 180),
            });
            continue;
          }
        }

        const idempotencyKey = `scheduled:${source.id}:${slugPart(targetState, 'ng')}:${slugPart(targetLga, 'all')}:${slugPart(targetCategory, 'all')}:${utcDateKey}`;

        const { job, created } = await createDiscoveryJob(env.DB, {
          sourceId: source.id,
          jobType: targetCategory ? 'category_sweep' : targetLga ? 'lga_sweep' : 'state_sweep',
          country: 'Nigeria',
          state: targetState,
          lga: targetLga,
          category: targetCategory,
          geographicFilter: targetBbox ? { bbox: targetBbox } : undefined,
          priority: 100,
          idempotencyKey,
          searchParameters: {
            scheduledBy: 'cron',
            cron: controller.cron,
            utcDateKey,
            dryRun: config.dryRun,
            maxResults: botSettings.maxBatchSize,
            coveragePriorityScore: targetCell?.priorityScore ?? null,
          },
          requireApprovedSource: true,
          now,
        });

        if (!created) {
          skippedExistingJobIds.push(job.id);
          continue;
        }

        createdJobIds.push(job.id);
        await enqueueDiscoveryJob(env.DB, env.DISCOVERY_QUEUE, job.id, {
          correlationId: `cron:${utcDateKey}:${job.id}`,
          now,
        });
        enqueuedJobIds.push(job.id);
      } catch (err) {
        errors.push(`source(${source.id}): ${sanitizeDiscoveryErrorMessage(err, 200)}`);
      }
    }
  }

  // 6. Scheduled Continuous Monitoring Pass (when monitoring pipeline is active)
  const backlogLeftForMonitoring = Math.max(
    0,
    remainingBacklogCapacity - createdJobIds.length,
  );
  if (monitor && backlogLeftForMonitoring > 0) {
    const monitoringCreatedToday = await countJobsCreatedToday(env.DB, utcDateKey, {
      monitoringOnly: true,
    });
    const remainingDailyMonBudget = Math.max(
      0,
      botSettings.dailyMonitoringLimit - monitoringCreatedToday,
    );
    const monBatchLimit = Math.min(
      config.maxJobsPerRun - enqueuedJobIds.length,
      remainingDailyMonBudget,
      backlogLeftForMonitoring,
    );

    if (monBatchLimit > 0) {
      if (verification && !config.dryRun) {
        await enrollPublicListings(env.DB, monBatchLimit, botSettings.monitoringDefaultDays, now);
      }
      const dueRecords = await selectDueMonitoringRecords(env.DB, {
        limit: monBatchLimit,
        now,
      });

      // Member and seed checks use the public website connector for provenance.
      if (dueRecords.some(r => !r.sourceId)) await ensureDefaultDiscoverySources(env.DB, now);

      for (const mon of dueRecords) {
        const effectiveSourceId = mon.sourceId ?? WEBSITE_SOURCE_ID;
        const idempotencyKey = `${config.dryRun ? 'preview:' : ''}monitor:${mon.id}:${utcDateKey}`;
        try {
          const { job, created } = await createDiscoveryJob(env.DB, {
            sourceId: effectiveSourceId,
            jobType: 'reverification',
            country: 'Nigeria',
            monitoringRecordId: mon.id,
            priority: 60,
            idempotencyKey,
            searchParameters: {
              scheduledBy: 'cron_monitoring',
              monitoringRecordId: mon.id,
              utcDateKey,
              dryRun: config.dryRun,
            },
            requireApprovedSource: false,
            now,
          });

          if (!created) {
            skippedExistingJobIds.push(job.id);
            continue;
          }

          await env.DB.prepare(
            `UPDATE business_monitoring SET last_dispatch_job_id = ?, updated_at = ? WHERE id = ?`,
          )
            .bind(job.id, now, mon.id)
            .run()
            .catch(() => {});

          createdJobIds.push(job.id);
          monitoringJobIds.push(job.id);
          await enqueueDiscoveryJob(env.DB, env.DISCOVERY_QUEUE, job.id, {
            correlationId: `monitor:${utcDateKey}:${mon.id}`,
            now,
          });
          enqueuedJobIds.push(job.id);
        } catch (err) {
          errors.push(`monitor(${mon.id}): ${sanitizeDiscoveryErrorMessage(err, 200)}`);
        }
      }
    }
  }

  let finalReason: SchedulerRunSummary['reason'] = 'scheduled';
  if (
    discover &&
    remainingDailyDiscoveryBudget === 0 &&
    monitoringJobIds.length === 0 &&
    outboxRecovery.recoveredJobIds.length === 0
  ) {
    finalReason = 'daily_budget_exhausted';
  } else if (
    discover &&
    approvedSourcesCount === 0 &&
    monitoringJobIds.length === 0 &&
    createdJobIds.length === 0 &&
    skippedExistingJobIds.length === 0
  ) {
    finalReason = 'no_approved_sources';
  }

  const summary: SchedulerRunSummary = {
    executed: true,
    reason: finalReason,
    cron: controller.cron,
    scheduledTime: controller.scheduledTime,
    utcDateKey,
    dryRun: config.dryRun,
    activeBacklogBefore,
    jobsCreatedTodayBefore: discoveryCreatedToday,
    recoveredStaleJobIds: staleRecovery.requeuedIds,
    failedStaleJobIds: staleRecovery.failedIds,
    recoveredOutboxJobIds: outboxRecovery.recoveredJobIds,
    createdJobIds,
    enqueuedJobIds,
    monitoringJobIds,
    skippedExistingJobIds,
    errors,
  };

  if (errors.length) logScheduler('run.errors', { errors });
  logScheduler('run.completed', {
    cron: summary.cron,
    utcDateKey: summary.utcDateKey,
    dryRun: summary.dryRun,
    reason: summary.reason,
    createdCount: summary.createdJobIds.length,
    enqueuedCount: summary.enqueuedJobIds.length,
    monitoringCount: summary.monitoringJobIds.length,
    skippedExistingCount: summary.skippedExistingJobIds.length,
    recoveredStaleCount: summary.recoveredStaleJobIds.length,
    recoveredOutboxCount: summary.recoveredOutboxJobIds.length,
    errorCount: summary.errors.length,
  });

  return summary;
}
