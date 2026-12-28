/** Synthetic sites and diagrams from a seed, and the answer key. The planner gets the database only, never the key. */
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const MIGRATIONS = join(import.meta.dirname, '../../functions/migrations');

export const LITE = '10000000-0000-4000-8000-000000000001';
export const FULL = '10000000-0000-4000-8000-000000000002';
export const BACKFILLED_AT = '2026-08-28 12:00:00';
const BEFORE_BACKFILL = '2026-01-01T00:00:00.000Z';
const AFTER_BACKFILL = '2026-10-01T00:00:00.000Z';

/** The cloudId of synthetic site number `n`. */
export const site = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** `example-a` … `example-z`, `example-aa` … */
export const siteName = (n) => `example-${n > 26 ? String.fromCharCode(96 + Math.floor((n - 1) / 26)) : ''}${String.fromCharCode(97 + (n - 1) % 26)}`;

/** The schema all migrations leave behind, and the table in which wrangler records them. */
export function createSchema(db) {
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).toSorted()) {
    db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
  }
  db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)');
  db.prepare('INSERT INTO d1_migrations (name, applied_at) VALUES (?, ?)').run('0023_backfill_custom_content_cloud_id.sql', BACKFILLED_AT);
}

const DEFAULTS = {
  CustomContent: { type: 'synthetic', latestVersionNumber: 1, body: 'synthetic diagram', createdAt: BEFORE_BACKFILL, spaceId: '1', pageId: '', status: 'current', cloudId: null },
  DiagramAudience: { accountId: 'viewer-1', firstViewedAt: AFTER_BACKFILL, lastViewedAt: AFTER_BACKFILL },
  AppInstance: { clientKey: 'synthetic', addonKey: 'synthetic' },
  AtlassianInstance: {},
  ForgeInstallation: { context: 'synthetic', installerAccountId: 'synthetic', appId: LITE, environmentId: 'synthetic', permissions: '[]' },
  title_draft: { forge_app_id: LITE, title: 'synthetic', title_hash: 'synthetic', status: 'pending', requested_at: 1 },
  PreparedDiagram: { appId: LITE, diagramType: 'mermaid', diagramSource: 'synthetic', curatedAt: AFTER_BACKFILL },
};

/** Inserts `[table, values]` pairs. */
export function insertAll(db, rows) {
  db.exec("INSERT OR IGNORE INTO ForgeApp (appId, name, ownerAccountId, version) VALUES ('" + LITE + "', 'synthetic', 'synthetic', '1')");
  for (const [table, values] of rows) {
    const row = { ...DEFAULTS[table], ...values };
    const names = Object.keys(row);
    db.prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...Object.values(row));
  }
}

export function createDatabase(file, rows) {
  const db = new DatabaseSync(file);
  createSchema(db);
  insertAll(db, rows);
  return db;
}

/** Shorthand for the evidence rows. */
export const viewed = (n, contentId, forgeAppId = LITE, more = {}) => ['DiagramAudience', { cloudId: site(n), forgeAppId, customContentId: contentId, ...more }];
export const pageOf = (n, pageId, table = 'title_draft') => (table === 'title_draft'
  ? ['title_draft', { cloud_id: site(n), page_id: pageId }] : ['PreparedDiagram', { cloudId: site(n), pageId }]);
export const diagram = (contentId, appId, more = {}) => ['CustomContent', { contentId, appId, ...more }];
export const connectApp = (appId, clientDomain) => ['AppInstance', { appId, clientDomain }];
export const domainOf = (n, clientDomain) => ['AtlassianInstance', { cloudId: site(n), clientDomain }];
export const oldDomainOf = (n, clientDomain) => ['ForgeInstallation', { installationId: `installation-${n}-${clientDomain}`, cloudId: site(n), clientDomain }];

export function random(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled(items, next) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Each scenario adds the diagrams of site `a` and the evidence for them. `b` is another site. It returns
 * `[contentId, appId, expected result]` for each diagram; the true owner is `a` unless a fourth value names another.
 */
const SCENARIOS = {
  'viewed, and a title draft for the page': ({ a, id, page, add }) => {
    add(diagram(id, LITE, { pageId: page }), viewed(a, id), pageOf(a, page));
    return [[id, LITE, 'owner']];
  },
  'viewed, and a later diagram on the page': ({ a, id, page, newId, add }) => {
    const later = newId();
    add(diagram(id, FULL, { pageId: page }), viewed(a, id, FULL), diagram(later, LITE, { pageId: page, cloudId: site(a), createdAt: AFTER_BACKFILL }));
    return [[id, FULL, 'owner'], [later, LITE, 'untouched']];
  },
  'viewed by three people, and two sources for the page': ({ a, id, page, add }) => {
    add(diagram(id, LITE, { pageId: page }), ...[1, 2, 3].map((n) => viewed(a, id, LITE, { accountId: `viewer-${n}` })), pageOf(a, page), pageOf(a, page, 'PreparedDiagram'));
    return [[id, LITE, 'owner']];
  },
  'Connect: domain and page': ({ a, id, page, app, pick, add }) => {
    const name = siteName(a);
    add(domainOf(a, `${name}.atlassian.net`), connectApp(app, pick([name, `${name}.atlassian.net`, `${name.toUpperCase()}.Atlassian.NET`, `${name}.atlassian.net.`])),
      diagram(id, app, { pageId: page }), pageOf(a, page));
    return [[id, app, 'owner']];
  },
  'Connect: custom domain and page': ({ a, id, page, app, add }) => {
    add(domainOf(a, `wiki.${siteName(a)}.example`), connectApp(app, `Wiki.${siteName(a)}.example.`), diagram(id, app, { pageId: page }), pageOf(a, page));
    return [[id, app, 'owner']];
  },
  'Connect: renamed site with a record of the old domain, and page': ({ a, id, page, app, add }) => {
    add(domainOf(a, `${siteName(a)}-new.atlassian.net`), oldDomainOf(a, `${siteName(a)}.atlassian.net`), connectApp(app, siteName(a)), diagram(id, app, { pageId: page }), pageOf(a, page));
    return [[id, app, 'owner']];
  },
  'same content ID under two apps on two sites': ({ a, b, id, page, page2, add }) => {
    add(diagram(id, LITE, { pageId: page }), viewed(a, id), pageOf(a, page), diagram(id, FULL, { pageId: page2 }), viewed(b, id, FULL), pageOf(b, page2));
    return [[id, LITE, 'owner'], [id, FULL, 'owner', b]];
  },
  'viewed only': ({ a, id, page, add }) => {
    add(diagram(id, LITE, { pageId: page }), viewed(a, id));
    return [[id, LITE, 'not-enough-evidence']];
  },
  'viewed, but the diagram has no page': ({ a, id, add }) => {
    add(diagram(id, LITE), viewed(a, id));
    return [[id, LITE, 'not-enough-evidence']];
  },
  'the only view is of another site with the same content ID': ({ b, id, page, add }) => {
    add(diagram(id, LITE, { pageId: page }), viewed(b, id));
    return [[id, LITE, 'not-enough-evidence']];
  },
  'page known, never viewed': ({ a, id, page, add }) => {
    add(diagram(id, LITE, { pageId: page }), pageOf(a, page));
    return [[id, LITE, 'not-enough-evidence']];
  },
  'viewed, and a page neighbour that the backfill may have filled': ({ a, id, page, newId, add }) => {
    const older = newId();
    add(diagram(id, LITE, { pageId: page }), viewed(a, id), diagram(older, LITE, { pageId: page, cloudId: site(a) }));
    return [[id, LITE, 'not-enough-evidence'], [older, LITE, 'untouched']];
  },
  'Connect: the domain now belongs to another site, without a record': ({ a, b, id, page, app, add }) => {
    add(domainOf(b, `${siteName(a)}.atlassian.net`), connectApp(app, siteName(a)), diagram(id, app, { pageId: page }));
    return [[id, app, 'not-enough-evidence']];
  },
  'another site viewed the same content ID, own page known': ({ a, b, id, page, add }) => {
    add(diagram(id, LITE, { pageId: page }), viewed(b, id), pageOf(a, page));
    return [[id, LITE, 'conflict']];
  },
  'two sites viewed the same content ID': ({ a, b, id, page, add }) => {
    add(diagram(id, LITE, { pageId: page }), viewed(a, id), viewed(b, id), pageOf(a, page));
    return [[id, LITE, 'conflict']];
  },
  'Connect: domain recorded for two sites': ({ a, b, id, page, app, add }) => {
    add(oldDomainOf(a, siteName(a)), domainOf(b, `${siteName(a)}.atlassian.net`), connectApp(app, siteName(a)), diagram(id, app, { pageId: page }), pageOf(a, page));
    return [[id, app, 'conflict']];
  },
  'no evidence': ({ id, page, add }) => {
    add(diagram(id, FULL, { pageId: page }));
    return [[id, FULL, 'not-found']];
  },
  'Connect: no AppInstance': ({ id, app, add }) => {
    add(diagram(id, app));
    return [[id, app, 'not-found']];
  },
  'Connect: damaged domain': ({ id, page, app, pick, add }) => {
    add(connectApp(app, pick(['', ' ', 'https://', 'example a', '..'])), diagram(id, app, { pageId: page }));
    return [[id, app, 'invalid']];
  },
  'damaged content ID': ({ a, id, page, pick, add }) => {
    const damaged = `${pick(['undefined', 'null', 'x'])}-${id}`;
    add(diagram(damaged, LITE, { pageId: page }), viewed(a, damaged), pageOf(a, page));
    return [[damaged, LITE, 'invalid']];
  },
  'damaged cloudId in the views': ({ a, id, page, add }) => {
    add(diagram(id, LITE, { pageId: page }), viewed(a, id), ['DiagramAudience', { cloudId: 'undefined', forgeAppId: LITE, customContentId: id }], pageOf(a, page));
    return [[id, LITE, 'invalid']];
  },
  'filled, and the evidence agrees': ({ a, id, page, add }) => {
    add(diagram(id, LITE, { pageId: page, cloudId: site(a) }), viewed(a, id), pageOf(a, page));
    return [[id, LITE, 'untouched']];
  },
  'filled with the site of another diagram that has the same content ID': ({ a, b, id, page, add }) => {
    add(diagram(id, LITE, { pageId: page, cloudId: site(b) }), viewed(b, id), pageOf(a, page));
    return [[id, LITE, 'untouched']];
  },
};

/** `rows` for the database and `key`: true owner, expected result and scenario for each diagram. */
export function generate(seed, atLeast = 200) {
  const next = random(seed);
  const pick = (items) => items[Math.floor(next() * items.length)];
  const rows = [];
  const key = new Map();
  let lastId = 65536;
  let lastSite = 0;
  let lastApp = 0;
  const newId = () => String(lastId += 1 + Math.floor(next() * 50));
  while (key.size < atLeast) {
    for (const [scenario, build] of Object.entries(SCENARIOS)) {
      // Forge scenarios share a few sites; a Connect scenario needs a domain of its own.
      const own = scenario.startsWith('Connect');
      const a = own ? 8 + (lastSite += 1) : 1 + Math.floor(next() * 4);
      const b = own ? 8 + (lastSite += 1) : 5 + Math.floor(next() * 4);
      const cases = build({ a, b, id: newId(), page: newId(), page2: newId(), app: lastApp += 1, newId, pick, add: (...items) => rows.push(...items) });
      for (const [contentId, appId, result, owner = a] of cases) key.set(`${contentId}/${appId}`, { owner: site(owner), result, scenario });
    }
  }
  return { rows, key };
}
