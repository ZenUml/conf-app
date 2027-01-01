/**
 * Which site owns the diagrams of each Connect installation (a numeric appId). All diagrams of one appId were saved with
 * one clientKey, and Atlassian never changes the clientKey of a site, so the site is decided once per installation.
 *
 * A domain does not identify a site: it can change hands. The domain must therefore name one single site and one single
 * clientKey in every record we have, and a second, independent record must name the same site: Marketplace has a licence of
 * that site for the same app that started before the first save of the installation.
 * View records are only evidence against a site. They name a diagram by its content ID, which is unique only inside one
 * site, so a site that took over the domain can have views of its own diagrams with the same IDs.
 * Everything else is held back. A wrong site is worse than none, because a later uninstall of it would delete the diagrams.
 */
import { normalizeDomain } from '../find-diagram-owners/plan.mjs';

/** The version of the rule below. Each proof keeps it, so change it together with the rule. */
export const RULE = 'connect-2';
export const CLOUD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}/;

export function requireConnectApp(appId) {
  if (!Number.isInteger(appId) || appId <= 0) throw new Error('The appId of a Connect installation is a positive number.');
}

const hostOf = (url) => { try { return normalizeDomain(new URL(url).hostname); } catch { return null; } };

/** `get(key)` returns the Set of values. */
function index(pairs) {
  const sets = new Map();
  for (const [key, value] of pairs) sets.set(key, (sets.get(key) ?? new Set()).add(value));
  return (key) => sets.get(key) ?? new Set();
}

const isBefore = (start, created) => DATE.test(start ?? '') && DATE.test(created ?? '') && start.slice(0, 10) < created.slice(0, 10);

/**
 * Adds the domains in the Forge install lists to `sites`, and the site of each installation that has none on record, by
 * its installation ID. An ID that the lists give two sites stays without one.
 */
export function withListedSites(sites, listed) {
  const known = listed.filter(({ cloudId, site }) => cloudId && site);
  const siteOfId = index(known.map(({ id, cloudId }) => [id, cloudId]));
  const domains = new Map(known.map(({ cloudId, site }) => [`${cloudId} ${site}`, { cloudId, clientDomain: site }]));
  return [...sites.map((row) => {
    const found = [...siteOfId(row.installationId)];
    return row.cloudId || found.length !== 1 ? row : { ...row, cloudId: found[0] };
  }), ...domains.values()];
}

/**
 * `licences` are rows of the Marketplace licence export, of any app: each also says which site has a domain. The plan keeps
 * the time of each source: `collectedAt` of the database, `licencesAt` and `installListsAt`. `empty` are the installations
 * without diagrams.
 */
export function makePlan({ collectedAt, licencesAt, installListsAt, installs, tenants, sites, diagrams, views }, licences) {
  for (const { appId } of installs) requireConnectApp(appId);
  const hosts = [
    ...installs.map(({ clientKey, clientDomain }) => [clientKey, normalizeDomain(clientDomain)]),
    ...tenants.map(({ clientKey, baseUrl }) => [clientKey, hostOf(baseUrl)]),
  ];
  const names = [...sites, ...licences.filter(({ cloudId }) => cloudId).map(({ cloudId, cloudSiteHostname }) => ({ cloudId, clientDomain: cloudSiteHostname }))]
    .map(({ cloudId, clientDomain }) => [cloudId ?? null, normalizeDomain(clientDomain)]);
  const hostsOfTenant = index(hosts);
  const tenantsOfHost = index(hosts.map(([key, host]) => [host, key]));
  const sitesOfHost = index(names.map(([cloudId, host]) => [host, cloudId]));
  const hostsOfSite = index(names);

  function decide({ appId, clientKey, clientDomain, addonKey, createdAt }) {
    const host = normalizeDomain(clientDomain);
    if (!host || !clientKey) return { reason: 'damaged' };
    if (hostsOfTenant(clientKey).size > 1) return { reason: 'tenant-had-other-domain' };
    if (tenantsOfHost(host).size > 1) return { reason: 'domain-shared' };
    const found = [...sitesOfHost(host)];
    if (found.length === 0) return { reason: 'no-site' };
    if (found.includes(null)) return { reason: 'site-not-recorded' };
    if (!found.every((id) => CLOUD_ID.test(id))) return { reason: 'damaged' };
    if (found.length > 1) return { reason: 'two-sites' };
    const [cloudId] = found;
    if (hostsOfSite(cloudId).size > 1) return { reason: 'site-had-other-domain' };
    if (views.some((row) => row.appId === appId && row.cloudId !== cloudId)) return { reason: 'viewed-at-other-site' };
    const licensed = licences.some((row) => row.cloudId === cloudId && row.addonKey === addonKey && isBefore(row.maintenanceStartDate, createdAt));
    return licensed ? { cloudId, proof: 'license' } : { reason: 'only-domain' };
  }

  const count = new Map(diagrams.map((row) => [row.appId, row.diagrams]));
  const fills = [];
  const held = [];
  const empty = [];
  for (const install of installs.toSorted((a, b) => a.appId - b.appId)) {
    const n = count.get(install.appId) ?? 0;
    if (n === 0) { empty.push(install.appId); continue; }
    const { reason, ...fill } = decide(install);
    if (reason) held.push({ appId: install.appId, reason, diagrams: n });
    else fills.push({ appId: install.appId, diagrams: n, ...fill });
  }
  const total = (rows) => ({ installs: rows.length, diagrams: rows.reduce((sum, row) => sum + row.diagrams, 0) });
  const reasons = [...new Set(held.map(({ reason }) => reason))].toSorted();
  return {
    collectedAt, licencesAt, installListsAt, fills, held, empty,
    totals: { ...total([...fills, ...held]), fill: total(fills), held: Object.fromEntries(reasons.map((reason) => [reason, total(held.filter((row) => row.reason === reason))])) },
  };
}
