CREATE TABLE collector_run (
  run_id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  ok INTEGER NOT NULL DEFAULT 0,
  summary TEXT
);

CREATE TABLE credential_health (
  run_id TEXT NOT NULL,
  name TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  status TEXT NOT NULL,
  http_status INTEGER,
  detail TEXT,
  expires_on TEXT,
  alerted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (run_id, name)
);

CREATE INDEX credential_health_name_checked ON credential_health (name, checked_at);
