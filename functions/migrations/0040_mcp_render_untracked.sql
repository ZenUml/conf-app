-- Daily count of public render MCP events (functions/agent-link/renderMcp.ts
-- countUntracked) that were not sent to Mixpanel because the request carried
-- no Mcp-Session-Id of ours, so there was no distinct id to file them under.
-- Counts only: no address, session or client name.
CREATE TABLE IF NOT EXISTS McpRenderUntracked (
  day TEXT NOT NULL,
  event TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, event)
);
