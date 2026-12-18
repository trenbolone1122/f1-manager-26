-- F1 Manager 26 Cloudflare D1 schema (additive only; never drops or rewrites rows).
CREATE TABLE IF NOT EXISTS devices (
  device TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  created INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saves (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  manager_norm TEXT NOT NULL,
  meta TEXT NOT NULL,
  data_key TEXT NOT NULL,
  prev_key TEXT,
  data_hash TEXT NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (owner, id)
);

CREATE INDEX IF NOT EXISTS idx_saves_owner_updated ON saves(owner, updated DESC, id);
CREATE INDEX IF NOT EXISTS idx_saves_manager_updated ON saves(manager_norm, updated DESC, id);

CREATE TABLE IF NOT EXISTS rate_limits (
  k TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
