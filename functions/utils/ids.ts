/**
 * The one rule per identifier kind for backend handlers (#990). Each handler
 * keeps its own failure response; only the test moves here.
 */

/**
 * A Confluence content or page id: decimal digits only. Confluence ids are
 * 64-bit integers (at most 19 digits); 20 leaves one digit of headroom.
 */
export const CONFLUENCE_ID_RE = /^\d{1,20}$/;

export function isConfluenceId(value: unknown): value is string {
  return typeof value === 'string' && CONFLUENCE_ID_RE.test(value);
}

/** Any 8-4-4-4-12 hex UUID, e.g. an Atlassian cloudId. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** RFC 9562 UUID: version 1–8 and the 10xx variant, e.g. crypto.randomUUID(). */
const STRICT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown, opts: { strictVersion?: boolean } = {}): value is string {
  return typeof value === 'string' && (opts.strictVersion ? STRICT_UUID_RE : UUID_RE).test(value);
}
