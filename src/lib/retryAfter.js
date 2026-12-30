/**
 * Milliseconds until a Retry-After header allows another request: either
 * delta-seconds (`120`) or an HTTP date. Undefined when absent or unparseable.
 * Shared by the browser and the Forge functions; each caller sets its own limits.
 *
 * @param {string | null | undefined} header
 * @returns {number | undefined}
 */
export function parseRetryAfterMs(header, now = Date.now()) {
  const value = header?.trim();
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}
