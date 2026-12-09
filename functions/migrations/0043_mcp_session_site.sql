-- Migration number: 0043 	 2026-12-08T00:00:00.000Z
-- Headless MCP analytics, round 2 (functions/agent-link/oauth/headlessSession.ts).
--
-- siteSessionId: the session whose site has already been reported, by its
-- agent_link_mcp_initialized or by one agent_link_mcp_session_site_resolved.
-- A session whose initialize could not name a site gets that second event on
-- its first tool call that does, and only one.
--
-- From this migration on, lastInitAt also moves on every tool call of the
-- session, so the 30-minute window is idle time, not time since the handshake.
ALTER TABLE McpHeadlessSession ADD COLUMN siteSessionId TEXT;

-- The site a user last viewed a diagram on names the site of an initialize
-- that has no call on record yet. idx_diagram_audience_account leads with
-- cloudId, so it cannot serve a lookup by account alone.
CREATE INDEX IF NOT EXISTS idx_diagram_audience_viewer ON DiagramAudience (accountId, lastViewedAt);
