-- Same schema as functions/migrations/0040_mcp_render_untracked.sql: a daily
-- count of render events not sent for want of a session id. Counts only.
CREATE TABLE IF NOT EXISTS McpRenderUntracked (
  day TEXT NOT NULL,
  event TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, event)
);
