-- Replace just the column with the old 50% CHECK. Keep the singleton row,
-- including all existing switches, budgets and administrator preferences.
ALTER TABLE discovery_bot_settings ADD COLUMN publication_threshold REAL NOT NULL DEFAULT 0.85
  CHECK (publication_threshold BETWEEN 0.40 AND 1);
UPDATE discovery_bot_settings SET publication_threshold = auto_publish_min_confidence;
ALTER TABLE discovery_bot_settings DROP COLUMN auto_publish_min_confidence;
ALTER TABLE discovery_bot_settings RENAME COLUMN publication_threshold TO auto_publish_min_confidence;
