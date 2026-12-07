-- Migration number: 0042 	 2026-12-07T00:00:00.000Z
-- Headless MCP sessions for analytics (functions/agent-link/oauth/headlessSession.ts):
-- one row per user, OAuth client and clientInfo. An initialize UPSERTs its row
-- and gets the stored session back while it is under 30 minutes old, so
-- concurrent or repeated handshakes share one session and one
-- agent_link_mcp_initialized. userKey is a hash of the Atlassian account id;
-- no source, token or address is kept. Rows idle for 30 days are deleted when
-- the same user next initializes. Replaces the KV `agent-link:mcp-session:*`
-- keys, which expire on their own.
CREATE TABLE IF NOT EXISTS McpHeadlessSession (
  userKey TEXT NOT NULL,
  oauthClientId TEXT NOT NULL,
  clientName TEXT NOT NULL,
  clientVersion TEXT NOT NULL,
  sessionId TEXT NOT NULL,
  lastInitAt INTEGER NOT NULL,  -- ms epoch of the latest initialize (or the call that started it)
  cloudId TEXT,                 -- the site the session's latest tool call targeted
  cloudIdAt INTEGER,
  PRIMARY KEY (userKey, oauthClientId, clientName, clientVersion)
);
CREATE INDEX IF NOT EXISTS idx_mcp_headless_session_user ON McpHeadlessSession (userKey, lastInitAt);
