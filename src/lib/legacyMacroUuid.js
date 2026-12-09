// Connect-era macros stored only {uuid, updatedAt} in their config: the diagram
// body lived in a page content property (or, after a copy, a custom content
// titled with the uuid), never behind a customContentId. The Forge viewer still
// renders them (ZEN-1170), so their backup PNG is named after the uuid —
// `zenuml-<uuid>.png` — and the export function looks that name up.
//
// Plain JS on purpose: the browser bundle (src/model/Attachment.ts) and the
// Forge export function (src/export.js) both import it, and they must agree on
// which macros count as legacy.
//
// Only a well-formed UUID qualifies. The ZEN-1170 guard existed because a macro
// without an id wrote and read `zenuml-undefined.png`, so every such macro on a
// page shared one file; a real uuid is per macro, and a non-UUID value (missing,
// "undefined", "null") still falls through to the guard.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The legacy uuid of a macro config, or undefined when the macro has a
 * customContentId, a draftKey (ADR-0013 local-first content), or no valid uuid.
 */
export function legacyMacroUuid(config) {
  if (!config || typeof config !== 'object') return undefined;
  if (config.customContentId || config.draftKey) return undefined;
  const uuid = config.uuid;
  return typeof uuid === 'string' && UUID_RE.test(uuid) ? uuid : undefined;
}
