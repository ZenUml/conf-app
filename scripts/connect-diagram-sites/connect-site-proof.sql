-- The site of old Connect installations that scripts/connect-diagram-sites proved later. One row covers all diagrams with
-- this appId. CustomContent stays as it is: cloudId and savedCloudId hold only what a save wrote.
--
-- NOT APPLIED ANYWHERE. A file in functions/migrations runs on the shared staging database as soon as CI deploys a pull
-- request, so this file waits here for approval. Then move it there with the next free number.
--
-- A new, small table: applying it reads and changes no existing row.
CREATE TABLE ConnectSiteProof (
  appId INTEGER NOT NULL CHECK (typeof(appId) = 'integer'),
  cloudId TEXT NOT NULL,
  diagrams INTEGER NOT NULL,  -- how many the installation had when it was proven
  rule TEXT NOT NULL,         -- version of the rule, for example connect-1
  proof TEXT NOT NULL,        -- the second records: license, views, or both
  evidenceAt TEXT NOT NULL,   -- when the evidence was read
  batch TEXT NOT NULL,        -- start time of the run that wrote the row
  revokedAt TEXT,             -- set by undo; a revoked row proves nothing
  PRIMARY KEY (batch, appId)
);
CREATE UNIQUE INDEX idx_connect_site_proof_valid ON ConnectSiteProof (appId) WHERE revokedAt IS NULL;
CREATE INDEX idx_connect_site_proof_cloud ON ConnectSiteProof (cloudId);
