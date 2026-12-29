-- The site of old Connect installations that scripts/connect-diagram-sites proved later. One row covers all diagrams with
-- this appId. CustomContent stays as it is: cloudId and savedCloudId hold only what a save wrote.
--
-- NOT APPLIED ANYWHERE. The tests load this copy until the migration is on main: see docs/ops/connect-diagram-sites.md.
--
-- A new, small table: applying it reads and changes no existing row.
CREATE TABLE IF NOT EXISTS ConnectSiteProof (
  appId INTEGER NOT NULL CHECK (typeof(appId) = 'integer'),
  cloudId TEXT NOT NULL,
  diagrams INTEGER NOT NULL,  -- how many the installation had when it was proven
  rule TEXT NOT NULL,         -- version of the rule, for example connect-2
  proof TEXT NOT NULL,        -- the second record that names the site: license
  evidenceAt TEXT NOT NULL,   -- when the evidence of the first plan was read
  batch TEXT NOT NULL,        -- start time of the run that wrote the row
  reviewedAt TEXT,            -- evidence time of the last plan that confirmed the row; NULL when the last plan contradicts it
  revokedAt TEXT,             -- set by undo; a revoked row proves nothing, and stays when the site is deleted
  PRIMARY KEY (batch, appId)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_connect_site_proof_valid ON ConnectSiteProof (appId) WHERE revokedAt IS NULL;
CREATE INDEX IF NOT EXISTS idx_connect_site_proof_cloud ON ConnectSiteProof (cloudId);
