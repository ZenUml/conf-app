-- For a CustomContent row `c`: the code of the reason why its site is not proven, or NULL when it may be read as a row of the
-- site in c.cloudId. A content ID is unique only inside one site.
-- Each save writes cloudId, title, body and createdAt together, so a row made after migration 0023 has these from the site it
-- names. pageId and type stay from the first save. A save stores its version before the row, so the first save is of this
-- site when the version stored first (lowest rowid) has the creation time of the diagram. Later versions have their own dates.
-- INDEXED BY: without this index each row would scan all view records. SQLite then fails instead.
-- scripts/delete-site-data has a stricter rule of its own, because it also takes all versions.
CASE
  WHEN EXISTS (SELECT 1 FROM DiagramAudience a INDEXED BY idx_diagram_audience_content WHERE a.customContentId = c.contentId AND a.forgeAppId = c.appId AND a.cloudId <> c.cloudId) THEN 'other-site-evidence'
  WHEN (unixepoch(c.createdAt) > (SELECT unixepoch(applied_at, '+1 day') FROM d1_migrations WHERE name = '0023_backfill_custom_content_cloud_id.sql')) IS NOT TRUE THEN 'cloudid-unproven'
  WHEN (SELECT abs(unixepoch(v.createdAt) - unixepoch(c.createdAt)) <= 5 FROM CustomContentVersion v WHERE v.contentId = c.contentId AND v.appId = c.appId ORDER BY v.rowid LIMIT 1) IS NOT TRUE THEN 'version-unproven'
END
