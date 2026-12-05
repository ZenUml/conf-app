// ADR-0013 5.2 / GLOSSARY "draftKey": a key generated per macro, stored in
// the macro configuration and written into the content body on every create.
// It lets the author's browser sync without duplicates and lets other viewers
// find the synced content on the host page before the macro is Bound (its
// config holds the content id).
//
// Not config.uuid: uuid is the Connect-era key that sends both viewers into the
// legacy content-property lookup (staging 2026-12-05: a graph macro committed
// with only a uuid showed "The diagram data is no longer available").

export const DRAFT_KEY_CONFIG_KEY = 'draftKey';
const DRAFT_KEY_PATTERN = /^[A-Za-z0-9-]{16,64}$/;

export function newDraftKey(): string {
  const c: any = (globalThis as any).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function isValidDraftKey(value: unknown): value is string {
  return typeof value === 'string' && DRAFT_KEY_PATTERN.test(value);
}

/** The macro's draftKey, or null when the config has none (or a malformed one). */
export function readDraftKey(config: any): string | null {
  const key = config && typeof config === 'object' ? config[DRAFT_KEY_CONFIG_KEY] : undefined;
  return isValidDraftKey(key) ? key : null;
}

/** A draftKey and no content id: the page does not know the content yet. */
export function isFlaggedMacro(config: any): boolean {
  return !!readDraftKey(config) && !config?.customContentId;
}

/** Editor draft slot of a flagged macro: its own, not the page-wide new-macro slot. */
export function draftKeyDraftScope(draftKey: string): string {
  return `pending:${draftKey}`;
}
