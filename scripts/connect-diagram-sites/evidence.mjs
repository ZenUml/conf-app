/** Reads the evidence for the plan from D1: SELECT only, by key or index, and no title, body or secret. */
import { careful } from './careful.mjs';

const EMPTY = 'CustomContent c INDEXED BY idx_custom_content_cloud_id';

/** `first` are the parameters of the first page. INDEXED BY makes a statement fail, not scan, when the index is missing. */
export const QUERIES = {
  installs: { key: 'appId', first: [0], sql: 'SELECT appId, clientKey, clientDomain, addonKey, createdAt FROM AppInstance WHERE appId > ?1 ORDER BY appId LIMIT 200' },
  tenants: { key: 'id', first: [0], sql: 'SELECT id, clientKey, baseUrl FROM ClientInstallation WHERE id > ?1 ORDER BY id LIMIT 200' },
  siteDomains: { key: 'cloudId', first: [''], sql: 'SELECT cloudId, clientDomain FROM AtlassianInstance WHERE cloudId > ?1 ORDER BY cloudId LIMIT 500' },
  // The cloudId column is empty in old rows. Rows that were added by hand have no site in context either: see withListedSites.
  installationDomains: { key: 'installationId', first: [''], sql: 'SELECT installationId, context, clientDomain FROM ForgeInstallation WHERE installationId > ?1 ORDER BY installationId LIMIT 500' },
  // Index entries only.
  diagrams: { first: ['[7]'], sql: `SELECT i.value AS appId, (SELECT count(*) FROM ${EMPTY} WHERE c.cloudId IS NULL AND c.appId = i.value) AS diagrams FROM json_each(?1) i` },
  // contentId is stored before the body, so SQLite does not read the body. pageId and createdAt are after it: not used.
  views: { first: ['[7]'], sql: `SELECT c.appId, a.cloudId, count(DISTINCT c.contentId) AS diagrams FROM json_each(?1) i
    CROSS JOIN ${EMPTY} CROSS JOIN DiagramAudience a INDEXED BY idx_diagram_audience_content
    WHERE c.cloudId IS NULL AND c.appId = i.value AND a.customContentId = c.contentId GROUP BY c.appId, a.cloudId ORDER BY c.appId, a.cloudId` },
};

/** The cloudId in an installation context, or null. */
export const siteOf = (context) => /^ari:cloud:confluence::site\/([0-9a-f-]{36})$/.exec(context ?? '')?.[1] ?? null;

async function pages(run, { sql, first, key }) {
  const rows = [];
  for (let last = first[0]; last !== undefined;) {
    const page = await run(sql, [last]);
    rows.push(...page);
    last = page.at(-1)?.[key];
  }
  return rows;
}

/** Lists of app IDs with at most `size` diagrams together; a larger installation is alone. */
function groups(diagrams, size) {
  const lists = [];
  let sum = Infinity;
  for (const { appId, diagrams: n } of diagrams) {
    if (n === 0) continue;
    if (sum + n > size) { lists.push([]); sum = 0; }
    lists.at(-1).push(appId);
    sum += n;
  }
  return lists;
}

export async function collect(db, { clock = Date.now, sleep } = {}) {
  const run = careful(db, { pause: 1000, clock, sleep });
  const collectedAt = new Date(clock()).toISOString();
  const installs = await pages(run, QUERIES.installs);
  const tenants = (await pages(run, QUERIES.tenants)).map(({ clientKey, baseUrl }) => ({ clientKey, baseUrl }));
  const sites = [...await pages(run, QUERIES.siteDomains), ...(await pages(run, QUERIES.installationDomains)).map((row) => ({ ...row, cloudId: siteOf(row.context) }))]
    .filter(({ clientDomain }) => clientDomain).map(({ installationId, cloudId, clientDomain }) => ({ ...(installationId && { installationId }), cloudId, clientDomain }));
  const diagrams = [];
  for (let i = 0; i < installs.length; i += 50) {
    diagrams.push(...await run(QUERIES.diagrams.sql, [JSON.stringify(installs.slice(i, i + 50).map(({ appId }) => appId))]));
  }
  const views = [];
  for (const list of groups(diagrams, 500)) views.push(...await run(QUERIES.views.sql, [JSON.stringify(list)]));
  return { collectedAt, installs, tenants, sites, diagrams, views };
}
