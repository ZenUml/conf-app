/**
 * Which site owns each diagram without a cloudId. A wrong owner is worse than none: a later uninstall of the wrong
 * site would delete another customer's diagram. Content, page and space IDs are integers that each site counts for
 * itself, and a domain can change hands, so one match proves nothing. An owner needs two independent fields that name
 * the same single site:
 *   1. the content ID with the app in DiagramAudience (Forge), or the domain of the app in AppInstance (Connect);
 *   2. the page.
 * Any evidence for a second site is a conflict. The order of the input never decides.
 */
const CLOUD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CONFLUENCE_ID = /^[1-9]\d*$/;
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const DAY = 86_400_000;

const compare = (a, b) => (a < b ? -1 : Number(a > b));
const byText = (a, b) => compare(JSON.stringify(a), JSON.stringify(b));
const unique = (items) => [...new Map(items.map((item) => [JSON.stringify(item), item])).values()].toSorted(byText);
const keyOf = (...parts) => JSON.stringify(parts);
const isEmpty = (cloudId) => cloudId === null || cloudId === '';

/** Lower case, without one trailing dot; a bare name is a site on atlassian.net. A custom domain stays as it is. Null when damaged. */
export function normalizeDomain(domain) {
  const host = String(domain ?? '').toLowerCase().replace(/\.$/, '');
  const full = host.includes('.') ? host : `${host}.atlassian.net`;
  return HOST.test(full) ? full : null;
}

/** Evidence by the key that a diagram looks it up with. */
function index(entries) {
  const found = new Map();
  for (const [key, { cloudId, ...entry }] of entries) {
    const list = found.get(key) ?? [];
    list.push({ ...entry, cloudId: String(cloudId).toLowerCase() });
    found.set(key, list);
  }
  return (key) => unique(found.get(key) ?? []);
}

/** Whether a row was made after migration 0023. The extra day allows for clocks that differ. */
const newerThan = (backfilledAt) => {
  const from = Date.parse(`${String(backfilledAt).replace(' ', 'T')}Z`) + DAY;
  return ({ createdAt }) => Date.parse(createdAt) > from;
};

/**
 * A filled diagram proves the site of its page only when it was made after migration 0023, which filled cloudIds from
 * the content ID alone. Its space is not used: an applied proposal would then prove other diagrams of the space, so
 * a second run would propose more on the strength of the first.
 */
function pageNeighbours({ diagrams, backfilledAt }) {
  const isNewer = newerThan(backfilledAt);
  return diagrams.filter((diagram) => !isEmpty(diagram.cloudId) && isNewer(diagram))
    .map(({ pageId, cloudId }) => ({ pageId, cloudId, source: 'CustomContent' }));
}

function evidenceFor(input) {
  const audience = index(input.audience.map(({ customContentId: value, forgeAppId, cloudId }) => [
    keyOf(value, forgeAppId), { field: 'content', value, source: 'DiagramAudience', cloudId }]));
  const pages = index([...input.pages, ...pageNeighbours(input)].map(({ pageId: value, source, cloudId }) => [value, { field: 'page', value, source, cloudId }]));
  const sites = index(input.domains.map(({ clientDomain, source, cloudId }) => {
    const value = normalizeDomain(clientDomain);
    return [value, { field: 'domain', value, source, cloudId }];
  }));
  const appDomains = new Map(input.appInstances.map(({ appId, clientDomain }) => [appId, clientDomain]));
  return { audience, pages, sites, appDomains };
}

function decide({ contentId, appId, pageId }, { audience, pages, sites, appDomains }) {
  const answer = (result, reason, evidence = []) => {
    const candidates = [...new Set(evidence.map(({ cloudId }) => cloudId))].toSorted();
    return { result, owner: result === 'owner' ? candidates[0] : null, candidates, reason, evidence };
  };
  const isConnect = typeof appId === 'number';
  if (!CONFLUENCE_ID.test(contentId ?? '')) return answer('invalid', 'The content ID is empty or damaged.');
  if (isConnect ? !(appId > 0) : !CLOUD_ID.test(appId)) return answer('invalid', 'The app ID is damaged.');
  if (pageId && !CONFLUENCE_ID.test(pageId)) return answer('invalid', 'The page ID is damaged.');

  const page = pageId ? pages(pageId) : [];
  let first;
  let missing;
  if (isConnect) {
    const known = appDomains.has(appId);
    const domain = normalizeDomain(appDomains.get(appId));
    if (known && !domain) return answer('invalid', 'The domain in AppInstance is empty or damaged.', page);
    first = known ? sites(domain) : [];
    missing = known ? 'No site is recorded for the domain' : 'AppInstance does not have the app ID';
  } else {
    first = audience(keyOf(contentId, appId));
    missing = 'No recorded view has the content ID and app';
  }

  const evidence = [...first, ...page];
  if (evidence.some(({ cloudId }) => !CLOUD_ID.test(cloudId))) return answer('invalid', 'A cloudId in the evidence is damaged.', evidence);
  const count = new Set(evidence.map(({ cloudId }) => cloudId)).size;
  if (count > 1) return answer('conflict', `The evidence names ${count} sites.`, evidence);
  if (count === 0) return answer('not-found', `${missing}, and nothing names the site of the page.`);
  if (first.length === 0) return answer('not-enough-evidence', `Only the page names a site. ${missing}.`, evidence);
  const field = isConnect ? 'domain' : 'content ID';
  if (page.length === 0) return answer('not-enough-evidence', `Only the ${field} names a site; ${pageId ? 'nothing names the site of the page' : 'the diagram has no page ID'}.`, evidence);
  return answer('owner', `The ${field} and the page name the same site, and nothing names another.`, evidence);
}

/** What the evidence says about a row that has a cloudId, or null when nothing is wrong. The row is never proposed. */
function review({ cloudId }, decision, backfilled) {
  if (!CLOUD_ID.test(cloudId)) return 'cloudId-damaged';
  if (decision.candidates.some((candidate) => candidate !== cloudId)) return 'evidence-disagrees';
  if (backfilled && decision.result !== 'owner' && decision.evidence.some(({ source }) => source === 'DiagramAudience')) return 'backfill-unproven';
  return null;
}

/** One result for each diagram without a cloudId, and apart from them the filled diagrams that need a look. */
export function makePlan(input) {
  const evidence = evidenceFor(input);
  const isNewer = newerThan(input.backfilledAt);
  const results = [];
  const existing = [];
  for (const diagram of input.diagrams) {
    const { contentId, appId, cloudId } = diagram;
    const decision = decide(diagram, evidence);
    if (isEmpty(cloudId)) {
      results.push({ contentId, appId, ...decision });
      continue;
    }
    const finding = review(diagram, decision, !isNewer(diagram));
    if (finding) existing.push({ contentId, appId, cloudId, finding, candidates: decision.candidates, evidence: decision.evidence });
  }
  const count = (result) => results.filter((row) => row.result === result).length;
  const totals = { input: input.diagrams.length, untouched: input.diagrams.length - results.length, withoutCloudId: results.length };
  for (const result of ['owner', 'conflict', 'not-enough-evidence', 'not-found', 'invalid']) totals[result] = count(result);
  return { totals, results: results.toSorted(byText), existing: existing.toSorted(byText) };
}

/** The diagrams whose result or evidence differs between two plans, with the evidence that came or went. */
export function comparePlans(before, after) {
  const rows = (plan) => new Map(plan.results.map((row) => [keyOf(row.contentId, row.appId), row]));
  const [old, now] = [rows(before), rows(after)];
  const short = (row) => (row ? { result: row.result, owner: row.owner } : null);
  const without = (list = [], other = []) => list.filter((entry) => !other.some((item) => byText(item, entry) === 0));
  return [...new Set([...old.keys(), ...now.keys()])].toSorted().flatMap((key) => {
    const [from, to] = [old.get(key), now.get(key)];
    if (from && to && byText(from, to) === 0) return [];
    const { contentId, appId } = to ?? from;
    return [{
      contentId, appId, before: short(from), after: short(to), reason: to?.reason ?? 'The row has a cloudId now, or is gone.',
      added: without(to?.evidence, from?.evidence), removed: without(from?.evidence, to?.evidence),
    }];
  });
}
