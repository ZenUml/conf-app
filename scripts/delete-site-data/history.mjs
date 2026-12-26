/** What the saved install lists say about one site: its domains, and since when all four products are gone. */
import { toClientDomain } from '../../src/lib/clientDomain.ts';

const add = (map, key, value) => map.set(key, (map.get(key) ?? new Set()).add(value));

/**
 * `history` is `{ product: [{ at, complete, rows }] }`. A row has a cloudId, or its installation has one in another
 * list. The other rows (lists saved before 2026-12-24) match a site only by installation or domain.
 */
export function readHistory(history) {
  const owners = new Map();
  for (const { id, cloudId } of Object.values(history).flatMap((lists) => lists.flatMap(({ rows }) => rows))) if (cloudId) owners.set(id, cloudId);
  const domainsOf = new Map();
  const ownersOf = new Map();
  const products = Object.entries(history).map(([product, lists]) => [product, lists.map(({ at, complete, rows }) => {
    const cloudIds = new Set();
    const unowned = [];
    for (const { id, site } of rows) {
      const domain = toClientDomain(site);
      const owner = owners.get(id);
      if (owner) {
        cloudIds.add(owner);
        add(domainsOf, owner, domain);
        add(ownersOf, domain, owner);
      } else unowned.push({ id, domain });
    }
    return { at, complete, cloudIds, unowned };
  })]);

  /** `records` are the site's rows in D1: `{ clientDomain, installationId }`. */
  function site(cloudId, records) {
    const ids = new Set(records.map(({ installationId }) => installationId).filter(Boolean));
    const domains = new Set([...records.filter(({ clientDomain }) => clientDomain).map(({ clientDomain }) => toClientDomain(clientDomain)), ...domainsOf.get(cloudId) ?? []]);
    const known = domains.size > 0;
    for (const { id, domain } of products.flatMap(([, lists]) => lists.flatMap(({ unowned }) => unowned))) if (ids.has(id)) domains.add(domain);
    const isOn = (list) => list.cloudIds.has(cloudId) || list.unowned.some(({ id, domain }) => ids.has(id) || domains.has(domain));

    // The first complete list without the site after it was last seen. A missing or incomplete list proves nothing.
    const gone = products.map(([product, lists]) => {
      const lastSeen = Math.max(0, ...lists.filter(isOn).map(({ at }) => at));
      const absent = lists.filter((list) => list.complete && list.at > lastSeen && (known || list.unowned.length === 0)).map(({ at }) => at);
      return [product, absent.length > 0 ? Math.min(...absent) : null];
    });
    const unproved = gone.filter(([, since]) => since === null).map(([product]) => product);
    return {
      domains,
      sharedDomain: [...domains].some((domain) => [...ownersOf.get(domain) ?? []].some((owner) => owner !== cloudId)),
      listed: domainsOf.has(cloudId),
      unproved,
      goneSince: unproved.length > 0 ? null : Math.max(...gone.map(([, since]) => since)),
    };
  }

  return { site, cloudIds: new Set(owners.values()) };
}
