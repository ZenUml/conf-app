-- Migration number: 0041 	 2026-12-06T00:00:00.000Z
-- Headless MCP writes per Confluence site and UTC calendar month, for the shadow
-- write quota (functions/agent-link/oauth/writeQuota.ts). Shadow only: nothing reads
-- this to refuse a write yet. A site's trial starts at MIN(firstWriteAt) over its rows.
-- writeCount is incremented in one UPSERT, so concurrent writes are not lost.
CREATE TABLE IF NOT EXISTS McpWriteUsage (
  cloudId TEXT NOT NULL,
  month TEXT NOT NULL,         -- YYYY-MM (UTC)
  writeCount INTEGER NOT NULL,
  firstWriteAt TEXT NOT NULL,  -- ISO 8601 UTC, first counted write of this month
  lastWriteAt TEXT NOT NULL,   -- ISO 8601 UTC
  PRIMARY KEY (cloudId, month)
);
