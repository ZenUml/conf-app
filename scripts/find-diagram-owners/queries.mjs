/** Every SQL statement of the planner. All are SELECT, and none names `CustomContent.body`. */
import { createRequire } from 'node:module';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const PAGE_SIZE = 500;
const BACKFILL = '0023_backfill_custom_content_cloud_id.sql';
const DIAGRAM = 'contentId, appId, pageId, createdAt, cloudId';

export const QUERIES = {
  diagramCount: 'SELECT count(*) AS total FROM CustomContent',
  // SQLite allows NULL in this primary key, and a comparison with NULL would leave those rows out of the pages.
  diagramsWithoutId: `SELECT ${DIAGRAM} FROM CustomContent WHERE contentId IS NULL`,
  diagramPage: `SELECT ${DIAGRAM} FROM CustomContent WHERE (contentId, appId) > (?1, ?2) ORDER BY contentId, appId LIMIT ?3`,
  audience: `SELECT DISTINCT customContentId, forgeAppId, cloudId FROM DiagramAudience
    WHERE (customContentId, forgeAppId) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?1))`,
  appInstances: 'SELECT appId, clientDomain FROM AppInstance WHERE appId IN (SELECT value FROM json_each(?1))',
  siteDomains: 'SELECT cloudId, clientDomain FROM AtlassianInstance',
  installationDomains: 'SELECT DISTINCT cloudId, clientDomain FROM ForgeInstallation',
  draftPages: 'SELECT DISTINCT cloud_id AS cloudId, page_id AS pageId FROM title_draft',
  preparedPages: 'SELECT DISTINCT cloudId, pageId FROM PreparedDiagram',
  backfillTime: 'SELECT applied_at AS at FROM d1_migrations WHERE name = ?1',
};

export const openReadOnly = (file) => new DatabaseSync(file, { readOnly: true });

/** The rows the planner decides on and the evidence for them, from a database it only reads. */
export function readInput(db, pageSize = PAGE_SIZE) {
  const all = (name, ...params) => db.prepare(QUERIES[name]).all(...params);
  const [{ total }] = all('diagramCount');
  const diagrams = all('diagramsWithoutId');
  const audience = [];
  const appIds = new Set();
  let last = { contentId: '', appId: Number.MIN_SAFE_INTEGER };
  for (;;) {
    const page = all('diagramPage', last.contentId, last.appId, pageSize);
    if (page.length === 0) break;
    diagrams.push(...page);
    audience.push(...all('audience', JSON.stringify(page.filter(({ appId }) => typeof appId === 'string').map(({ contentId, appId }) => [contentId, appId]))));
    for (const { appId } of page) if (typeof appId === 'number') appIds.add(appId);
    last = page.at(-1);
  }
  if (diagrams.length !== total) throw new Error(`Read ${diagrams.length} of ${total} CustomContent rows.`);
  return {
    diagrams,
    audience,
    appInstances: all('appInstances', JSON.stringify([...appIds])),
    domains: [
      ...all('siteDomains').map((row) => ({ ...row, source: 'AtlassianInstance' })),
      ...all('installationDomains').map((row) => ({ ...row, source: 'ForgeInstallation' })),
    ],
    pages: [
      ...all('draftPages').map((row) => ({ ...row, source: 'title_draft' })),
      ...all('preparedPages').map((row) => ({ ...row, source: 'PreparedDiagram' })),
    ],
    backfilledAt: all('backfillTime', BACKFILL)[0]?.at ?? null,
  };
}
