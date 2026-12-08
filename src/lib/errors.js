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

/**
 * The `error_message` text for a caught value: serializeError(), capped at
 * `max`. An `Error` with an empty message records its `name` ("TypeError"),
 * so an empty-message error is never recorded as "".
 *
 * @param {unknown} e
 * @param {number} [max]
 * @returns {string}
 */
export function errorMessage(e, max = ERROR_MESSAGE_MAX) {
  const text = serializeError(e) || (e instanceof Error ? e.name : '');
  return text.slice(0, max);
}
