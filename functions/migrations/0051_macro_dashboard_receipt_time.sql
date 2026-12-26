-- Keep the coverage watermark on the verified server clock when events are replayed.
ALTER TABLE MacroDashboardEvent ADD COLUMN receivedAt TEXT;

DROP TRIGGER record_macro_dashboard_first_ingest;

CREATE TRIGGER record_macro_dashboard_first_ingest
AFTER INSERT ON MacroDashboardEvent
BEGIN
    INSERT INTO MacroDashboardFirstIngest (product, firstVerifiedIngestAt)
    VALUES (NEW.product, COALESCE(NEW.receivedAt, NEW.occurredAt))
    ON CONFLICT (product) DO UPDATE SET firstVerifiedIngestAt = excluded.firstVerifiedIngestAt
    WHERE excluded.firstVerifiedIngestAt < MacroDashboardFirstIngest.firstVerifiedIngestAt;
END;
