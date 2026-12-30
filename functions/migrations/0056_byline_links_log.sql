-- History of the list that hides or shows both Lite links under page titles on one site (docs/ops/byline-links.md).
-- 'configured': scripts/byline-links.mjs is about to write the list entry. 'applied': the backend confirmed in
-- Confluence that the site is in this state. The two rows of one entry have the same setAt.
--
-- A new, small table: applying it reads and changes no existing row.
CREATE TABLE IF NOT EXISTS BylineLinksLog (
  id INTEGER PRIMARY KEY,
  cloudId TEXT NOT NULL,
  step TEXT NOT NULL CHECK (step IN ('configured', 'applied')),
  state TEXT NOT NULL CHECK (state IN ('hidden', 'shown')),
  setBy TEXT NOT NULL,   -- who wrote the list entry
  ref TEXT NOT NULL,     -- why: a ticket or message number, never a customer name
  setAt TEXT NOT NULL,   -- when the list entry was made
  source TEXT NOT NULL,  -- cli, or the request that applied it: page_updated, daily_job, app_installed
  recordedAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_byline_links_log_site ON BylineLinksLog (cloudId, setAt);
