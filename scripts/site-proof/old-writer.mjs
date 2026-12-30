/** For tests: how a release from December 2026 copies one save to D1. Its rows stay in the tables when the writer changes. */
export async function saveWithOldRelease(DB, cloudId, appId, content, macroUuid = '', diagramType = '') {
  const { id, type, spaceId, pageId, title, status, createdAt, version } = content;
  const body = JSON.stringify(content.body);
  await DB.prepare('INSERT OR IGNORE INTO CustomContentVersion (contentId, body, authorId, createdAt, versionNumber, appId, title) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
    .bind(id, body, version.authorId, version.createdAt, version.number, appId, title).run();
  if (await DB.prepare('SELECT 1 FROM CustomContent WHERE contentId = ?1 AND appId = ?2').bind(id, appId).first()) {
    await DB.prepare(`UPDATE CustomContent SET latestVersionNumber = ?1, body = ?2, createdAt = ?3, title = ?4, status = ?5, macroUuid = COALESCE(NULLIF(?6, ''), macroUuid), diagramType = COALESCE(NULLIF(?11, ''), diagramType),
      cloudId = COALESCE(?7, cloudId) WHERE contentId = ?8 AND appId = ?9 AND spaceId = ?10`)
      .bind(version.number, body, createdAt, title, status, macroUuid, cloudId, id, appId, spaceId, diagramType).run();
  } else {
    await DB.prepare(`INSERT INTO CustomContent (contentId, type, latestVersionNumber, body, createdAt, appId, spaceId, title, pageId, macroUuid, status, cloudId, diagramType)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`)
      .bind(id, type, version.number, body, createdAt, appId, spaceId, title, pageId, macroUuid, status, cloudId, diagramType).run();
  }
}
