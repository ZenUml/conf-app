import { createHash } from 'node:crypto';
import { checkSite } from './refusals.mjs';
import { EXCLUDED, TARGETS } from './targets.mjs';

const CLOUD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The only name of a site in the record. */
export const siteHash = (cloudId) => createHash('sha256').update(cloudId).digest('hex');

async function listKeys(store, { prefix, exact }, id) {
  const keys = [];
  let cursor;
  do {
    const page = await store.list({ prefix: prefix(id), cursor });
    keys.push(...(page.keys ?? page.objects).map((item) => item.name ?? item.key));
    cursor = page.cursor;
  } while (cursor);
  return exact ? keys.filter((key) => key === prefix(id)) : keys;
}

const readList = async (store, { key }) => JSON.parse(await store.get(key) ?? '[]');

const idFor = ({ by }, { cloudId, domain }) => (by === 'domain' ? domain : cloudId);

const sum = (rows, column) => rows.reduce((total, row) => total + row[column], 0);

/**
 * `{ counts: { name: count }, excluded: { diagrams, versions, reasons } }`. One statement counts all tables. `excluded`
 * are the diagrams that stay because their ownership is not proven.
 */
async function countAll(env, targets, site) {
  const tables = targets.filter(({ kind }) => kind === 'd1').map(({ name, where }) => `(SELECT count(*) FROM ${name} WHERE ${where}) AS ${name}`);
  const { results: [{ site: _, excluded, ...counts }] } = await env.DB.prepare(`SELECT ?1 || ?2 AS site, ${EXCLUDED} AS excluded, ${tables.join(', ')}`).bind(site.cloudId, site.domain ?? '').all();
  for (const target of targets) {
    const store = env[target.store];
    if (target.kind === 'kv-list') counts[target.name] = (await readList(store, target)).filter(({ cloudId }) => cloudId === site.cloudId).length;
    else if (target.kind !== 'd1') counts[target.name] = (await listKeys(store, target, idFor(target, site))).length;
  }
  const reasons = JSON.parse(excluded);
  const kept = Object.values(reasons);
  return { counts, excluded: { diagrams: sum(kept, 'diagrams'), versions: sum(kept, 'versions'), reasons } };
}

/** Deletes one target in small batches; yields the size of each. A batch is one statement, so it happens or it does not. */
async function* deleteBatches(env, target, site, batchSize) {
  const store = env[target.store];
  const id = idFor(target, site);
  if (target.kind === 'kv-list') {
    const entries = await readList(store, target);
    const kept = entries.filter(({ cloudId }) => cloudId !== id);
    if (kept.length === entries.length) return;
    await store.put(target.key, JSON.stringify(kept));
    yield entries.length - kept.length;
    return;
  }
  if (target.kind !== 'd1') {
    const keys = await listKeys(store, target, id);
    for (let i = 0; i < keys.length; i += batchSize) {
      const batch = keys.slice(i, i + batchSize);
      await Promise.all(batch.map((key) => store.delete(key)));
      yield batch.length;
    }
    return;
  }
  const statement = store.prepare(
    `DELETE FROM ${target.name} WHERE (${target.key}) IN (SELECT ${target.key} FROM ${target.name} WHERE ${target.where} LIMIT ?3) RETURNING 1`,
  ).bind(site.cloudId, site.domain ?? '', batchSize);
  for (;;) {
    const { results } = await statement.all();
    if (results.length === 0) return;
    yield results.length;
  }
}

/**
 * Counts one site's data and, with `execute` and no refusal, deletes it and counts again. An `env` with only `DB`
 * can count, not delete. `record` gets lines that name the site only by a hash, so the log can prove a deletion
 * without keeping the site. Diagrams without proven ownership are in `excluded`; they also count as `remaining`,
 * so the site is not finished while they exist.
 */
export async function deleteSiteData({
  cloudId, env, readInstalls, history, record, now = Date.now(), execute = false, customerRequested = false, batchSize = 50,
}) {
  if (!CLOUD_ID.test(cloudId ?? '')) throw new Error('Give one cloudId (a lower-case UUID). A domain is not enough.');
  const notCounted = TARGETS.filter(({ store }) => !env[store]).map(({ name }) => name);
  if (execute && notCounted.length > 0) throw new Error('A deletion needs access to KV and R2, not only D1.');
  const { refusals, domain, domainDataSkipped } = await checkSite({ cloudId, db: env.DB, readInstalls, history, now, customerRequested });

  const site = { cloudId, domain };
  const targets = TARGETS.filter((target) => env[target.store] && idFor(target, site));
  const { counts, excluded } = await countAll(env, targets, site);
  const deleted = {};
  const result = { refusals, domainDataSkipped, notCounted, counts, excluded, deleted };
  if (!execute || refusals.length > 0) return result;

  const write = (line) => record({ at: new Date(now).toISOString(), site: siteHash(cloudId), ...line });
  write({ event: 'started', customerRequested, domainDataSkipped: Boolean(domainDataSkipped), counts, excluded: { diagrams: excluded.diagrams, versions: excluded.versions } });
  // The tables that identify the site stay until nothing else is left, so the next run still finds it.
  const remaining = {};
  for (const step of [targets.filter(({ identity }) => !identity), targets.filter(({ identity }) => identity)]) {
    for (const target of step) {
      for await (const rows of deleteBatches(env, target, site, batchSize)) {
        deleted[target.name] = (deleted[target.name] ?? 0) + rows;
        write({ event: 'deleted', target: target.name, rows });
      }
    }
    const after = await countAll(env, step, site);
    Object.assign(remaining, after.counts);
    if (after.excluded.diagrams > 0) {
      remaining.CustomContent += after.excluded.diagrams;
      remaining.CustomContentVersion += after.excluded.versions;
    }
    result.excluded = after.excluded;
    if (Object.values(remaining).some((n) => n > 0)) break;
  }
  const left = Object.values(remaining).reduce((sum, n) => sum + n, 0);
  write({ event: left === 0 ? 'completed' : 'incomplete', remaining: left });
  return { ...result, remaining };
}
