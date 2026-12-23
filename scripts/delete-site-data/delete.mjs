import { createHash } from 'node:crypto';
import { findRefusals } from './refusals.mjs';
import { TARGETS } from './targets.mjs';

const CLOUD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function listKeys(store, prefix) {
  const keys = [];
  let cursor;
  do {
    const page = await store.list({ prefix, cursor });
    keys.push(...(page.keys ?? page.objects).map((item) => item.name ?? item.key));
    cursor = page.cursor;
  } while (cursor);
  return keys;
}

async function count(env, target, cloudId) {
  if (target.kind !== 'd1') return (await listKeys(env[target.store], target.prefix(cloudId))).length;
  const { results } = await env.DB.prepare(`SELECT count(*) AS n FROM ${target.name} WHERE ${target.where}`).bind(cloudId).all();
  return results[0].n;
}

async function countAll(env, cloudId) {
  const counts = {};
  for (const target of TARGETS) counts[target.name] = await count(env, target, cloudId);
  return counts;
}

/** Deletes one target in small batches; yields the size of each. A batch is one statement, so it happens or it does not. */
async function* deleteBatches(env, target, cloudId, batchSize) {
  if (target.kind !== 'd1') {
    const keys = await listKeys(env[target.store], target.prefix(cloudId));
    for (let i = 0; i < keys.length; i += batchSize) {
      const batch = keys.slice(i, i + batchSize);
      await Promise.all(batch.map((key) => env[target.store].delete(key)));
      yield batch.length;
    }
    return;
  }
  const statement = env.DB.prepare(
    `DELETE FROM ${target.name} WHERE (${target.key}) IN (SELECT ${target.key} FROM ${target.name} WHERE ${target.where} LIMIT ?2) RETURNING 1`,
  ).bind(cloudId, batchSize);
  for (;;) {
    const { results } = await statement.all();
    if (results.length === 0) return;
    yield results.length;
  }
}

/**
 * Counts one site's data and, with `execute` and no refusal, deletes it and counts again.
 * `record` gets lines that name the site only by a hash, so the log can prove a deletion without keeping the site.
 */
export async function deleteSiteData({
  cloudId, env, readInstalls, history, record, now = Date.now(), execute = false, customerRequested = false, batchSize = 50,
}) {
  if (!CLOUD_ID.test(cloudId ?? '')) throw new Error('Give one cloudId (a lower-case UUID). A domain is not enough.');
  const refusals = await findRefusals({ cloudId, db: env.DB, readInstalls, history, now, customerRequested });
  const counts = await countAll(env, cloudId);
  const deleted = {};
  if (!execute || refusals.length > 0) return { refusals, counts, deleted };

  const site = createHash('sha256').update(cloudId).digest('hex');
  const write = (line) => record({ at: new Date().toISOString(), site, ...line });
  write({ event: 'started', customerRequested, counts });
  for (const target of TARGETS) {
    for await (const rows of deleteBatches(env, target, cloudId, batchSize)) {
      deleted[target.name] = (deleted[target.name] ?? 0) + rows;
      write({ event: 'deleted', target: target.name, rows });
    }
  }
  const remaining = await countAll(env, cloudId);
  const left = Object.values(remaining).reduce((sum, n) => sum + n, 0);
  write({ event: left === 0 ? 'completed' : 'incomplete', remaining: left });
  return { refusals, counts, deleted, remaining };
}
