/**
 * localStorage key for a marker: `prefix:part:part`, each part URI-encoded,
 * an empty part written as `unknown`. A writer iframe and a reader iframe
 * must build the same bytes, so every marker module uses this one builder.
 */
export function markerKey(prefix: string, ...parts: string[]): string {
  return [prefix, ...parts.map((part) => encodeURIComponent(part || 'unknown'))].join(':')
}
