-- Lets scripts/delete-site-data find one site's dashboard events. Without it, each count of a due site, and each batch
-- of 50 deleted rows, reads the whole table, which holds 45 days of macro events of all sites.
-- Applying it reads the table once. Each inserted event then writes one index entry more.
CREATE INDEX IF NOT EXISTS idx_macro_dashboard_events_cloud
ON MacroDashboardEvent (cloudId);
