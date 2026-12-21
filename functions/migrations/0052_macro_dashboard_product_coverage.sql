-- Keep existing site intervals and their pagination IDs. NULL denotes the
-- product-wide declaration. An explicit site exception may override it.
CREATE TABLE MacroDashboardCoverageIntervalNext (
    id INTEGER PRIMARY KEY,
    product TEXT NOT NULL REFERENCES MacroDashboardFirstIngest (product),
    cloudId TEXT,
    completeFrom TEXT NOT NULL,
    completeUntil TEXT NOT NULL CHECK (
        completeUntil > completeFrom
        AND strftime('%Y-%m-%dT%H:%M:%fZ', completeFrom, '+7 days') IS NOT NULL
        AND completeUntil <= strftime('%Y-%m-%dT%H:%M:%fZ', completeFrom, '+7 days')
    ),
    isComplete INTEGER NOT NULL DEFAULT 1 CHECK (
        isComplete = 1 OR (isComplete = 0 AND cloudId IS NOT NULL)
    ),
    UNIQUE (product, cloudId, completeFrom)
);

INSERT INTO MacroDashboardCoverageIntervalNext (id, product, cloudId, completeFrom, completeUntil)
SELECT id, product, cloudId, completeFrom, completeUntil FROM MacroDashboardCoverageInterval;

DROP TABLE MacroDashboardCoverageInterval;
ALTER TABLE MacroDashboardCoverageIntervalNext RENAME TO MacroDashboardCoverageInterval;

CREATE UNIQUE INDEX idx_macro_dashboard_product_coverage
ON MacroDashboardCoverageInterval (product, completeFrom) WHERE cloudId IS NULL;
CREATE INDEX idx_macro_dashboard_coverage_start
ON MacroDashboardCoverageInterval (product, completeFrom, id);
CREATE INDEX idx_macro_dashboard_coverage_until
ON MacroDashboardCoverageInterval (product, completeUntil) WHERE isComplete = 1;
CREATE INDEX idx_macro_dashboard_event_received
ON MacroDashboardEvent (product, receivedAt);

-- Advance through evaluated hours even when they were left uncovered.
CREATE TABLE MacroDashboardCoverageProgress (
    product TEXT PRIMARY KEY REFERENCES MacroDashboardFirstIngest (product),
    checkedUntil TEXT NOT NULL
) WITHOUT ROWID;
