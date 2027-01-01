/** Compares what the install lists say about uninstalled sites with what D1 says. Reads only; names sites only by a hash. */
import { toClientDomain } from '../../src/lib/clientDomain.ts';
import { dueSites, requireListsOfToday } from './daily.mjs';
import { siteHash } from './delete.mjs';
import { readHistory } from './history.mjs';
import { readInventory } from './inventory.mjs';

/** Each kind of difference, and what it means for a deletion. */
export const KINDS = {
  'only-in-lists': 'The lists had the site, D1 has no identity row. Other tables can still have its data.',
  'only-in-d1': 'D1 has the site, no saved list ever had it. Its uninstall date is unknown.',
  'installed-not-in-d1': 'The site has an app now, but no identity row in D1.',
  'date-unknown': 'No complete list proves since when the site is gone.',
  'installed-after-gone': 'D1 has an installation later than the first list without the site.',
  'date-unreadable': 'D1 has an installation date that nobody can read.',
  'domain-differs': 'D1 has a domain of the site that no list has.',
  'installation-of-another-site': 'D1 and the lists give the same installation to different sites.',
};

function kindsOf({ cloudId, rows, installed, lists, owners, goneSince }) {
  const listed = lists.cloudIds.has(cloudId);
  if (installed) return rows.length === 0 ? ['installed-not-in-d1'] : [];
  const listDomains = lists.site(cloudId, []).domains;
  const domains = rows.map(({ clientDomain }) => clientDomain).filter(Boolean).map(toClientDomain);
  const installations = rows.filter(({ installationId }) => installationId);
  return Object.entries({
    'only-in-lists': listed && rows.length === 0,
    'only-in-d1': !listed && rows.length > 0,
    'date-unknown': goneSince === null,
    'installed-after-gone': goneSince !== null && installations.some(({ installedAt }) => installedAt !== null && installedAt * 1000 > goneSince),
    'date-unreadable': installations.some(({ installedAt }) => installedAt === null),
    'domain-differs': listed && domains.some((domain) => !listDomains.has(domain)),
    'installation-of-another-site': installations.some(({ installationId }) => owners.has(installationId) && owners.get(installationId) !== cloudId),
  }).filter(([, found]) => found).map(([kind]) => kind);
}

const byHash = (sites) => new Map(sites.map(({ cloudId, goneSince }) => [siteHash(cloudId), goneSince]));

/** `{ added, removed, moved }`: hashes that only the second, only the first, or both have, `moved` with another date. */
export function compareSites(before, after) {
  return {
    added: [...after.keys()].filter((site) => !before.has(site)),
    removed: [...before.keys()].filter((site) => !after.has(site)),
    moved: [...after.keys()].filter((site) => before.has(site) && before.get(site) !== after.get(site)),
  };
}

/**
 * `{ status, code, fromLists, withD1, changes, differences }`.
 * - `fromLists` is the offline candidate count; `withD1` adds the D1 rows, as the daily run does; `changes` is between them.
 * - `status` is `unknown` when today's lists or D1 could not be read completely. What was not read is then null, not zero.
 */
export async function reconcile({ db, readInstalls, history, completed = new Map(), now = Date.now(), limits }) {
  const unknown = (code, fromLists = null) => ({ status: 'unknown', code, fromLists, withD1: null, changes: null, differences: null });
  let current;
  try {
    requireListsOfToday(history, now);
    current = await readInstalls();
  } catch {
    return unknown('lists-incomplete');
  }
  const installed = new Set(Object.values(current).flatMap((cloudIds) => [...cloudIds]));
  const lists = readHistory(history);
  const count = (records, proven) => {
    const { due, later, next } = dueSites({ records, lists, installed, proven, completed, now });
    return { due: byHash(due), waiting: byHash(later), nextDue: next };
  };
  const fromLists = count(new Map(), new Set());

  const inventory = await readInventory(db, limits);
  if (inventory.status === 'unknown') return unknown(inventory.code, fromLists);
  const { records, proven, withoutCloudId, pages, rowsRead } = inventory;
  const withD1 = count(records, proven);

  const owners = new Map();
  for (const { id, cloudId } of Object.values(history).flatMap((saved) => saved.flatMap(({ rows }) => rows))) if (cloudId) owners.set(id, cloudId);
  const differences = Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, []]));
  for (const cloudId of new Set([...installed, ...lists.cloudIds, ...records.keys()])) {
    const rows = records.get(cloudId) ?? [];
    const { goneSince } = lists.site(cloudId, rows);
    for (const kind of kindsOf({ cloudId, rows, installed: installed.has(cloudId), lists, owners, goneSince })) differences[kind].push(siteHash(cloudId));
  }
  return {
    status: 'read', code: null, fromLists, withD1, differences,
    changes: { due: compareSites(fromLists.due, withD1.due), waiting: compareSites(fromLists.waiting, withD1.waiting) },
    read: { sites: records.size, withoutCloudId, pages, rowsRead },
  };
}

const day = (at) => (at === null ? 'unknown' : new Date(at).toISOString().slice(0, 10));
const line = (name, { due, waiting, nextDue }) => `${name}: ${due.size} due, ${waiting.size} waiting, next on ${day(nextDue)}.`;

/** Only numbers, so the text can go into an item or a public log. */
export function formatReconcile({ status, code, fromLists, withD1, changes, differences, read }) {
  const lines = [fromLists ? line('From the lists', fromLists) : 'From the lists: UNKNOWN.'];
  if (status === 'unknown') return [...lines, `With D1: UNKNOWN (${code}). Nothing may be concluded, also not zero.`].join('\n');
  lines.push(line('With D1', withD1), `Read ${read.sites} sites in ${read.pages} pages, ${read.rowsRead} rows; ${read.withoutCloudId} rows have no cloudId.`);
  for (const [name, { added, removed, moved }] of Object.entries(changes)) lines.push(`D1 changes ${name}: ${added.length} added, ${removed.length} removed, ${moved.length} other date.`);
  for (const [kind, sites] of Object.entries(differences)) if (sites.length > 0) lines.push(`${kind}: ${sites.length}. ${KINDS[kind]}`);
  return lines.join('\n');
}
