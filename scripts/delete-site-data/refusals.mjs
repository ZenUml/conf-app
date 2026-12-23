/** The conditions that stop a deletion. Only the last two give way to a request from the customer. */
import { toClientDomain } from '../../src/lib/clientDomain.ts';

const DAY = 86_400_000;
const WAIT_DAYS = 90;

async function siteRecords(db, cloudId) {
  const { results } = await db.prepare(
    `SELECT clientDomain, NULL AS installationId FROM AtlassianInstance WHERE cloudId = ?1
     UNION ALL SELECT clientDomain, installationId FROM ForgeInstallation WHERE cloudId = ?1`,
  ).bind(cloudId).all();
  return results;
}

async function isShared(db, cloudId, domain) {
  const { results } = await db.prepare(
    `SELECT cloudId FROM AtlassianInstance WHERE clientDomain IN (?2, ?3) AND cloudId <> ?1
     UNION SELECT cloudId FROM ForgeInstallation WHERE clientDomain IN (?2, ?3) AND cloudId <> ?1`,
  ).bind(cloudId, domain, `${domain}.atlassian.net`).all();
  return results.length > 0;
}

/** The first time a complete list shows the site gone after it was last seen, or null when none does. */
function goneSince(snapshots, isSite) {
  const lastSeen = Math.max(0, ...snapshots.filter(({ rows }) => rows.some(isSite)).map(({ at }) => at));
  const absent = snapshots.filter(({ at, complete }) => complete && at > lastSeen).map(({ at }) => at);
  return absent.length > 0 ? Math.min(...absent) : null;
}

export async function findRefusals({ cloudId, db, readInstalls, history, now, customerRequested }) {
  const refusals = [];
  const refuse = (code, message) => refusals.push({ code, message });

  try {
    const installed = Object.entries(await readInstalls()).filter(([, cloudIds]) => cloudIds.has(cloudId)).map(([product]) => product);
    if (installed.length > 0) refuse('still-installed', `The site still has: ${installed.join(', ')}.`);
  } catch (error) {
    refuse('install-list-incomplete', `The current install list is not complete. ${error.message}`);
  }

  const records = await siteRecords(db, cloudId);
  const installationIds = new Set(records.map(({ installationId }) => installationId).filter(Boolean));
  const domains = new Set(records.filter(({ clientDomain }) => clientDomain).map(({ clientDomain }) => toClientDomain(clientDomain)));
  const snapshots = Object.values(history).flat();
  for (const { id, site } of snapshots.flatMap(({ rows }) => rows)) if (domains.has(toClientDomain(site))) installationIds.add(id);
  for (const { id, site } of snapshots.flatMap(({ rows }) => rows)) if (installationIds.has(id)) domains.add(toClientDomain(site));

  if (domains.size === 0) {
    refuse('site-unknown', 'No record links this cloudId to a site.');
    return refusals;
  }
  if (domains.size > 1) refuse('site-renamed', `This cloudId had ${domains.size} domains.`);
  else if (await isShared(db, cloudId, [...domains][0])) refuse('domain-shared', 'Another cloudId has the same domain.');

  if (customerRequested) return refusals;
  const isSite = ({ id, site }) => installationIds.has(id) || domains.has(toClientDomain(site));
  const gone = Object.entries(history).map(([product, list]) => [product, goneSince(list, isSite)]);
  const unproved = gone.filter(([, since]) => since === null).map(([product]) => product);
  if (unproved.length > 0) {
    refuse('uninstall-date-unknown', `No complete install list shows since when the site is gone from: ${unproved.join(', ')}.`);
  } else {
    const days = Math.floor((now - Math.max(...gone.map(([, since]) => since))) / DAY);
    if (days < WAIT_DAYS) refuse('uninstalled-too-recently', `The site is known to be gone for ${days} days; ${WAIT_DAYS} are required.`);
  }
  return refusals;
}
