// Option D (owner 2026-12-05): when creating a NEW diagram's custom content
// fails after the automatic retries, the editor can still commit the macro to
// the page, flagged "content not saved to Confluence yet". The diagram itself
// lives only in the author's browser as a local draft keyed by the macro's own
// draftKey. Opening the macro in the page editor restores the draft; a
// successful Publish creates the custom content and view.submit replaces the
// whole config ({customContentId, ...}), which clears the flag.
//
// draftKey is a random id generated at commit time, NOT config.uuid: uuid is
// the Connect-era key that sends both viewers into the legacy content-property
// lookup (staging 2026-12-05: a graph macro committed with only a uuid showed
// "The diagram data is no longer available"). Forge localId was not used
// because its presence in the editor context before the first submit was not
// verified. No customContentId is ever written here (conf-app#320).

export const PENDING_FLAG_KEY = 'contentNotSaved';
export const DRAFT_KEY_CONFIG_KEY = 'draftKey';
const DRAFT_KEY_PATTERN = /^[A-Za-z0-9-]{16,64}$/;

export interface PendingMacro {
  draftKey: string;
  /** Account id of the author who committed the flagged macro. */
  addedBy?: string;
  /** ISO time of that commit. */
  addedAt?: string;
}

export function newPendingDraftKey(): string {
  const c: any = (globalThis as any).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function pendingMacroConfig(draftKey: string, extra: Record<string, string | undefined> = {}): Record<string, string> {
  const config: Record<string, string> = {};
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && k !== 'uuid' && k !== 'customContentId') config[k] = v;
  }
  config[PENDING_FLAG_KEY] = 'true';
  config[DRAFT_KEY_CONFIG_KEY] = draftKey;
  config.updatedAt = new Date().toISOString();
  return config;
}

/** The flagged state of a macro config, or null for any other macro. */
export function readPendingMacro(config: any): PendingMacro | null {
  if (!config || typeof config !== 'object') return null;
  if (config[PENDING_FLAG_KEY] !== 'true') return null;
  if (config.customContentId) return null;
  const key = config[DRAFT_KEY_CONFIG_KEY];
  if (typeof key !== 'string' || !DRAFT_KEY_PATTERN.test(key)) return null;
  const pending: PendingMacro = { draftKey: key };
  if (typeof config.addedBy === 'string' && config.addedBy) pending.addedBy = config.addedBy;
  if (typeof config.addedAt === 'string' && config.addedAt) pending.addedAt = config.addedAt;
  return pending;
}

export function pendingDraftScope(draftKey: string): string {
  return `pending:${draftKey}`;
}
