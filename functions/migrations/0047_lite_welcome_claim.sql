-- One Lite welcome admission per participant in the experiment.
CREATE TABLE IF NOT EXISTS LiteWelcomeClaim (
  experiment TEXT NOT NULL,
  cloudId TEXT NOT NULL,
  accountId TEXT NOT NULL,
  PRIMARY KEY (experiment, cloudId, accountId)
) WITHOUT ROWID;
