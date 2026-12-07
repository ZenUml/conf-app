-- Feedback snapshot (slice 1). One status row per source per daily run, plus the records themselves.
-- status: ok | empty | failed | missing | partial. missing = a needed secret is absent, no request made.
-- partial = page cap hit, or a page failed after earlier pages succeeded. complete = 1 only when the last page was read.
CREATE TABLE source_status (
  run_id TEXT NOT NULL,
  source TEXT NOT NULL,
  window_from TEXT NOT NULL,
  window_to TEXT NOT NULL,
  status TEXT NOT NULL,
  record_count INTEGER NOT NULL DEFAULT 0,
  pages_read INTEGER NOT NULL DEFAULT 0,
  complete INTEGER NOT NULL DEFAULT 0,
  newest_record_at TEXT,
  detail TEXT,
  checked_at TEXT NOT NULL,
  PRIMARY KEY (run_id, source)
);

CREATE INDEX source_status_source_checked ON source_status (source, checked_at);

CREATE TABLE feedback_item (
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  product TEXT,
  cloud_id TEXT,
  kind TEXT,
  text TEXT,
  meta TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (source, source_id)
);

CREATE INDEX feedback_item_source_occurred ON feedback_item (source, occurred_at);
