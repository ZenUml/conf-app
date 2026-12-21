// ADR-0013 "Kept locally": the copy of a Published diagram that Confluence has
// not accepted yet, in this browser's localStorage. It is the minimum
// guarantee of every Publish (P3) and the source of the author's background
// sync (5.3).
//
// Separate from the editor's typing drafts (utils/draftStore.ts):
// - its own key per diagram (`dk:<draftKey>` for a create, `cc:<contentId>`
//   for an edit), so the editor's publish-committing draft clear never
//   touches it;
// - it never expires (P5); it is removed only when this browser's own sync
//   succeeds, when found content is identical, or when the user discards it;
// - it records the author's account id. Another account in the same browser
//   never sees it (P4).

export const SYNC_INTERVAL_MS = 5 * 60 * 1000;

export type LocalCopyOperation = 'create' | 'update';
/** Persisted sync state of a local copy. Syncing is transient and never stored. */
export type LocalCopyState = 'not_synced' | 'failed' | 'conflict' | 'refused' | 'no_edit_permission';
/** Why the state is `failed` (ADR-0013 E1: only a cause an admin must fix). */
export type LocalCopyFailure = 'no_create_permission' | 'permanent_4xx';

export interface LocalCopy {
  v: 1;
  operation: LocalCopyOperation;
  /** Present for every create; for an edit only when the macro has one. */
  draftKey?: string;
  /** Present for an edit of an existing diagram. */
  contentId?: string;
  /** Version number of the content the edit started from (edit only). */
  baseVersion?: number;
  accountId: string;
  pageId?: string;
  macroType: string;
  title: string;
  /** The diagram body exactly as the editor would have saved it. */
  body: Record<string, any>;
  /** When Publish kept it. */
  keptAt: number;
  /** Start of the last sync attempt (stored before the request goes out). */
  lastAttemptAt?: number;
  attemptCount: number;
  state: LocalCopyState;
  failure?: LocalCopyFailure;
}

export type LocalCopyTarget = { draftKey: string } | { contentId: string };

export function localCopyStorageKey(cloudId: string, target: LocalCopyTarget): string {
  const suffix = 'contentId' in target ? `cc:${target.contentId}` : `dk:${target.draftKey}`;
  return `zenuml.sync.${cloudId}.${suffix}`;
}

export function targetOf(copy: Pick<LocalCopy, 'operation' | 'draftKey' | 'contentId'>): LocalCopyTarget {
  if (copy.operation === 'update' && copy.contentId) return { contentId: copy.contentId };
  return { draftKey: copy.draftKey as string };
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Synchronous write, then read back. True only when the exact bytes are
 * there: the Publish commit may claim "saved in this browser" only then.
 */
export function writeLocalCopySync(cloudId: string, copy: LocalCopy): boolean {
  const ls = storage();
  if (!ls || !cloudId) return false;
  const key = localCopyStorageKey(cloudId, targetOf(copy));
  try {
    const serialized = JSON.stringify(copy);
    ls.setItem(key, serialized);
    return ls.getItem(key) === serialized;
  } catch {
    return false;
  }
}

function isLocalCopy(value: any): value is LocalCopy {
  return (
    !!value &&
    value.v === 1 &&
    (value.operation === 'create' || value.operation === 'update') &&
    typeof value.accountId === 'string' &&
    value.body && typeof value.body === 'object' &&
    typeof value.keptAt === 'number'
  );
}

/**
 * The local copy for this diagram, or null. A copy kept by another account is
 * never returned (P4: a shared browser must not show one person's unsynced
 * work to another). Never deletes anything (P5).
 */
export function readLocalCopy(cloudId: string, target: LocalCopyTarget, accountId: string | undefined): LocalCopy | null {
  const ls = storage();
  if (!ls || !cloudId || !accountId) return null;
  try {
    const raw = ls.getItem(localCopyStorageKey(cloudId, target));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!isLocalCopy(parsed)) return null;
    if (parsed.accountId !== accountId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearLocalCopy(cloudId: string, target: LocalCopyTarget): void {
  const ls = storage();
  if (!ls || !cloudId) return;
  try {
    ls.removeItem(localCopyStorageKey(cloudId, target));
  } catch {
    // noop
  }
}

/** Rewrite the stored copy with `patch` applied; false when it cannot be written. */
export function updateLocalCopy(cloudId: string, copy: LocalCopy, patch: Partial<LocalCopy>): LocalCopy {
  const next = { ...copy, ...patch } as LocalCopy;
  writeLocalCopySync(cloudId, next);
  return next;
}

/** True when the 5-minute window since the last attempt has passed. */
export function isSyncDue(copy: Pick<LocalCopy, 'lastAttemptAt'>, now: number): boolean {
  return !copy.lastAttemptAt || now - copy.lastAttemptAt >= SYNC_INTERVAL_MS;
}
