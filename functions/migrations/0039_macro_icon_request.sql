-- One row per request for a macro icon served by functions/macro-icon/[name].ts.
-- Confluence loads the icon as a cross-site <img> when it lists our macro, so a row
-- shows that a site's slash menu or macro browser displayed the macro. No cookies, no
-- Forge token: clientDomain comes from the Referer origin and only *.atlassian.net is kept.
-- The raw User-Agent and the IP address are never stored; browser/os are coarse labels.
-- The function caps inserts per requestedDate (MAX_ROWS_PER_DAY) to bound abuse.
CREATE TABLE MacroIconRequest (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requestedAt TEXT NOT NULL,   -- ISO 8601 UTC
  requestedDate TEXT NOT NULL, -- YYYY-MM-DD (UTC)
  icon TEXT NOT NULL,          -- mermaid | swagger | drawio
  variant TEXT,                -- lite | full | diagramly | asyncapi, else NULL
  clientDomain TEXT,           -- e.g. example.atlassian.net
  browser TEXT,
  browserMajor INTEGER,
  os TEXT,
  city TEXT,
  region TEXT,
  country TEXT
);
CREATE INDEX idx_macro_icon_request_date ON MacroIconRequest(requestedDate);
CREATE INDEX idx_macro_icon_request_domain ON MacroIconRequest(clientDomain, requestedAt);
