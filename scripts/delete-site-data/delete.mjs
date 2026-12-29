import { createHash } from 'node:crypto';
import { checkSite } from './refusals.mjs';
import { BY_DOMAIN, EXCLUDED, EXCLUDED_BACKFILLED, TARGETS, WITHOUT_SITE } from './targets.mjs';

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

/** The key of a target in counts and records. */
const labelOf = ({ name, label = name }) => label;

const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);

/** `{ name: count }` for one cloudId, or for one domain with BY_DOMAIN. One statement counts all tables. */
async function countAll(env, targets, id) {
  const tables = targets.filter(({ kind }) => kind === 'd1').map((target) => `(SELECT count(*) FROM ${target.name} WHERE ${target.where}) AS "${labelOf(target)}"`);
  const { results: [{ id: _, ...counts }] } = await env.DB.prepare(`SELECT ?1 AS id, ${tables.join(', ')}`).bind(id).all();
  for (const target of targets) {
    const store = env[target.store];
    if (target.kind === 'kv-list') counts[target.name] = (await readList(store, target)).filter(({ cloudId }) => cloudId === id).length;
    else if (target.kind !== 'd1') counts[target.name] = (await listKeys(store, target, id)).length;
  }
  return counts;
}

/** `{ diagrams, versions, reasons }`: the diagrams that stay because their ownership is not proven. */
async function countExcluded(db, cloudId, sql) {
  const { results: [{ excluded }] } = await db.prepare(`SELECT ${sql} AS excluded`).bind(cloudId).all();
  const reasons = JSON.parse(excluded);
  const kept = Object.values(reasons);
  return { diagrams: sum(kept.map(({ diagrams }) => diagrams)), versions: sum(kept.map(({ versions }) => versions)), reasons };
}

/**
 * `{ diagrams }`: how many diagrams, of all sites together, no run can find because they have no cloudId and no proof; or `{ error }`.
 * It is information only, so a failure does not stop a run. Call it once per run, not once per site.
 */
export async function countWithoutSite(db) {
  try {
    const { results: [{ diagrams }] } = await db.prepare(WITHOUT_SITE).bind().all();
    return { diagrams };
  } catch (error) {
    return { error: error.message };
  }
}

/** Deletes one target in small batches; yields the size of each. A batch is one statement, so it happens or it does not. */
async function* deleteBatches(env, target, id, batchSize) {
  const store = env[target.store];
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
    `DELETE FROM ${target.name} WHERE (${target.key}) IN (SELECT ${target.key} FROM ${target.name} WHERE ${target.where} LIMIT ?2) RETURNING 1`,
  ).bind(id, batchSize);
  for (;;) {
    const { results } = await statement.all();
    if (results.length === 0) return;
    yield results.length;
  }
}

/**
 * Counts one site's data and, with `execute` and no refusal, deletes it and counts again. An `env` with only `DB`
 * can count, not delete. `record` gets lines that name the site only by a hash, so the log can prove a deletion
 * without keeping the site. Diagrams without proven ownership are in `excluded`,
 * or in `excludedBackfilled` when their site was proven later; they also count as `remaining`,
 * so the site is not finished while they exist. `byDomain` counts what only a domain of the site finds; that is never
 * deleted.
 */
export async function deleteSiteData({
  cloudId, env, readInstalls, history, record, now = Date.now(), execute = false, customerRequested = false, batchSize = 50,
}) {
  if (!CLOUD_ID.test(cloudId ?? '')) throw new Error('Give one cloudId (a lower-case UUID). A domain is not enough.');
  const notCounted = [...TARGETS, ...BY_DOMAIN].filter(({ store }) => !env[store]).map(({ name }) => name);
  if (execute && notCounted.length > 0) throw new Error('A deletion needs access to KV and R2, not only D1.');
  const { refusals, domains } = await checkSite({ cloudId, db: env.DB, readInstalls, history, now, customerRequested });

  const reachable = ({ store }) => env[store];
  const targets = TARGETS.filter(reachable);
  const counts = await countAll(env, targets, cloudId);
  const excluded = await countExcluded(env.DB, cloudId, EXCLUDED);
  const excludedBackfilled = await countExcluded(env.DB, cloudId, EXCLUDED_BACKFILLED);
  const byDomain = {};
  for (const domain of domains) {
    byDomain[domain] = Object.fromEntries(Object.entries(await countAll(env, BY_DOMAIN.filter(reachable), domain)).filter(([, n]) => n > 0));
  }
  const deleted = {};
  const result = { refusals, notCounted, counts, excluded, excludedBackfilled, byDomain, deleted };
  if (!execute || refusals.length > 0) return result;

  const write = (line) => record({ at: new Date(now).toISOString(), site: siteHash(cloudId), ...line });
  const totals = ({ diagrams, versions }) => ({ diagrams, versions });
  write({ event: 'started', customerRequested, counts, excluded: totals(excluded), excludedBackfilled: totals(excludedBackfilled) });
  // The tables that identify the site stay until nothing else is left, so the next run still finds it.
  const remaining = {};
  for (const step of [targets.filter(({ identity }) => !identity), targets.filter(({ identity }) => identity)]) {
    for (const target of step) {
      for await (const rows of deleteBatches(env, target, cloudId, batchSize)) {
        const label = labelOf(target);
        deleted[label] = (deleted[label] ?? 0) + rows;
        write({ event: 'deleted', target: label, rows });
      }
    }
    Object.assign(remaining, await countAll(env, step, cloudId));
    result.excluded = await countExcluded(env.DB, cloudId, EXCLUDED);
    result.excludedBackfilled = await countExcluded(env.DB, cloudId, EXCLUDED_BACKFILLED);
    for (const [kept, suffix] of [[result.excluded, ''], [result.excludedBackfilled, ' (backfilled)']]) {
      if (kept.diagrams === 0) continue;
      remaining[`CustomContent${suffix}`] += kept.diagrams;
      remaining[`CustomContentVersion${suffix}`] += kept.versions;
    }
    if (Object.values(remaining).some((n) => n > 0)) break;
  }
  const left = sum(Object.values(remaining));
  write({ event: left === 0 ? 'completed' : 'incomplete', remaining: left, byDomain: sum(Object.values(byDomain).flatMap(Object.values)) });
  return { ...result, remaining };
}
