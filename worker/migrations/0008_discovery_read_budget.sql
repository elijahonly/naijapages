-- Match the expressions used by both sides of the duplicate check.
-- Keep the existing newest-first shortlist for approved member listings.
CREATE INDEX IF NOT EXISTS idx_businesses_match_state
  ON businesses (LOWER(state), created_at DESC) WHERE status = 'approved';
CREATE INDEX IF NOT EXISTS idx_discovered_match_state
  ON discovered_businesses (LOWER(COALESCE(state, '')));

-- Public clients already download the static catalogue. Only its exceptions
-- and the live listings should cost D1 reads on a bootstrap cache miss.
CREATE INDEX IF NOT EXISTS idx_businesses_live_delta
  ON businesses (status, created_at DESC)
  WHERE status = 'approved'
    AND (owner_id != 'naijapages_verified_directory' OR reviews_count > 0 OR claimed = 1 OR updated_at != created_at);
CREATE INDEX IF NOT EXISTS idx_businesses_hidden_seed
  ON businesses (owner_id, id)
  WHERE owner_id = 'naijapages_verified_directory' AND status != 'approved';
CREATE INDEX IF NOT EXISTS idx_discovered_public_created
  ON discovered_businesses (review_status, lifecycle_status, created_at DESC)
  WHERE review_status = 'approved' AND lifecycle_status = 'published' AND published_business_id IS NULL;
