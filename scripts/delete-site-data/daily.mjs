/** The daily run: finds the sites that all four products left 80 days ago and hands each to deleteSiteData. */
import { countWithoutSite, deleteSiteData, siteHash } from './delete.mjs';
import { readHistory } from './history.mjs';
import { DAY, WAIT_DAYS } from './refusals.mjs';

/** More sites than this in one day point to a wrong list, not to customers who left. */
export const DAILY_LIMIT = 10;
/** The lists are saved once a day; an older one is from an earlier day. */
const FRESH = 20 * 3_600_000;

/** `{ site hash: time of its last completed deletion }` from the record. */
export function completedDeletions(lines) {
  return new Map(lines.filter(({ event }) => event === 'completed').map(({ site, at }) => [site, Date.parse(at)]));
}

/** The D1 rows that identify sites, by cloudId. Reads both tables in pages along the primary key. */
async function siteRecords(db) {
  const records = new Map();
  for (const [table, key, installationId] of [['AtlassianInstance', 'cloudId', 'NULL'], ['ForgeInstallation', 'installationId', 'installationId']]) {
    const page = db.prepare(`SELECT ${key} AS k, cloudId, clientDomain, ${installationId} AS installationId FROM ${table} WHERE ${key} > ?1 ORDER BY ${key} LIMIT 500`);
    for (let last = ''; last !== undefined;) {
      const { results } = await page.bind(last).all();
      for (const row of results) if (row.cloudId) records.set(row.cloudId, [...records.get(row.cloudId) ?? [], row]);
      last = results.at(-1)?.k;
    }
  }
  return records;
}

function requireListsOfToday(history, now) {
  const late = Object.entries(history).flatMap(([product, lists]) => {
    const last = Math.max(0, ...lists.filter(({ complete, at }) => complete && at <= now).map(({ at }) => at));
    if (now - last < FRESH) return [];
    return [`${product}: ${last ? `last complete list ${Math.floor((now - last) / DAY)} days ago` : 'no complete list'}`];
  });
  if (late.length > 0) throw new Error(`No complete install list from today. ${late.join('; ')}.`);
}

/**
 * Counts, or with `execute` deletes, every due site. `ok` is true only when a person has nothing left to do.
 * `withoutSite` counts the diagrams that no run can find; it does not change `ok`.
 * Throws before it touches anything when today's lists are not complete.
 */
export async function runDaily({ env, readInstalls, history, completed, record, now = Date.now(), execute = false, expected }) {
  if (expected !== undefined && !execute) throw new Error('--expected needs --execute.');
  requireListsOfToday(history, now);
  const current = await readInstalls();
  const installed = new Set(Object.values(current).flatMap((cloudIds) => [...cloudIds]));

  const records = await siteRecords(env.DB);
  const lists = readHistory(history);
  // The site of old Connect diagrams can be proven after the deletion of all else was completed.
  const { results: proofs } = await env.DB.prepare('SELECT DISTINCT cloudId FROM ConnectSiteProof WHERE revokedAt IS NULL').bind().all();
  const proven = new Set(proofs.map(({ cloudId }) => cloudId));
  const waiting = [...new Set([...records.keys(), ...lists.cloudIds, ...proven])].filter((cloudId) => !installed.has(cloudId))
    .map((cloudId) => ({ cloudId, goneSince: lists.site(cloudId, records.get(cloudId) ?? []).goneSince }))
    .filter(({ cloudId, goneSince }) => proven.has(cloudId) || !(completed.get(siteHash(cloudId)) >= goneSince));
  const isDue = ({ goneSince }) => goneSince !== null && Math.floor((now - goneSince) / DAY) >= WAIT_DAYS;
  const due = waiting.filter(isDue).map(({ cloudId }) => cloudId);
  const later = waiting.filter((site) => !isDue(site));
  const next = later.reduce((first, { goneSince }) => Math.min(first, goneSince ?? Infinity), Infinity);
  const result = { due, waiting: later.length, nextDue: Number.isFinite(next) ? next + WAIT_DAYS * DAY : null, withoutSite: await countWithoutSite(env.DB), sites: [] };

  if (expected !== undefined && due.length !== expected) return { ...result, ok: false, stopped: `${due.length} sites are due, not the expected ${expected}.` };
  if (expected === undefined && due.length > DAILY_LIMIT) return { ...result, ok: false, stopped: `${due.length} sites are due; the limit is ${DAILY_LIMIT}.` };

  for (const cloudId of due) {
    try {
      // Before each deletion the current installs are read again; a count can use the first answer.
      const site = await deleteSiteData({ cloudId, env, history, record, now, execute, readInstalls: execute ? readInstalls : async () => current });
      result.sites.push({ cloudId, ...site });
    } catch (error) {
      result.sites.push({ cloudId, error: error.message });
    }
  }
  const isDone = ({ remaining, byDomain }) => remaining !== undefined && [remaining, ...Object.values(byDomain)].flatMap(Object.values).every((n) => n === 0);
  return { ...result, ok: result.sites.every(isDone) };
}
