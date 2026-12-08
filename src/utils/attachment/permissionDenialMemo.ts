/**
 * Negative memo for the view-time PNG backup upload after a 403
 * PermissionException.
 *
 * When a viewer without attachment permission on a page opens it, the backup
 * upload is denied for the user and then for the app fallback as well. Before
 * this memo every view retried the full write: render the PNG, POST as the
 * user, ship the PNG to /forge-upload-attachment, be denied again. Production,
 * 7 days to 2026-12-04: 638 `attachment_upload_failed` http_403
 * PermissionException events, all after the app fallback, one account bursting
 * daily.
 *
 * Contract, same shape as utils/snapshot/denialMemo.ts:
 * - never predicts a denial; the first attempt on a page always runs and its
 *   failure is still reported;
 * - only repeats within DENIAL_TTL_MS are skipped, so a permission change heals
 *   by itself the next day;
 * - fails open: any storage problem means "not denied".
 *
 * Scoped to site + page + account. The user's denial depends on the account,
 * and the app fallback's on the page, so both are in the key. Macro iframes of
 * one app share an origin, so the memo lives in localStorage.
 */

const KEY_PREFIX = 'zenuml:attachment:denied:';
export const DENIAL_TTL_MS = 24 * 60 * 60 * 1000;

export type KvStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface DenialKey {
  siteKey: string;
  pageId: string;
  accountId: string;
}

export interface DenialMemo {
  /** Epoch ms of the denial that started the window. */
  deniedAt: number;
  /** Uploads skipped since then. */
  suppressed: number;
}

function safeStore(store?: KvStore): KvStore | null {
  try {
    return store ?? window.localStorage;
  } catch {
    return null;
  }
}

function storageKey(key: DenialKey): string {
  return `${KEY_PREFIX}${key.siteKey}:${key.pageId}:${key.accountId}`;
}

function read(key: DenialKey, store?: KvStore): DenialMemo | undefined {
  const s = safeStore(store);
  if (!s) return undefined;
  try {
    const raw = s.getItem(storageKey(key));
    if (raw === null) return undefined;
    const parsed = JSON.parse(raw);
    const deniedAt = Number(parsed?.deniedAt);
    const suppressed = Number(parsed?.suppressed ?? 0);
    if (!Number.isFinite(deniedAt) || !Number.isFinite(suppressed)) return undefined;
    return { deniedAt, suppressed };
  } catch {
    return undefined;
  }
}

function write(key: DenialKey, memo: DenialMemo, store?: KvStore): boolean {
  const s = safeStore(store);
  if (!s) return false;
  try {
    s.setItem(storageKey(key), JSON.stringify(memo));
    return true;
  } catch {
    return false;
  }
}

/** The live memo for this key, or undefined when none or expired. */
export function isUploadDenied(key: DenialKey, now = Date.now(), store?: KvStore): DenialMemo | undefined {
  const memo = read(key, store);
  if (!memo) return undefined;
  return now - memo.deniedAt < DENIAL_TTL_MS ? memo : undefined;
}

/** Start (or restart) the window after a confirmed denial. Never throws. */
export function markUploadDenied(key: DenialKey, now = Date.now(), store?: KvStore): boolean {
  return write(key, { deniedAt: now, suppressed: 0 }, store);
}

/** Count one skipped upload; returns the new count, 0 when nothing is stored. */
export function noteSuppressedRetry(key: DenialKey, store?: KvStore): number {
  const memo = read(key, store);
  if (!memo) return 0;
  const next = { ...memo, suppressed: memo.suppressed + 1 };
  return write(key, next, store) ? next.suppressed : 0;
}
