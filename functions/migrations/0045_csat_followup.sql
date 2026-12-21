CREATE TABLE CsatFollowup (
  reference TEXT PRIMARY KEY,
  cloudId TEXT NOT NULL,
  accountId TEXT NOT NULL,
  product TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  comment TEXT NOT NULL,
  email TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending_return', 'return_shown', 'email_given', 'declined', 'expired')),
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX csat_followup_account ON CsatFollowup(cloudId, accountId, status, createdAt);
CREATE INDEX csat_followup_support ON CsatFollowup(updatedAt) WHERE status = 'email_given';
