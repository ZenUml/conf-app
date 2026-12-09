// src/lib/errors.js
//
// Turn any caught value into analytics-safe text. Plain JS so the Forge export
// handlers (src/export.js, src/asyncapi-export.js) can bundle it, like the
// other src/lib modules.
//
// One cap for every `error_message` / `failure_reason` built with
// errorMessage(): ERROR_MESSAGE_MAX (500) characters.

export const ERROR_MESSAGE_MAX = 500;

/**
 * Serialize any caught value into a string suitable for Mixpanel event labels.
 *
 * - `Error`: its `message`.
 * - Object with a string `message`: that message.
 * - DOM `Event`: `DOM <type> event (no error message)`.
 * - Other objects: JSON, or `Non-serializable error: [object X]` when JSON is
 *   `{}` or JSON.stringify throws (circular, BigInt).
 * - Anything else: `String(e)`.
 *
 * @param {unknown} e
 * @returns {string}
 */
export function serializeError(e) {
  if (e instanceof Error) {
    return e.message;
  }
  if (e && typeof e === 'object') {
    if ('message' in e && typeof e.message === 'string') {
      return e.message;
    }
    // DOM Event objects serialize to {isTrusted:true} — extract type instead
    if (typeof Event !== 'undefined' && 'isTrusted' in e && e instanceof Event) {
      return `DOM ${e.type} event (no error message)`;
    }
    let json;
    try {
      json = JSON.stringify(e);
    } catch {
      json = undefined;
    }
    return json === undefined || json === '{}'
      ? `Non-serializable error: ${Object.prototype.toString.call(e)}`
      : json;
  }
  return String(e);
}

/** Fields of a message-less object that are safe and useful in analytics. */
const DIAGNOSTIC_FIELDS = ['name', 'code', 'errorCode', 'status', 'statusCode', 'type'];
const SAFE_TOKEN = /^[\w.:-]{1,60}$/;

function isPlainDiagnosticObject(e) {
  if (!e || typeof e !== 'object' || e instanceof Error) return false;
  if ('message' in e && typeof e.message === 'string') return false;
  if (typeof Event !== 'undefined' && e instanceof Event) return false;
  return true;
}

/**
 * Describe a message-less object for analytics by an allowlist of diagnostic
 * fields (numbers and short tokens only). Its other fields — a response
 * body, request headers, diagram text — are never included.
 */
function describeObject(e) {
  const parts = [];
  for (const key of DIAGNOSTIC_FIELDS) {
    const value = e[key];
    if (typeof value === 'number' && Number.isFinite(value)) parts.push(`${key}=${value}`);
    else if (typeof value === 'string' && SAFE_TOKEN.test(value)) parts.push(`${key}=${value}`);
  }
  return `Non-Error object: ${parts.length ? parts.join(', ') : Object.prototype.toString.call(e)}`;
}

/**
 * The `error_message` text for a caught value, capped at `max`.
 *
 * - `Error`, object with a string `message`, DOM `Event`, primitives: as
 *   serializeError().
 * - Other objects: only allowlisted diagnostic fields (status, code, …),
 *   never raw JSON, so a response body cannot reach Mixpanel.
 * - An `Error` with an empty message records its `name` ("TypeError").
 *
 * @param {unknown} e
 * @param {number} [max]
 * @returns {string}
 */
export function errorMessage(e, max = ERROR_MESSAGE_MAX) {
  const text = isPlainDiagnosticObject(e)
    ? describeObject(e)
    : serializeError(e) || (e instanceof Error ? e.name : '');
  return text.slice(0, max);
}
