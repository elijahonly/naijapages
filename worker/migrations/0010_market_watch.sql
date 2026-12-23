-- External offers are outbound links. They never own member ads or seller accounts.
CREATE TABLE IF NOT EXISTS market_sources (
  id TEXT PRIMARY KEY,
  paused INTEGER NOT NULL DEFAULT 0,
  cursor TEXT NOT NULL DEFAULT '',
  lease TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  next_run INTEGER NOT NULL DEFAULT 0,
  last_run INTEGER,
  last_result TEXT,
  failures INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO market_sources (id) VALUES
 ('jiji'),('selloff'),('jumia'),('konga'),('payporte'),('kusnap'),('shop_later');

CREATE TABLE IF NOT EXISTS market_links (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL REFERENCES market_sources(id),
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  area TEXT,
  price INTEGER,
  status TEXT NOT NULL CHECK(status IN ('queued','live','missing','ended')),
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL DEFAULT 0,
  last_checked INTEGER,
  due INTEGER NOT NULL,
  misses INTEGER NOT NULL DEFAULT 0,
  UNIQUE(source,url)
);
CREATE INDEX IF NOT EXISTS market_due ON market_links(source,hidden,due);
CREATE INDEX IF NOT EXISTS market_public ON market_links(hidden,status,last_seen DESC,id);
CREATE INDEX IF NOT EXISTS market_by_source ON market_links(source,status,last_seen);
