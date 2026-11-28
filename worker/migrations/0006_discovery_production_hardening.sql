-- =============================================================================
-- Migration 0006: Production Hardening for Business Discovery Bot
--
-- Adds:
-- 1. Durable queue dispatch / outbox tracking on `discovery_jobs`
--    (prevents lost jobs when queue.send fails and eliminates DLQ burn on pause).
-- 2. Explicit `auto_publish_enabled` (default 0 / OFF) and `daily_monitoring_limit`
--    on `discovery_bot_settings`.
-- 3. `dataset_family` on `discovery_sources` for true source-independence checks.
-- 4. Duplicate-selection lock (`check_in_progress_until`, `last_dispatch_job_id`)
--    on `business_monitoring`.
-- 5. `business_identity_links` table for durable, non-destructive cross-source
--    identity linking and branch preservation.
-- 6. `discovery_source_rate_limits` table for D1-backed global per-source rate
--    limiting across Worker isolates.
--
-- Does NOT alter or weaken existing migrations 0001-0005 or member directory data.
-- =============================================================================

PRAGMA foreign_keys = ON;

-- -----------------------------------------------------------------------------
-- 1. Durable queue dispatch & monitoring linkage on `discovery_jobs`
-- -----------------------------------------------------------------------------
ALTER TABLE discovery_jobs ADD COLUMN dispatch_status TEXT NOT NULL DEFAULT 'pending_dispatch';
ALTER TABLE discovery_jobs ADD COLUMN dispatch_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE discovery_jobs ADD COLUMN last_dispatched_at INTEGER;
ALTER TABLE discovery_jobs ADD COLUMN dispatch_error TEXT;
ALTER TABLE discovery_jobs ADD COLUMN next_dispatch_after INTEGER;
ALTER TABLE discovery_jobs ADD COLUMN monitoring_record_id TEXT;

CREATE INDEX IF NOT EXISTS idx_discovery_jobs_dispatch
  ON discovery_jobs (dispatch_status, status, next_dispatch_after, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_discovery_jobs_created_day
  ON discovery_jobs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_discovery_jobs_monitoring_record
  ON discovery_jobs (monitoring_record_id, status);

-- -----------------------------------------------------------------------------
-- 2. Explicit auto-publish gate (OFF by default) & daily monitoring budget
-- -----------------------------------------------------------------------------
ALTER TABLE discovery_bot_settings ADD COLUMN auto_publish_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE discovery_bot_settings ADD COLUMN daily_monitoring_limit INTEGER NOT NULL DEFAULT 50;

-- -----------------------------------------------------------------------------
-- 3. Source dataset family for independent corroboration enforcement
-- -----------------------------------------------------------------------------
ALTER TABLE discovery_sources ADD COLUMN dataset_family TEXT;

-- -----------------------------------------------------------------------------
-- 4. Monitoring concurrency / duplicate-dispatch protection
-- -----------------------------------------------------------------------------
ALTER TABLE business_monitoring ADD COLUMN check_in_progress_until INTEGER;
ALTER TABLE business_monitoring ADD COLUMN last_dispatch_job_id TEXT;

CREATE INDEX IF NOT EXISTS idx_business_monitoring_due_lock
  ON business_monitoring (health_status, next_check_at ASC, check_in_progress_until);

-- -----------------------------------------------------------------------------
-- 5. Durable Cross-Source Identity Links (non-destructive provenance linking)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS business_identity_links (
  id TEXT PRIMARY KEY CHECK (LENGTH(TRIM(id)) > 0),
  canonical_group_id TEXT NOT NULL CHECK (LENGTH(TRIM(canonical_group_id)) > 0),
  discovered_business_id TEXT NOT NULL REFERENCES discovered_businesses(id) ON DELETE CASCADE,
  matched_discovered_business_id TEXT REFERENCES discovered_businesses(id) ON DELETE CASCADE,
  matched_business_id TEXT REFERENCES businesses(id) ON DELETE CASCADE,
  decision TEXT NOT NULL CHECK (
    decision IN (
      'exact_duplicate',
      'likely_duplicate',
      'possible_duplicate',
      'distinct_branch',
      'corroborating_source'
    )
  ),
  match_score REAL NOT NULL DEFAULT 0 CHECK (match_score >= 0 AND match_score <= 1),
  matched_signals_json TEXT NOT NULL DEFAULT '[]',
  conflicts_json TEXT NOT NULL DEFAULT '[]',
  reason TEXT,
  resolution_status TEXT NOT NULL DEFAULT 'open' CHECK (
    resolution_status IN (
      'open',
      'confirmed_same_entity',
      'confirmed_distinct_branch',
      'dismissed'
    )
  ),
  resolved_by TEXT,
  resolved_at INTEGER CHECK (resolved_at IS NULL OR resolved_at >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  CHECK (matched_discovered_business_id IS NOT NULL OR matched_business_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_identity_links_group
  ON business_identity_links (canonical_group_id, resolution_status);

CREATE INDEX IF NOT EXISTS idx_identity_links_discovered
  ON business_identity_links (discovered_business_id, decision);

CREATE INDEX IF NOT EXISTS idx_identity_links_matched_discovered
  ON business_identity_links (matched_discovered_business_id);

CREATE INDEX IF NOT EXISTS idx_identity_links_matched_business
  ON business_identity_links (matched_business_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_identity_links_pair_discovered
  ON business_identity_links (discovered_business_id, matched_discovered_business_id)
  WHERE matched_discovered_business_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_identity_links_pair_business
  ON business_identity_links (discovered_business_id, matched_business_id)
  WHERE matched_business_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 6. Distributed D1 Rate Limiter State per Source
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS discovery_source_rate_limits (
  source_id TEXT PRIMARY KEY REFERENCES discovery_sources(id) ON DELETE CASCADE,
  window_start_ms INTEGER NOT NULL CHECK (window_start_ms >= 0),
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  active_in_flight INTEGER NOT NULL DEFAULT 0 CHECK (active_in_flight >= 0),
  last_request_at INTEGER CHECK (last_request_at IS NULL OR last_request_at >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
);
