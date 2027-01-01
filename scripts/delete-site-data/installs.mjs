/** Which sites have our apps: now, from the Forge API, and earlier, from the snapshots of the forge-installs skill. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const API = 'https://api.atlassian.com/graphql';
const REGISTRY = join(import.meta.dirname, '../../.claude/skills/customer-data/products.json');
const PRODUCTS = JSON.parse(readFileSync(REGISTRY, 'utf8')).products
  .filter((product) => product.conf_app).map((product) => ({ key: product.key, appId: product.forge_app_id }));
// `forge install list` drops installationContext, the only field with the cloudId.
const QUERY = `query installs($filter: AppInstallationsByAppFilter!, $after: String) {
  ecosystem { appInstallationsByApp(filter: $filter, first: 100, after: $after) {
    totalCount nodes { id installationContext } pageInfo { hasNextPage endCursor } } } }`;

async function readProduct({ key, appId }, { fetch, email, token }) {
  const ids = new Set();
  const cloudIds = new Set();
  let after = null;
  let total = null;
  do {
    const response = await fetch(API, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`,
        'Content-Type': 'application/json', 'User-Agent': 'forge-install-count',
      },
      body: JSON.stringify({ query: QUERY, variables: { filter: { apps: { ids: [`ari:cloud:ecosystem::app/${appId}`] } }, after } }),
    });
    const page = response.ok ? (await response.json()).data?.ecosystem?.appInstallationsByApp : null;
    if (!page) throw new Error(`${key}: the Forge API gave no install list (HTTP ${response.status})`);
    if (total !== null && page.totalCount !== total) throw new Error(`${key}: the total changed from ${total} to ${page.totalCount} during the read`);
    total = page.totalCount;
    for (const { id, installationContext } of page.nodes) {
      const cloudId = /^ari:cloud:confluence::site\/([0-9a-f-]{36})$/.exec(installationContext ?? '')?.[1];
      if (!cloudId) throw new Error(`${key}: an installation has no Confluence cloudId`);
      ids.add(id);
      cloudIds.add(cloudId);
    }
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);
  if (!total || ids.size !== total) throw new Error(`${key}: ${ids.size} installations listed, totalCount ${total}`);
  return [key, cloudIds];
}

/** `{ product: Set of cloudIds }` over all environments. Throws unless every product's list is complete. */
export async function readCurrentInstalls({ fetch = globalThis.fetch, email, token }) {
  return Object.fromEntries(await Promise.all(PRODUCTS.map((product) => readProduct(product, { fetch, email, token }))));
}

/**
 * Each installation once, and as many as the total. A double row hides a missing one. Each product has installations, so an
 * empty list is a failed read; as a complete one it would prove that every site uninstalled.
 */
const isComplete = ({ total_count: count, rows }) => count > 0 && count === rows.length
  && new Set(rows.map((row) => row?.id).filter((id) => typeof id === 'string' && id.trim())).size === count;

const readList = (path) => JSON.parse((path.endsWith('.gz') ? gunzipSync(readFileSync(path)) : readFileSync(path)).toString('utf8'));

/** `{ product: [{ at, complete, rows }] }`. A snapshot saved before totals were recorded may miss rows: not complete. */
export function readInstallHistory(directory) {
  const files = readdirSync(directory).filter((name) => /\.json(\.gz)?$/.test(name));
  return Object.fromEntries(PRODUCTS.map(({ key, appId }) => [key, files
    .filter((name) => name.startsWith(`${key}-`))
    .map((name) => readList(join(directory, name)))
    .filter((snapshot) => snapshot?.read_status === 'ok' && snapshot.app_id === appId && Array.isArray(snapshot.rows))
    .map((snapshot) => ({ at: Date.parse(snapshot.queried_at), complete: isComplete(snapshot), rows: snapshot.rows.filter((row) => row && typeof row === 'object') }))]));
}
