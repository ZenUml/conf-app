-- Earlier PR previews installed this trigger on the shared Fact table. Remove
-- it before enabling the isolated writer. Legacy rows and watermarks are not
-- copied: their claimed source was not a reliable provenance boundary.
DROP TRIGGER IF EXISTS record_macro_dashboard_ingest_start;

CREATE TABLE MacroDashboardEvent (
    id INTEGER PRIMARY KEY,
    eventId TEXT NOT NULL UNIQUE,
    event TEXT NOT NULL CHECK (event IN ('macro_viewed', 'macro_create_succeeded', 'macro_save_succeeded')),
    occurredAt TEXT NOT NULL,
    product TEXT NOT NULL CHECK (product IN ('lite', 'full', 'diagramly', 'asyncapi')),
    cloudId TEXT NOT NULL,
    siteName TEXT,
    accountId TEXT
);

CREATE INDEX idx_macro_dashboard_events_page
ON MacroDashboardEvent (product, occurredAt, id);
CREATE INDEX idx_macro_dashboard_events_retention
ON MacroDashboardEvent (occurredAt);

CREATE TABLE MacroDashboardFirstIngest (
    product TEXT PRIMARY KEY CHECK (product IN ('lite', 'full', 'diagramly', 'asyncapi')),
    firstVerifiedIngestAt TEXT NOT NULL
) WITHOUT ROWID;

CREATE TRIGGER record_macro_dashboard_first_ingest
AFTER INSERT ON MacroDashboardEvent
BEGIN
    INSERT INTO MacroDashboardFirstIngest (product, firstVerifiedIngestAt)
    VALUES (NEW.product, NEW.occurredAt)
    ON CONFLICT (product) DO UPDATE SET firstVerifiedIngestAt = excluded.firstVerifiedIngestAt
    WHERE excluded.firstVerifiedIngestAt < MacroDashboardFirstIngest.firstVerifiedIngestAt;
END;

CREATE TABLE MacroDashboardCoverageInterval (
    id INTEGER PRIMARY KEY,
    product TEXT NOT NULL REFERENCES MacroDashboardFirstIngest (product),
    cloudId TEXT NOT NULL,
    completeFrom TEXT NOT NULL,
    completeUntil TEXT NOT NULL CHECK (
        completeUntil > completeFrom
        AND strftime('%Y-%m-%dT%H:%M:%fZ', completeFrom, '+7 days') IS NOT NULL
        AND completeUntil <= strftime('%Y-%m-%dT%H:%M:%fZ', completeFrom, '+7 days')
    ),
    UNIQUE (product, cloudId, completeFrom)
);

CREATE INDEX idx_macro_dashboard_coverage_start
ON MacroDashboardCoverageInterval (product, completeFrom, id);
CREATE INDEX idx_macro_dashboard_coverage_until
ON MacroDashboardCoverageInterval (product, completeUntil);
