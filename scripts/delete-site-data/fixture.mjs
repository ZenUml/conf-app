/** A local D1, KV and R2 with synthetic sites. The tests and rehearse.mjs share it; nothing here reaches Cloudflare. */
import { readdirSync, readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { RULE } from '../connect-diagram-sites/plan.mjs';
import { BY_DOMAIN, TARGETS } from './targets.mjs';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const MIGRATIONS = join(import.meta.dirname, '../../functions/migrations');
const DAY = 86_400_000;
const APP = '8ad26115-211f-4216-971b-0540f606303d';

export const NOW = Date.parse('2027-06-01T00:00:00Z');
export const TARGET = '00000000-0000-4000-8000-00000000000a';
export const NEIGHBOUR = '00000000-0000-4000-8000-00000000000b';
const SITES = { [TARGET]: 'example-gone', [NEIGHBOUR]: 'example-installed' };
const ROW_ID = { [TARGET]: 1, [NEIGHBOUR]: 2 };
const PRODUCTS = ['lite', 'full', 'diagramly', 'asyncapi'];
const PLACES = [...TARGETS, ...BY_DOMAIN];
const idOf = (target, cloudId) => (BY_DOMAIN.includes(target) ? SITES[cloudId] : cloudId);
const stores = (kind) => [...new Set(PLACES.filter((t) => t.kind === kind || (kind === 'kv' && t.kind === 'kv-list')).map((t) => t.store))];
const installationOf = (cloudId) => `installation-${SITES[cloudId]}`;

const migrated = new DatabaseSync(':memory:');
for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).toSorted()) {
  migrated.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
}
// Not a migration yet: see docs/ops/connect-diagram-sites.md. Remove this line when the file moves to functions/migrations.
migrated.exec(readFileSync(join(import.meta.dirname, '../connect-diagram-sites/connect-site-proof.sql'), 'utf8'));

/** Every object the migrations leave behind, in creation order. */
export function migratedSchema() {
  return migrated.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
}

export async function openLocal() {
  const configPath = join(mkdtempSync(join(tmpdir(), 'delete-site-data-')), 'wrangler.json');
  writeFileSync(configPath, JSON.stringify({
    name: 'delete-site-data-local', compatibility_date: '2025-01-01',
    d1_databases: [{ binding: 'DB', database_name: 'local', database_id: 'local' }],
    kv_namespaces: stores('kv').map((binding) => ({ binding, id: binding.toLowerCase() })),
    r2_buckets: stores('r2').map((binding) => ({ binding, bucket_name: binding.toLowerCase().replaceAll('_', '-') })),
  }));
  const { env, dispose } = await getPlatformProxy({ configPath, persist: false });
  await env.DB.batch(migratedSchema().map(({ sql }) => env.DB.prepare(sql)));
  return { env, dispose };
}

/**
 * The same stores inside this process, new on every call: the migrated schema in SQLite, KV and R2 as maps. Use it to
 * test which sites a run picks. Whether a statement works on D1 is for `openLocal`, where each one is a request.
 */
export function openMemory() {
  const db = new DatabaseSync(':memory:');
  for (const { sql } of migratedSchema()) db.exec(sql);
  const prepare = (sql, values = []) => {
    const all = async () => ({ results: db.prepare(sql).all(...values) });
    return { bind: (...given) => prepare(sql, given), all, run: all, first: async () => (await all()).results[0] ?? null };
  };
  const batch = async (statements) => {
    db.exec('BEGIN');
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.all());
      db.exec('COMMIT');
      return results;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  const store = (page) => {
    const items = new Map();
    return {
      list: async ({ prefix = '' } = {}) => page([...items.keys()].filter((key) => key.startsWith(prefix)).toSorted()),
      get: async (key) => items.get(key) ?? null,
      put: async (key, value) => { items.set(key, value); },
      delete: async (key) => { items.delete(key); },
    };
  };
  return {
    DB: { prepare, batch },
    ...Object.fromEntries(stores('kv').map((name) => [name, store((keys) => ({ keys: keys.map((key) => ({ name: key })) }))])),
    ...Object.fromEntries(stores('r2').map((name) => [name, store((keys) => ({ objects: keys.map((key) => ({ key })) }))])),
  };
}

/** Columns with a CHECK, a foreign key or a meaning; every other required column gets a filler value. */
const VALUES = {
  ArchitectureTokenOccurrence: { declKind: 'actor' },
  CsatConversation: { score: 3, product: 'lite', status: 'open' },
  CsatFollowup: { score: 3, product: 'lite', status: 'expired' },
  CsatMessage: { author: 'user' },
  ExtensionAction: { action: 'initial', status: 'applied' },
  FullscreenRecoveryRequest: { feature: 'fullscreen' },
  FullscreenRecoveryMailOutbox: { state: 'queued' },
  FullscreenRecoverySupportAction: { action: 'extend' },
  MacroDashboardEvent: { event: 'macro_viewed', product: 'lite' },
  MacroDashboardCoverageInterval: { product: 'lite', completeFrom: '2027-01-01T00:00:00.000Z', completeUntil: '2027-01-02T00:00:00.000Z' },
  title_draft: { status: 'pending' },
};

export function insert(db, table, given) {
  const columns = migrated.prepare(`SELECT name, type, "notnull" AS required, dflt_value, pk FROM pragma_table_info('${table}')`).all();
  const row = { ...VALUES[table], ...given };
  const composite = columns.filter(({ pk }) => pk).length > 1;
  for (const { name, type, required, dflt_value: fallback, pk } of columns) {
    if (name in row || (!pk && (fallback !== null || !required))) continue;
    if (type === 'INTEGER' && pk && !composite) continue;
    row[name] = type === 'INTEGER' || type === 'REAL' ? 1 : `${name}-${given.seed}`;
  }
  delete row.seed;
  const names = Object.keys(row);
  return db.prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).bind(...Object.values(row));
}

function siteRows(env, cloudId, diagrams) {
  const site = SITES[cloudId];
  const appId = APP;
  const rows = [];
  const add = (table, given = {}) => rows.push(insert(env.DB, table, { seed: `${site}-1`, ...given }));
  const createdAt = '2026-12-25T00:00:00.000Z';
  add('AtlassianInstance', { cloudId, clientDomain: `${site}.atlassian.net` });
  add('ForgeInstallation', { installationId: installationOf(cloudId), cloudId, clientDomain: site, appId, createdAt });
  for (let i = 0; i < diagrams; i++) {
    const contentId = `${site}-diagram-${i}`;
    add('CustomContent', { cloudId, savedCloudId: cloudId, appId, contentId, createdAt, body: 'synthetic diagram' });
    // The first version is from a release that did not save the site of a version yet.
    add('CustomContentVersion', { appId, contentId, createdAt, versionNumber: 1, body: 'synthetic diagram' });
    add('CustomContentVersion', { savedCloudId: cloudId, appId, contentId, createdAt, versionNumber: 2, body: 'synthetic diagram' });
    add('DiagramAudience', { cloudId, forgeAppId: appId, customContentId: contentId, viewDays: 1 });
  }
  const id = ROW_ID[cloudId];
  // An old Connect diagram: its row names no site, the proof of its installation does.
  const old = { appId: 100 + id, contentId: `${site}-connect`, createdAt: '2025-08-01T00:00:00.000Z', body: 'synthetic diagram' };
  add('CustomContent', { ...old, cloudId: null });
  add('CustomContentVersion', { ...old, versionNumber: 1 });
  add('CustomContentVersion', { ...old, versionNumber: 2, createdAt: '2025-09-01T00:00:00.000Z' });
  add('ConnectSiteProof', { appId: old.appId, cloudId, diagrams: 1, rule: RULE, reviewedAt: new Date().toISOString() });
  add('CsatConversation', { cloudId, id });
  add('CsatMessage', { conversationId: id });
  add('FullscreenRecoveryRequest', { cloudId, id: `request-${id}` });
  add('FullscreenRecoveryMailOutbox', { id: `mail-${id}`, requestId: `request-${id}` });
  add('FullscreenRecoveryMailWebhookReceipt', { outboxId: `mail-${id}` });
  add('FullscreenRecoverySupportAction', { requestId: `request-${id}` });
  add('SiteUsageSnapshot', { cloudId, id });
  add('SiteUsageSnapshotSpace', { snapshotId: id });
  const seeded = new Set(['ConnectSiteProof', 'AtlassianInstance', 'ForgeInstallation', 'CustomContent', 'DiagramAudience', 'CsatConversation', 'FullscreenRecoveryRequest', 'SiteUsageSnapshot']);
  for (const target of PLACES) {
    const { kind, name, where } = target;
    if (kind !== 'd1' || seeded.has(name)) continue;
    if (BY_DOMAIN.includes(target)) add(name, { clientDomain: site });
    else if (/^cloud_?id = \?1$/i.test(where)) add(name, { [where.split(' ')[0]]: cloudId });
  }
  return rows;
}

/** Empties the local stores, then adds the target (three diagrams), its neighbour (two) and rows no site owns. */
export async function seed(env) {
  const { results: tables } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY rowid DESC").all();
  await env.DB.batch([
    env.DB.prepare('PRAGMA defer_foreign_keys = true'),
    ...tables.map(({ name }) => env.DB.prepare(`DELETE FROM ${name}`)),
  ]);
  for (const store of [...stores('kv'), ...stores('r2')]) {
    const page = await env[store].list();
    await Promise.all((page.keys ?? page.objects).map((item) => env[store].delete(item.name ?? item.key)));
  }
  await env.DB.batch([
    insert(env.DB, 'ForgeApp', { appId: APP, seed: 1 }),
    insert(env.DB, 'MacroDashboardFirstIngest', { product: 'lite', seed: 1 }),
    ...siteRows(env, TARGET, 3),
    ...siteRows(env, NEIGHBOUR, 2),
    insert(env.DB, 'CustomContent', { cloudId: null, appId: APP, contentId: 'unattributed', seed: 'unattributed' }),
  ]);
  await Promise.all(PLACES.filter((t) => t.kind === 'kv' || t.kind === 'r2').flatMap((target) => [TARGET, NEIGHBOUR]
    .map((cloudId) => env[target.store].put(`${target.prefix(idOf(target, cloudId))}${target.exact ? '' : 'synthetic'}`, 'synthetic'))));
  // A domain that starts with the target's domain belongs to another site.
  await env.KV_FEATURE_FLAGS.put('insert-hint:site:example-gone-too', 'synthetic');
  await env.SPACE_LICENSE_KV.put('license-index', JSON.stringify([TARGET, NEIGHBOUR].map((cloudId) => ({ cloudId, spaceKey: 'SPACE' }))));
}

/** The current installs: the neighbour has every product, the target has none. */
export const currentInstalls = () => Object.fromEntries(PRODUCTS.map((product) => [product, new Set([NEIGHBOUR])]));

const row = (cloudId, site = SITES[cloudId]) => ({ id: installationOf(cloudId), environment: 'production', site: `${site}.atlassian.net`, cloudId });

/** Complete snapshots: the target is last seen 101 days ago and absent from 100 days ago. */
export const installHistory = (absentDays = 100) => Object.fromEntries(PRODUCTS.map((product) => [product, [
  { at: NOW - (absentDays + 1) * DAY, complete: true, rows: [row(TARGET), row(NEIGHBOUR)] },
  { at: NOW - absentDays * DAY, complete: true, rows: [row(NEIGHBOUR)] },
]]));

/** One complete list per day, today included. `installed(product, daysAgo)` says when the target was on the lists. */
export const dailyHistory = (installed, others = () => []) => Object.fromEntries(PRODUCTS.map((product) => [product,
  Array.from({ length: 121 }, (_, i) => 120 - i).map((daysAgo) => ({
    at: NOW - daysAgo * DAY, daysAgo, complete: true, rows: [row(NEIGHBOUR), ...(installed(product, daysAgo) ? [row(TARGET)] : []), ...others(daysAgo)],
  }))]));

/** Every row and object by table and store. With `cloudId`, without what a deletion of that site must remove. */
export async function everything(env, cloudId) {
  const site = SITES[cloudId];
  const id = ROW_ID[cloudId];
  const mine = (item) => cloudId && (Object.values(item).some((value) => typeof value === 'string' && (value.includes(cloudId) || value.includes(site) || value === `request-${id}` || value === `mail-${id}`))
    || item.conversationId === id || item.snapshotId === id);
  const all = {};
  const { results: tables } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all();
  const rows = await env.DB.batch(tables.map(({ name }) => env.DB.prepare(`SELECT * FROM ${name}`)));
  tables.forEach(({ name }, i) => { all[name] = rows[i].results.filter((item) => BY_DOMAIN.some((target) => target.name === name) || !mine(item)); });
  for (const store of [...stores('kv'), ...stores('r2')]) {
    const page = await env[store].list();
    all[store] = (page.keys ?? page.objects).map((item) => item.name ?? item.key)
      .filter((key) => !cloudId || !key.includes(cloudId));
  }
  all.licenseIndex = JSON.parse(await env.SPACE_LICENSE_KV.get('license-index')).filter((entry) => entry.cloudId !== cloudId);
  return all;
}
