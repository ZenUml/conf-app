/**
 * Insert hint for new installs (docs/features/insert-hint.md, "New installs").
 *
 * The first-touch worker (workers/first-touch) writes one KV_FEATURE_FLAGS key
 * per new site it enables; GET /feature-flags?features=INSERT_HINT_AUTO reads
 * it back for the page banner. The key alone never shows the hint: the banner
 * then asks the Forge flag `insert-hint-enabled` with the attribute
 * `insertHintAuto = new-install`, and only a production rule on that attribute
 * passes it. Unselecting that rule (or disabling the flag) pauses every
 * auto-enabled site at once.
 */
export const INSERT_HINT_AUTO_PREFIX = 'insert-hint:site:';
export const INSERT_HINT_AUTO_PRODUCTS = ['lite', 'diagramly'] as const;
export type InsertHintAutoProduct = (typeof INSERT_HINT_AUTO_PRODUCTS)[number];

export interface InsertHintAutoRecord {
  products: InsertHintAutoProduct[];
  /** ISO time the worker enabled the site. */
  enabled_at?: string;
  /** Licence start date (YYYY-MM-DD) that made it a new install. */
  start?: string;
  cloud_id?: string;
  /** Which step of the worker wrote it: a new install, or a Lite licence that became inactive. */
  source?: 'first-touch' | 'uninstall-risk';
}

/** KV key for a site, by Confluence subdomain (`example` of example.atlassian.net). */
export function insertHintAutoKey(subdomain: string): string {
  return INSERT_HINT_AUTO_PREFIX + subdomain.toLowerCase();
}

/** The known products in a stored record; null when the record is missing or malformed. */
export function parseInsertHintAutoProducts(raw: string | null): InsertHintAutoProduct[] | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const products = (value as { products?: unknown }).products;
    if (!Array.isArray(products)) return null;
    return products.filter((p): p is InsertHintAutoProduct =>
      (INSERT_HINT_AUTO_PRODUCTS as readonly unknown[]).includes(p));
  } catch {
    return null;
  }
}
