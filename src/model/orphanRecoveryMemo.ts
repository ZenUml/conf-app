/**
 * Per-browser memory of orphan-probe outcomes.
 *
 * A macro whose stored customContentId 404s is re-probed on EVERY load: the
 * by-id fetch, then two page-children listings (probeOrphanRecovery). A
 * viewer cannot persist a recovery — view.submit only works on the insert /
 * configure surfaces (writebackGate.ts) — so on a busy page the same orphan
 * macros were probed and reported on every view. One Lite tenant sent ~3,350
 * orphan loads in 30 days for ~150 macro ids, with one editor repair.
 *
 * This memo keeps the outcome per (host page, orphan id) so later loads in the
 * same browser skip the listings:
 *   - a recovered sibling id is reused for RECOVERED_TTL_MS; the caller still
 *     fetches it, and drops the memo if that fetch fails.
 *   - "no candidate" is reused for NO_CANDIDATE_TTL_MS, so a sibling created
 *     later is still found within a day.
 * probe_failed and truncated outcomes are never remembered.
 *
 * localStorage only, never Confluence: Confluence stays the system of record
 * and nothing here changes what a save writes. Every failure to read or write
 * storage means "nothing remembered", which falls back to the full probe.
 */

const KEY = 'zenuml.orphanRecoveryMemo';

export const RECOVERED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const NO_CANDIDATE_TTL_MS = 24 * 60 * 60 * 1000;
// Bounds the record; past the cap the oldest entries are dropped.
export const MAX_ENTRIES = 500;

export type OrphanMemoOutcome = { recoveredId: string } | { recoveredId: null };

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

interface Entry {
  /** Recovered sibling id, or null for "no candidate". */
  r: string | null;
  /** Time written, epoch ms. */
  t: number;
}

type Record_ = Record<string, Entry>;

export function defaultMemoStorage(): Storage | null {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function memoKey(pageId: string, orphanId: string): string {
  return `${pageId}:${orphanId}`;
}

function read(storage: Storage): Record_ {
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record_ : {};
  } catch {
    return {};
  }
}

function write(storage: Storage, record: Record_): void {
  try {
    const keys = Object.keys(record);
    if (keys.length > MAX_ENTRIES) {
      keys
        .sort((a, b) => record[a].t - record[b].t)
        .slice(0, keys.length - MAX_ENTRIES)
        .forEach(k => delete record[k]);
    }
    storage.setItem(KEY, JSON.stringify(record));
  } catch {
    // quota / disabled storage: nothing remembered
  }
}

function isFresh(entry: Entry | undefined, now: number): entry is Entry {
  if (!entry || typeof entry.t !== 'number') return false;
  const ttl = entry.r ? RECOVERED_TTL_MS : NO_CANDIDATE_TTL_MS;
  return now - entry.t >= 0 && now - entry.t < ttl;
}

/** The remembered outcome, or undefined when none is fresh. */
export function recallOrphanOutcome(
  pageId: string,
  orphanId: string,
  storage: Storage | null = defaultMemoStorage(),
  clock: () => number = Date.now,
): OrphanMemoOutcome | undefined {
  if (!storage) return undefined;
  const entry = read(storage)[memoKey(pageId, orphanId)];
  if (!isFresh(entry, clock())) return undefined;
  return { recoveredId: entry.r ? String(entry.r) : null };
}

export function rememberOrphanOutcome(
  pageId: string,
  orphanId: string,
  outcome: OrphanMemoOutcome,
  storage: Storage | null = defaultMemoStorage(),
  clock: () => number = Date.now,
): void {
  if (!storage) return;
  const record = read(storage);
  record[memoKey(pageId, orphanId)] = { r: outcome.recoveredId, t: clock() };
  write(storage, record);
}

export function forgetOrphanOutcome(
  pageId: string,
  orphanId: string,
  storage: Storage | null = defaultMemoStorage(),
): void {
  if (!storage) return;
  const record = read(storage);
  const key = memoKey(pageId, orphanId);
  if (!(key in record)) return;
  delete record[key];
  write(storage, record);
}
