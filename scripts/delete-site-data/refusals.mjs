/** The conditions that stop a deletion. */
import { readHistory } from './history.mjs';

export const DAY = 86_400_000;
/** The policy promises deletion within 90 days. The other 10 are for lists that came late and runs that failed. */
export const WAIT_DAYS = 80;

async function siteRecords(db, cloudId) {
  const { results } = await db.prepare(
    `SELECT clientDomain, NULL AS installationId FROM AtlassianInstance WHERE cloudId = ?1
     UNION ALL SELECT clientDomain, installationId FROM ForgeInstallation WHERE cloudId = ?1`,
  ).bind(cloudId).all();
  return results;
}

/** The time of the last installation or saved diagram version in D1, or 0. */
async function lastActivity(db, cloudId) {
  const { results } = await db.prepare(
    `SELECT max(unixepoch(createdAt)) AS at FROM ForgeInstallation WHERE cloudId = ?1
     UNION ALL SELECT max(unixepoch(createdAt)) FROM CustomContent WHERE cloudId = ?1
     UNION ALL SELECT max(unixepoch(createdAt)) FROM CustomContentVersion WHERE (contentId, appId) IN (SELECT contentId, appId FROM CustomContent WHERE cloudId = ?1)`,
  ).bind(cloudId).all();
  return Math.max(...results.map(({ at }) => (at ?? 0) * 1000));
}

/**
 * The first trial of scripts/connect-diagram-sites wrote the cloudId of a few old Connect diagrams; no save did. Until they
 * are converted, a deletion would take the records that prove their site and leave the diagrams.
 */
async function hasTrialRows(db, cloudId) {
  const { results } = await db.prepare(
    "SELECT 1 FROM CustomContent INDEXED BY idx_custom_content_cloud_id WHERE cloudId = ?1 AND typeof(appId) = 'integer' AND savedCloudId IS NULL LIMIT 1",
  ).bind(cloudId).all();
  return results.length > 0;
}

const date = (at) => new Date(at).toISOString().slice(0, 10);

/** `{ refusals, domains }`: why the site must stay, and each domain it had. */
export async function checkSite({ cloudId, db, readInstalls, history, now, customerRequested }) {
  const refusals = [];
  const refuse = (code, message) => refusals.push({ code, message });

  try {
    const installed = Object.entries(await readInstalls()).filter(([, cloudIds]) => cloudIds.has(cloudId)).map(([product]) => product);
    if (installed.length > 0) refuse('still-installed', `The site still has: ${installed.join(', ')}.`);
  } catch (error) {
    refuse('install-list-incomplete', `The current install list is not complete. ${error.message}`);
  }

  const records = await siteRecords(db, cloudId);
  const { domains, listed, unproved, goneSince } = readHistory(history).site(cloudId, records);
  if (records.length === 0 && !listed) {
    refuse('site-unknown', 'No record or install list has this cloudId.');
    return { refusals, domains };
  }

  if (await hasTrialRows(db, cloudId)) refuse('connect-trial-not-converted', 'Old Connect diagrams still have the cloudId that the first trial wrote. Convert them first: see docs/ops/connect-diagram-sites.md.');

  if (!customerRequested) {
    if (unproved.length > 0) {
      refuse('uninstall-date-unknown', `No complete install list shows since when the site is gone from: ${unproved.join(', ')}.`);
    } else {
      const days = Math.floor((now - goneSince) / DAY);
      if (days < WAIT_DAYS) refuse('uninstalled-too-recently', `The site is known to be gone for ${days} days; ${WAIT_DAYS} are required.`);
      const active = await lastActivity(db, cloudId);
      if (active > goneSince) refuse('active-after-uninstall', `The site is gone from the lists since ${date(goneSince)}, but D1 has an installation or a saved diagram from ${date(active)}.`);
    }
  }

  return { refusals, domains };
}
