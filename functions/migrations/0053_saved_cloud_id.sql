-- The site whose save wrote the row. A content ID is unique only inside one site.
--
-- Only functions/forge-custom-content.ts writes this column. NULL means not
-- proven: the row is from before this column, from a release without it, or its
-- cloudId was filled in later. A backfill may write cloudId, never this column;
-- scripts/delete-site-data then keeps the row. A value that differs from
-- CustomContent.cloudId means that an older release overwrote the row.
-- On CustomContent it covers what a save updates (cloudId, title, body,
-- createdAt), not pageId and type: an old row keeps these from its first save.
--
-- Two nullable columns: D1 changes the schema only and reads no rows. No index:
-- building one is a full read of the table (see 0044).
ALTER TABLE CustomContent ADD COLUMN savedCloudId TEXT;
ALTER TABLE CustomContentVersion ADD COLUMN savedCloudId TEXT;
