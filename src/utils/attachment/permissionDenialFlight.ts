/**
 * One view-time backup upload per page load and denial key, while the outcome
 * of the first one is unknown.
 *
 * The 24 h memo in permissionDenialMemo.ts only works after the first denial
 * is written. Production 2026-12-05: one viewer, one page, six macros, all six
 * uploads refused with a 403 PermissionException in the same second, before
 * any of them had written the memo. Six uploads and six
 * `attachment_upload_failed` events. Each new private-browsing session wiped
 * localStorage and repeated the burst.
 *
 * Each macro is its own iframe: one origin, so one localStorage and one Web
 * Locks manager, but a separate JS realm. Coordination therefore has three
 * layers, cheapest first:
 *
 * 1. This realm's memory: a denial seen earlier in this page load, and the
 *    attempt in flight in this realm. Works when storage throws.
 * 2. Web Locks, shared by every macro iframe of the page: the first macro
 *    takes the flight lock and holds it for its upload; the others wait for
 *    it, then look for the denial marker lock the first one holds after a
 *    denial. Works when storage throws or is wiped between sessions.
 * 3. The localStorage memo (unchanged), which lasts 24 h across loads.
 *
 * Only a denial is shared. When the first upload succeeds or fails for any
 * other reason, every waiting macro runs its own upload: each macro has its
 * own attachment. Everything fails open: no Web Locks, a lock error, or a
 * wait longer than FLIGHT_WAIT_MS means "upload as before".
 */
import { DENIAL_TTL_MS, isUploadDenied, type DenialKey } from './permissionDenialMemo';

const FLIGHT_PREFIX = 'zenuml:attachment:denial-flight:';
const DENIED_PREFIX = 'zenuml:attachment:denied-this-load:';
/** A capture plus user upload plus app fallback takes 3–10 s. */
export const FLIGHT_WAIT_MS = 20_000;

type Locks = Pick<LockManager, 'request' | 'query'>;

/** Denials seen in this realm on this page load: lock name -> deniedAt. */
const deniedThisLoad = new Map<string, number>();
/** Attempt in flight in this realm: lock name -> settles when it ends. */
const inFlight = new Map<string, Promise<void>>();

export interface DenialFlight {
  /** True when this call waited for another macro's attempt to finish. */
  waited: boolean;
  /** Set when a denial for this key is known on this page load: skip the upload. */
  deniedAt?: number;
  /**
   * End this call's attempt. A leader shares `denied` with every waiting and
   * later macro on the page; a follower's call does nothing. Call once, in a
   * finally block. Never throws.
   */
  settle(denied: boolean): void;
}

function flightName(key: DenialKey): string {
  return `${FLIGHT_PREFIX}${key.siteKey}:${key.pageId}:${key.accountId}`;
}

function deniedPrefix(key: DenialKey): string {
  return `${DENIED_PREFIX}${key.siteKey}:${key.pageId}:${key.accountId}@`;
}

function safeLocks(locks?: Locks): Locks | undefined {
  try {
    const l = locks ?? (typeof navigator !== 'undefined' ? navigator.locks : undefined);
    return l && typeof l.request === 'function' ? l : undefined;
  } catch {
    return undefined;
  }
}

async function withTimeout(p: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); });
  try {
    await Promise.race([p.catch(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function live(at: number | undefined): number | undefined {
  // Same window as the stored memo, so a page left open for a day heals too.
  return at !== undefined && Date.now() - at < DENIAL_TTL_MS ? at : undefined;
}

/** Denial already seen in this realm on this page load (sync, no storage). */
export function deniedInThisLoad(key: DenialKey): number | undefined {
  return live(deniedThisLoad.get(flightName(key)));
}

async function deniedOnPage(key: DenialKey, locks: Locks | undefined): Promise<number | undefined> {
  const local = deniedInThisLoad(key);
  if (local !== undefined) return local;
  if (!locks || typeof locks.query !== 'function') return undefined;
  try {
    const snapshot = await locks.query();
    const prefix = deniedPrefix(key);
    const marker = snapshot.held?.find((l) => l.name?.startsWith(prefix));
    if (!marker?.name) return undefined;
    const at = Number(marker.name.slice(prefix.length));
    return Number.isFinite(at) ? live(at) : undefined;
  } catch {
    return undefined;
  }
}

function recordDenial(key: DenialKey, locks: Locks | undefined): void {
  const at = Date.now();
  deniedThisLoad.set(flightName(key), at);
  if (!locks) return;
  try {
    // Held until this iframe unloads, so the marker lasts one page load.
    void locks.request(`${deniedPrefix(key)}${at}`, { mode: 'shared' }, () => new Promise<void>(() => {}))
      .catch(() => undefined);
  } catch {
    // Memory and the localStorage memo still hold the denial.
  }
}

/**
 * Join the page's upload attempt for this key. The first caller on the page
 * is the leader and returns at once; the others wait until the leader settles
 * (or FLIGHT_WAIT_MS passes), then learn whether it was denied.
 */
export async function joinDenialFlight(
  key: DenialKey,
  opts: { locks?: Locks; waitMs?: number } = {},
): Promise<DenialFlight> {
  const name = flightName(key);
  const waitMs = opts.waitMs ?? FLIGHT_WAIT_MS;
  const locks = safeLocks(opts.locks);
  const follower = async (): Promise<DenialFlight> => ({
    waited: true,
    deniedAt: await deniedOnPage(key, locks),
    settle: () => {},
  });

  const seen = deniedInThisLoad(key);
  if (seen !== undefined) return { waited: false, deniedAt: seen, settle: () => {} };

  // Synchronous up to inFlight.set, so two calls in one realm cannot both lead.
  const local = inFlight.get(name);
  if (local) {
    await withTimeout(local, waitMs);
    return follower();
  }

  let end!: () => void;
  const ended = new Promise<void>((resolve) => { end = resolve; });
  inFlight.set(name, ended);
  let settled = false;
  const finish = () => {
    if (inFlight.get(name) === ended) inFlight.delete(name);
    end();
  };

  // A macro that loads after another iframe's denial on this page load
  // (scrolled into view, lazy-loaded) needs no wait: the marker is held.
  const known = await deniedOnPage(key, locks);
  if (known !== undefined) {
    finish();
    return { waited: false, deniedAt: known, settle: () => {} };
  }
  const leader: DenialFlight = {
    waited: false,
    settle(denied: boolean) {
      if (settled) return;
      settled = true;
      if (denied) recordDenial(key, locks);
      finish();
    },
  };
  if (!locks) return leader;

  let isLeader: boolean;
  try {
    isLeader = await new Promise<boolean>((resolve, reject) => {
      locks.request(name, { ifAvailable: true }, async (lock) => {
        resolve(Boolean(lock));
        if (lock) await ended; // hold the flight lock until the leader settles
      }).catch(reject);
    });
  } catch {
    return leader; // lock manager refused: fail open, upload as before
  }
  if (isLeader) return leader;

  // Another macro holds the flight lock. A shared request is granted once its
  // exclusive hold ends; release it at once and read the outcome.
  try {
    await withTimeout(locks.request(name, { mode: 'shared' }, () => undefined), waitMs);
  } catch {
    // fall through: fail open
  }
  const result = await follower();
  finish();
  return result;
}

export interface UploadDenialCheck {
  /** Skip the upload: the denial is known, from where. */
  denial?: { deniedAt: number; source: 'memo' | 'in_flight' };
  /** Upload: this call leads; settle it when the attempt ends. */
  flight?: DenialFlight;
}

/**
 * Before a view-time backup upload: is a denial known for this key? Checks
 * this realm's memory, then the 24 h localStorage memo, then joins the page's
 * in-flight attempt. With neither field set, upload without leading (a
 * follower whose leader was not denied).
 */
export async function checkUploadDenial(key: DenialKey): Promise<UploadDenialCheck> {
  const seenAt = deniedInThisLoad(key);
  if (seenAt !== undefined) return { denial: { deniedAt: seenAt, source: 'in_flight' } };
  const memo = isUploadDenied(key);
  if (memo) return { denial: { deniedAt: memo.deniedAt, source: 'memo' } };
  const flight = await joinDenialFlight(key);
  const deniedAt = flight.deniedAt ?? (flight.waited ? isUploadDenied(key)?.deniedAt : undefined);
  if (deniedAt !== undefined) return { denial: { deniedAt, source: 'in_flight' } };
  return flight.waited ? {} : { flight };
}

/** Test-only: forget this realm's denials and attempts. */
export function _resetForTesting(): void {
  deniedThisLoad.clear();
  inFlight.clear();
}
