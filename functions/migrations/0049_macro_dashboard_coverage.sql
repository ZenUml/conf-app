-- A receipt proves ingestion started, even if no complete interval is known.
CREATE TABLE MacroDashboardIngestStart (
    product TEXT PRIMARY KEY CHECK (product IN ('lite', 'full', 'diagramly', 'asyncapi')),
    firstVerifiedIngestAt TEXT NOT NULL
) WITHOUT ROWID;

CREATE TRIGGER record_macro_dashboard_ingest_start
AFTER INSERT ON AnalyticsEventFact
WHEN NEW.eventSource = 'forge_dashboard'
BEGIN
    INSERT INTO MacroDashboardIngestStart (product, firstVerifiedIngestAt)
    VALUES (NEW.addonKey, NEW.eventTime)
    ON CONFLICT (product) DO UPDATE SET firstVerifiedIngestAt = excluded.firstVerifiedIngestAt
    WHERE excluded.firstVerifiedIngestAt < MacroDashboardIngestStart.firstVerifiedIngestAt;
END;

-- A quiet or interrupted client produces the same absence of receipts. Publish
-- only externally verified half-open intervals; any hole remains unknown.
CREATE TABLE MacroDashboardCompleteInterval (
    id INTEGER PRIMARY KEY,
    product TEXT NOT NULL REFERENCES MacroDashboardIngestStart (product),
    cloudId TEXT NOT NULL,
    completeFrom TEXT NOT NULL,
    completeUntil TEXT NOT NULL CHECK (completeUntil > completeFrom),
    UNIQUE (product, cloudId, completeFrom)
);

CREATE INDEX idx_macro_dashboard_coverage_end
ON MacroDashboardCompleteInterval (product, completeUntil);
