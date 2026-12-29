/** Reads the evidence for the plan from D1: SELECT only, by key or index, and no title, body or secret. */
import { careful } from './careful.mjs';

// `i` is a list of [appId, cloudId or null] pairs: old rows have no cloudId, those of the first trial have the one it wrote.
const ROWS = 'CustomContent c INDEXED BY idx_custom_content_cloud_id';
const APP = "json_extract(i.value, '$[0]')";
const SITE = "json_extract(i.value, '$[1]')";

/** `first` are the parameters of the first page. INDEXED BY makes a statement fail, not scan, when the index is missing. */
export const QUERIES = {
  installs: { key: 'appId', first: [0], sql: 'SELECT appId, clientKey, clientDomain, addonKey, createdAt FROM AppInstance WHERE appId > ?1 ORDER BY appId LIMIT 200' },
  tenants: { key: 'id', first: [0], sql: 'SELECT id, clientKey, baseUrl FROM ClientInstallation WHERE id > ?1 ORDER BY id LIMIT 200' },
  siteDomains: { key: 'cloudId', first: [''], sql: 'SELECT cloudId, clientDomain FROM AtlassianInstance WHERE cloudId > ?1 ORDER BY cloudId LIMIT 500' },
  // The cloudId column is empty in old rows. Rows that were added by hand have no site in context either: see withListedSites.
  installationDomains: { key: 'installationId', first: [''], sql: 'SELECT installationId, context, clientDomain FROM ForgeInstallation WHERE installationId > ?1 ORDER BY installationId LIMIT 500' },
  // Index entries only.
  diagrams: { first: ['[[7,null]]'], sql: `SELECT ${APP} AS appId, (SELECT count(*) FROM ${ROWS} WHERE c.cloudId IS ${SITE} AND c.appId = ${APP}) AS diagrams FROM json_each(?1) i` },
  // contentId is stored before the body, so SQLite does not read the body. pageId and createdAt are after it: not used.
  views: { first: ['[[7,null]]'], sql: `SELECT c.appId, a.cloudId, count(DISTINCT c.contentId) AS diagrams FROM json_each(?1) i
    CROSS JOIN ${ROWS} CROSS JOIN DiagramAudience a INDEXED BY idx_diagram_audience_content
    WHERE c.cloudId IS ${SITE} AND c.appId = ${APP} AND a.customContentId = c.contentId GROUP BY c.appId, a.cloudId ORDER BY c.appId, a.cloudId` },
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

/** The installations in the record of the first trial, each once: a run that continued after a stop recorded its start again. */
export function startedIn(lines) {
  const started = lines.filter(({ event }) => event === 'started');
  return [...new Map(started.map(({ appId, cloudId, diagrams }) => [`${appId} ${cloudId}`, { appId, cloudId, diagrams }])).values()];
}

/** `trial` is the record of the first trial: the rows with the cloudId that it wrote belong to their installation too. */
export async function collect(db, { trial = [], clock = Date.now, sleep } = {}) {
  const run = careful(db, { pause: 1000, clock, sleep });
  const collectedAt = new Date(clock()).toISOString();
  const installs = await pages(run, QUERIES.installs);
  const tenants = (await pages(run, QUERIES.tenants)).map(({ clientKey, baseUrl }) => ({ clientKey, baseUrl }));
  const sites = [...await pages(run, QUERIES.siteDomains), ...(await pages(run, QUERIES.installationDomains)).map((row) => ({ ...row, cloudId: siteOf(row.context) }))]
    .filter(({ clientDomain }) => clientDomain).map(({ installationId, cloudId, clientDomain }) => ({ ...(installationId && { installationId }), cloudId, clientDomain }));
  const filled = startedIn(trial);
  const pairsOf = (appIds) => JSON.stringify([...appIds.map((appId) => [appId, null]), ...filled.filter(({ appId }) => appIds.includes(appId)).map(({ appId, cloudId }) => [appId, cloudId])]);
  const count = new Map();
  for (let i = 0; i < installs.length; i += 50) {
    const rows = await run(QUERIES.diagrams.sql, [pairsOf(installs.slice(i, i + 50).map(({ appId }) => appId))]);
    for (const { appId, diagrams: n } of rows) count.set(appId, (count.get(appId) ?? 0) + n);
  }
  const diagrams = [...count].map(([appId, n]) => ({ appId, diagrams: n }));
  const views = [];
  for (const list of groups(diagrams, 500)) views.push(...await run(QUERIES.views.sql, [pairsOf(list)]));
  return { collectedAt, installs, tenants, sites, diagrams, views };
}
