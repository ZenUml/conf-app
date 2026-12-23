/** Which sites have our apps: now, from the Forge API, and earlier, from the snapshots of the forge-installs skill. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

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

/** `{ product: [{ at, complete, rows }] }`. A snapshot saved before totals were recorded may miss rows: not complete. */
export function readInstallHistory(directory) {
  const files = readdirSync(directory).filter((name) => name.endsWith('.json'));
  return Object.fromEntries(PRODUCTS.map(({ key, appId }) => [key, files
    .filter((name) => name.startsWith(`${key}-`))
    .map((name) => JSON.parse(readFileSync(join(directory, name), 'utf8')))
    .filter((snapshot) => snapshot.read_status === 'ok' && snapshot.app_id === appId)
    .map(({ queried_at: at, total_count: count, rows }) => ({ at: Date.parse(at), complete: count === rows.length, rows }))]));
}
