-- Preserve limits set by an administrator. Untouched installations can check
-- approximately 19,500 listings per 30 days at the new production cadence.
UPDATE discovery_bot_settings SET daily_monitoring_limit = 650
WHERE id = 'default' AND daily_monitoring_limit = 50 AND updated_at = 0 AND updated_by IS NULL;

CREATE TABLE IF NOT EXISTS discovery_ai_usage (
  utc_day TEXT PRIMARY KEY,
  calls INTEGER NOT NULL CHECK (calls >= 0)
);

CREATE INDEX IF NOT EXISTS idx_discovery_jobs_national_scan
  ON discovery_jobs(created_at DESC) WHERE idempotency_key GLOB 'ng-grid-v1:*';
CREATE INDEX IF NOT EXISTS idx_discovery_jobs_created
  ON discovery_jobs(created_at, monitoring_record_id);
CREATE INDEX IF NOT EXISTS idx_business_monitoring_next
  ON business_monitoring(next_check_at, id);
CREATE INDEX IF NOT EXISTS idx_review_queue_business
  ON bot_review_queue(business_id, review_status);
