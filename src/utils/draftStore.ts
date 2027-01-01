// Draft persistence for the editor — survives accidental close (Atlassian
// header X), tab close, refresh, crashes. The Forge bridge gives us no way to
// intercept the modal X click (research: there is no preventClose API as of
// @forge/bridge 5.16, and the browser will not surface beforeunload's confirm
// dialog when the parent JS-destroys the iframe — see closeGuard.ts).
//
// So instead of warning, we PREVENT data loss: save draft on every keystroke,
// flush again on view.onClose, and offer "Restore" on next open if a newer
// draft exists than the persisted diagram.
//
// Storage: localStorage on the iframe origin, namespaced by cloudId so drafts
// from one Confluence site don't leak into another (the iframe origin is
// shared at *.cdn.prod.atlassian-dev.net/<app-id>/ across tenants).

import { view } from '@forge/bridge';
import { isUsablePageId } from '@/utils/pageId';

export interface Draft {
  code: string;
  title: string;
  savedAt: number;
  graphEditorMode?: 'diagram' | 'board';
  diagramType?: string;
  /** Independent buffers in the shared text editor. */
  buffers?: Record<string, string>;
  /** A title left over after a reviewer discarded just the source changes. */
  keepTitle?: boolean;
  /** The draft includes edits made after the snapshot sent to Confluence. */
  editedDuringPublish?: boolean;
  /**
   * Version number of the saved content this draft started from (ADR-0013
   * batch 1). A newer saved version means someone else published meanwhile:
   * a conflict, and the draft is kept.
   */
  baseVersion?: number;
  /** ADR-0013: a local copy offered because it conflicts with what is saved. */
  conflict?: boolean;
}

export const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Forge macro config writes updatedAt as an ISO string. Older tests and a few
 * legacy callers use epoch milliseconds, so accept both shapes explicitly.
 * Invalid or absent values mean "no saved timestamp available".
 */
export function savedVersionTimestamp(updatedAt: unknown): number {
  if (typeof updatedAt === 'number') {
    return Number.isFinite(updatedAt) ? updatedAt : 0;
  }
  if (typeof updatedAt === 'string' && updatedAt.trim()) {
    const parsed = Date.parse(updatedAt);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function isDraftNewerThanSaved(draft: Draft, updatedAt: unknown): boolean {
  return draft.savedAt > savedVersionTimestamp(updatedAt);
}

export interface DraftOpenInput {
  /** The draft differs from what the editor loaded. */
  differs: boolean;
  /** Version number of the content the editor loaded, when known. */
  currentVersion?: number;
  savedUpdatedAt?: unknown;
}

/**
 * What an editor does with a draft it finds on open (ADR-0013 batch 1, G2).
 * Age never deletes a draft any more: a draft older than the saved version is
 * still the user's unsaved work. Only a draft identical to the loaded content
 * is discarded. `conflict` marks a draft whose base version is older than the
 * loaded one (someone else published meanwhile); it is kept and offered, never
 * applied automatically.
 */
export function decideDraftOnOpen(draft: Draft, input: DraftOpenInput): { action: 'offer' | 'discard'; conflict: boolean } {
  if (!input.differs) return { action: 'discard', conflict: false };
  const conflict = draft.conflict === true || (typeof draft.baseVersion === 'number'
    ? typeof input.currentVersion === 'number' && input.currentVersion > draft.baseVersion
    // Review item 8: a draft from before release 3 records no base version.
    // Older than the saved version means it may predate someone's publish:
    // offer it with the conflict mark, never as a plain restore.
    : !isDraftNewerThanSaved(draft, input.savedUpdatedAt));
  return { action: 'offer', conflict };
}

let _draftBaseVersion: number | undefined;

/** The saved version the open editor started from; stamped on every draft it writes. */
export function setDraftBaseVersion(version: number | undefined): void {
  _draftBaseVersion = typeof version === 'number' && Number.isInteger(version) && version > 0 ? version : undefined;
}

function stamp(draft: Omit<Draft, 'savedAt'>): Draft {
  return {
    ...draft,
    ...(_draftBaseVersion !== undefined && draft.baseVersion === undefined ? { baseVersion: _draftBaseVersion } : {}),
    savedAt: Date.now(),
  };
}

/** Draft text equality that ignores trailing whitespace the editor adds. */
export function sameDraftText(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+$/, '') : v);
  return norm(a) === norm(b);
}

/**
 * The part of a draft that makes it worth keeping: the code, the per-type
 * buffers and the diagram type. The title is left out on purpose — the AI
 * auto-title sets one when an untitled diagram opens, and a title on its own
 * must not create a draft (staging repro 2026-12-02: every open of an untitled
 * diagram wrote a draft, so every reopen showed the banner). Trailing
 * whitespace is ignored for the same reason.
 */
export function draftContentSignature(draft: Partial<Pick<Draft, 'code' | 'diagramType' | 'buffers'>>): string {
  const trim = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+$/, '') : v);
  const buffers: Record<string, unknown> = {};
  for (const key of Object.keys(draft.buffers ?? {}).sort()) buffers[key] = trim(draft.buffers![key]);
  return JSON.stringify({ code: trim(draft.code), diagramType: draft.diagramType ?? null, buffers });
}

let _cloudId: string | null = null;
let _savedVersionUpdatedAt: unknown = null;
let _pageId: string | null = null;

async function getCloudId(): Promise<string> {
  if (_cloudId) return _cloudId;
  try {
    const ctx = await view.getContext();
    _cloudId = (ctx as any)?.cloudId || 'unknown-cloud';
    _savedVersionUpdatedAt = (ctx as any)?.extension?.config?.updatedAt ?? null;
    const pageId = (ctx as any)?.extension?.content?.id;
    // conf-app#523: an unpublished page may report the sentinel "0"; keying
    // drafts by it would share one slot across every such page.
    _pageId = isUsablePageId(pageId) ? String(pageId) : null;
  } catch {
    _cloudId = 'unknown-cloud';
    _savedVersionUpdatedAt = null;
    _pageId = null;
  }
  return _cloudId!;
}

function keyFor(scope: string, cloudId: string): string {
  return `zenuml.draft.${cloudId}.${scope}`;
}

// A second editor window can share this storage key. An explicit discard may
// replace only this iframe's last write, never someone else's recovery copy.
let lastWrite: { key: string; value: string } | undefined;

function writeDraft(key: string, draft: Omit<Draft, 'savedAt'>) {
  const value = JSON.stringify(stamp(draft));
  localStorage.setItem(key, value);
  lastWrite = { key, value };
  return value;
}

export async function saveDraft(scope: string, draft: Omit<Draft, 'savedAt'>): Promise<void> {
  // Once primed, do not leave a stale write queued behind a discard.
  const cloudId = _cloudId ?? await getCloudId();
  try {
    writeDraft(keyFor(scope, cloudId), draft);
  } catch {
    // localStorage full / disabled. ADR-0013 G1 (P3): losing the only copy is
    // the one case that may interrupt, so the editor is told — once.
    notifyDraftWriteFailed();
  }
}

let _draftWriteFailureListener: (() => void) | null = null;
let _draftWriteFailureNotified = false;

/** The editor's handler for a failed draft write (called at most once per session). */
export function onDraftWriteFailed(listener: () => void): void {
  _draftWriteFailureListener = listener;
}

export function resetDraftWriteFailureNotice(): void {
  _draftWriteFailureNotified = false;
  _draftWriteFailureListener = null;
}

function notifyDraftWriteFailed(): void {
  if (_draftWriteFailureNotified) return;
  _draftWriteFailureNotified = true;
  try { _draftWriteFailureListener?.(); } catch { /* the notice is best effort */ }
}

let _localFirstDraftRules = false;

/**
 * ADR-0013 batch 1 draft rules apply only with local-first-sync-enabled ON
 * (division decision 2026-12-05). The editors set this from the flag before
 * they load a draft; OFF (the default) = release 2: drafts expire.
 */
export function setLocalFirstDraftRules(on: boolean): void {
  _localFirstDraftRules = on;
}

export async function loadDraft(scope: string): Promise<Draft | null> {
  const cloudId = await getCloudId();
  try {
    const key = keyFor(scope, cloudId);
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Draft;
    if (typeof parsed?.savedAt !== 'number') return null;
    // ADR-0013 batch 1 (B2 / P5), flag ON: a draft may be the only copy of
    // the work — a gated (paywall) author never reaches Publish — so its age
    // never deletes it. Flag OFF = release 2: it expires.
    if (!_localFirstDraftRules && Date.now() - parsed.savedAt > DRAFT_MAX_AGE_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function clearDraft(scope: string): Promise<void> {
  const cloudId = await getCloudId();
  try {
    localStorage.removeItem(keyFor(scope, cloudId));
  } catch {
    // noop
  }
}

// Synchronous variant used inside view.onClose where awaits are risky
// (the iframe may be destroyed before async work finishes — see ashraf.teleb85
// timing report on the Forge EAP thread). The onClose handler MUST have
// pre-resolved cloudId so this can run synchronously.
export function saveDraftSync(scope: string, cloudId: string, draft: Omit<Draft, 'savedAt'>): void {
  try {
    writeDraft(keyFor(scope, cloudId), draft);
  } catch {
    // noop
  }
}

/**
 * Write the draft synchronously at a save failure and report whether the
 * NEXT editor mount will offer it back: the write must succeed, read back
 * identically, and the scope must be one an editor restores (`edit:<id>` or
 * a page-bound `new:<kind>:page:<id>`; the site-wide `new:<kind>` keys are
 * never read). The transient save-failure notice claims "kept as a draft"
 * only on `true`.
 */
export function flushDraftForSaveFailure(scope: string, draft: Omit<Draft, 'savedAt'>): boolean {
  if (!scope || !_cloudId) return false;
  const restorable = scope.startsWith('edit:') || /^new:[^:]+:page:.+/.test(scope);
  if (!restorable) return false;
  const key = keyFor(scope, _cloudId);
  try {
    const serialized = writeDraft(key, draft);
    return localStorage.getItem(key) === serialized;
  } catch {
    return false;
  }
}

// Synchronous clear for the Publish commit point. view.submit / view.close
// can destroy the iframe before any later microtask runs, so the async
// clearDraft (which awaits getCloudId) may never reach removeItem. Falls back
// to the async path when cloudId is not cached yet.
export function clearDraftSync(scope: string): void {
  if (!_cloudId) {
    void clearDraft(scope);
    return;
  }
  try {
    localStorage.removeItem(keyFor(scope, _cloudId));
  } catch {
    // noop
  }
}

// Pre-warm the cloudId cache so saveDraftSync has it available.
export async function primeCloudId(): Promise<string> {
  return getCloudId();
}

/**
 * Draft scope for a macro that has no custom content yet. A new macro has no
 * id of its own that survives closing it unsaved, so scope by the page: a
 * user who closes a new macro by mistake and inserts one again on the same
 * page gets the text back, and a new macro on another page never sees it
 * (staging repro 2026-12-02: the site-wide `new:diagram` key restored text
 * typed on one page into a new macro on another). Call after primeCloudId.
 * Without a page in the context, falls back to the site-wide scope.
 */
export function newDraftScope(kind: string): string {
  return _pageId ? `new:${kind}:page:${_pageId}` : `new:${kind}`;
}

// Cached for callers that need the synchronous path.
export function getCachedCloudId(): string | null {
  return _cloudId;
}

export function getCachedSavedVersionUpdatedAt(): unknown {
  return _savedVersionUpdatedAt;
}

// Simple per-key debounce for live save-on-keystroke. Returns a saver fn.
// Cancel pending writes via the returned `flush()` (writes immediately) or
// `cancel()` (drops pending).
export function makeDebouncedDraftSaver(scope: string, delayMs = 500) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: Omit<Draft, 'savedAt'> | null = null;

  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (pending) {
      saveDraft(scope, pending);
      pending = null;
    }
  };
  const cancel = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    pending = null;
  };
  const save = (draft: Omit<Draft, 'savedAt'>) => {
    pending = draft;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (pending) {
        saveDraft(scope, pending);
        pending = null;
      }
    }, delayMs);
  };

  // Update storage before applying the patch. On failure the editor still
  // contains the original text and any pending autosave is still valid.
  const replaceAfterReview = (remaining: Omit<Draft, 'savedAt'> | null): boolean => {
    if (!_cloudId) return false;
    const key = keyFor(scope, _cloudId);
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null && (lastWrite?.key !== key || lastWrite.value !== raw)) {
        // A pending write would overwrite the recovery copy we just protected.
        cancel();
        return false;
      }
      if (remaining) writeDraft(key, remaining);
      else if (raw !== null) localStorage.removeItem(key);
      cancel();
      return true;
    } catch {
      return false;
    }
  };

  return { save, flush, cancel, replaceAfterReview };
}
