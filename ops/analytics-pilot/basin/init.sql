CREATE TABLE IF NOT EXISTS control (
 id INTEGER PRIMARY KEY CHECK(id=1), start_ms INTEGER,
 basin INTEGER NOT NULL DEFAULT 0, openpanel INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO control(id) VALUES(1);
CREATE TABLE IF NOT EXISTS events (
 id TEXT PRIMARY KEY, payload TEXT NOT NULL, received INTEGER NOT NULL,
 duplicates INTEGER NOT NULL DEFAULT 0,
 basin INTEGER, openpanel INTEGER,
 basin_attempts INTEGER DEFAULT 0, openpanel_attempts INTEGER DEFAULT 0,
 basin_next INTEGER DEFAULT 0, openpanel_next INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS by_basin ON events(basin_next,received) WHERE basin IS NULL;
CREATE INDEX IF NOT EXISTS by_openpanel ON events(openpanel_next,received) WHERE openpanel IS NULL;
