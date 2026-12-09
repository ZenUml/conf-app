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
 * The leader settles with a verdict. 'denied' (403 PermissionException after
 * the app fallback): every other macro skips, and the 24 h memo is written.
 * 'stopped' (the user-side write got a 401/403 and the app fallback then
 * failed for another reason, such as a request that never completed or a
 * 5xx): every other macro skips on this page load only, because each of them
 * would repeat the same user-side 403; no memo, so the next load tries again.
 * 'allowed' (the upload worked): every other macro runs its own upload at
 * once, since each macro has its own attachment. No verdict (capture error,
 * 429, a user-side 5xx, 404): the flight passes to the next macro, so a 5xx on
 * the first macro does not release a burst of 403s from the rest.
 *
 * A waiting macro waits for as long as the leader holds the flight lock. The
 * lock ends when the leader settles, when its iframe unloads (the browser
 * releases it), or after LEADER_HOLD_MS, whichever is first. Production
 * 2026-12-08: with a 20 s wait budget, a first upload that took over two
 * minutes let all eleven waiting macros upload in the same second. Only a
 * missing Web Locks API or a lock error means "upload as before".
 */
import { DENIAL_TTL_MS, isUploadDenied, type DenialKey } from './permissionDenialMemo';

const FLIGHT_PREFIX = 'zenuml:attachment:denial-flight:';
const DENIED_PREFIX = 'zenuml:attachment:denied-this-load:';
const STOPPED_PREFIX = 'zenuml:attachment:stopped-this-load:';
const ALLOWED_PREFIX = 'zenuml:attachment:allowed-this-load:';
/**
 * Longest a leader keeps the others waiting. A capture plus user upload plus
 * app fallback usually takes 3–10 s, but over two minutes was seen. After this
 * the next macro leads; the first one's verdict still counts when it arrives.
 */
export const LEADER_HOLD_MS = 5 * 60 * 1000;
/**
 * How long a 'stopped' marker lock counts. The marker is shared by every
 * same-origin context, so a second tab or a reload of the same page also sees
 * it; it should reach only the sibling macros of this load, which join within
 * seconds. Sibling macros that already waited get the verdict at settle.
 */
export const STOPPED_MARKER_TTL_MS = 2 * 60 * 1000;

export type FlightVerdict = 'denied' | 'stopped' | 'allowed' | 'none';
/** Why the other macros skip: a 24 h permission denial, or this load only. */
export type SkipReason = 'permission_denied' | 'fallback_failed';

type Locks = Pick<LockManager, 'request' | 'query'>;

/** Verdicts seen in this realm on this page load: key -> when. */
const deniedThisLoad = new Map<string, number>();
const stoppedThisLoad = new Map<string, number>();
const allowedThisLoad = new Set<string>();
/** Attempt led by this realm: key -> settles when it ends. */
const inFlight = new Map<string, Promise<void>>();

export interface DenialFlight {
  /** True when this call leads: upload, then settle with the verdict. */
  lead: boolean;
  /** True when this call waited for another macro's attempt. */
  waited: boolean;
  /** Set when a denial is known on this page load: skip the upload. */
  deniedAt?: number;
  /** Why to skip, when deniedAt is set. */
  reason?: SkipReason;
  /**
   * End a leader's attempt and share its verdict with the other macros on the
   * page. Does nothing for a non-leader. Call once, in a finally block.
   * Never throws.
   */
  settle(verdict: FlightVerdict): void;
}

const noop = () => {};

function keyId(key: DenialKey): string {
  return `${key.siteKey}:${key.pageId}:${key.accountId}`;
}

function safeLocks(locks?: Locks): Locks | undefined {
  try {
    const l = locks ?? (typeof navigator !== 'undefined' ? navigator.locks : undefined);
    return l && typeof l.request === 'function' ? l : undefined;
  } catch {
    return undefined;
  }
}

function live(at: number | undefined): number | undefined {
  // Same window as the stored memo, so a page left open for a day heals too.
  return at !== undefined && Date.now() - at < DENIAL_TTL_MS ? at : undefined;
}

/** Denial already seen in this realm on this page load (sync, no storage). */
export function deniedInThisLoad(key: DenialKey): number | undefined {
  return live(deniedThisLoad.get(keyId(key)));
}

type PageVerdict = { denied: number; reason: SkipReason } | { allowed: true } | undefined;

function realmVerdict(key: DenialKey): PageVerdict {
  const local = deniedInThisLoad(key);
  if (local !== undefined) return { denied: local, reason: 'permission_denied' };
  const stopped = live(stoppedThisLoad.get(keyId(key)));
  if (stopped !== undefined) return { denied: stopped, reason: 'fallback_failed' };
  return allowedThisLoad.has(keyId(key)) ? { allowed: true } : undefined;
}

function markerAt(held: LockInfo[], prefix: string, ttlMs = DENIAL_TTL_MS): number | undefined {
  const found = held.find((l) => l.name?.startsWith(prefix));
  if (!found?.name) return undefined;
  const at = Number(found.name.slice(prefix.length));
  return Number.isFinite(at) && Date.now() - at < ttlMs ? at : undefined;
}

/** Verdict already reached on this page load, by this realm or another iframe. */
async function pageVerdict(key: DenialKey, locks: Locks | undefined): Promise<PageVerdict> {
  const id = keyId(key);
  const local = realmVerdict(key);
  if (local) return local;
  if (!locks || typeof locks.query !== 'function') return undefined;
  try {
    const held = (await locks.query()).held ?? [];
    const denied = markerAt(held, `${DENIED_PREFIX}${id}@`);
    if (denied !== undefined) return { denied, reason: 'permission_denied' };
    const stopped = markerAt(held, `${STOPPED_PREFIX}${id}@`, STOPPED_MARKER_TTL_MS);
    if (stopped !== undefined) return { denied: stopped, reason: 'fallback_failed' };
    if (held.some((l) => l.name === `${ALLOWED_PREFIX}${id}`)) return { allowed: true };
  } catch {
    // fail open
  }
  return undefined;
}

/** Hold a marker lock until this iframe unloads: it lasts one page load. */
function holdMarker(locks: Locks | undefined, name: string): void {
  if (!locks) return;
  try {
    void locks.request(name, { mode: 'shared' }, () => new Promise<void>(() => {})).catch(() => undefined);
  } catch {
    // Memory and the localStorage memo still hold the verdict.
  }
}

function recordVerdict(key: DenialKey, verdict: FlightVerdict, locks: Locks | undefined): void {
  const id = keyId(key);
  if (verdict === 'denied') {
    const at = Date.now();
    deniedThisLoad.set(id, at);
    holdMarker(locks, `${DENIED_PREFIX}${id}@${at}`);
  } else if (verdict === 'stopped') {
    const at = Date.now();
    stoppedThisLoad.set(id, at);
    holdMarker(locks, `${STOPPED_PREFIX}${id}@${at}`);
  } else if (verdict === 'allowed') {
    allowedThisLoad.add(id);
    holdMarker(locks, `${ALLOWED_PREFIX}${id}`);
  }
}

/** Try to take the flight lock without waiting; hold it until `ended`. */
function tryLead(locks: Locks, name: string, ended: Promise<void>): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    locks.request(name, { ifAvailable: true }, async (lock) => {
      resolve(Boolean(lock));
      if (lock) await ended;
    }).catch(reject);
  });
}

/**
 * Join the page's upload attempt for this key. Returns as leader (upload, then
 * settle), with a known verdict (skip on a denial), or as a non-leader that
 * may upload (a leader was allowed).
 */
export async function joinDenialFlight(
  key: DenialKey,
  opts: { locks?: Locks; holdMs?: number } = {},
): Promise<DenialFlight> {
  const id = keyId(key);
  const name = `${FLIGHT_PREFIX}${id}`;
  const holdMs = opts.holdMs ?? LEADER_HOLD_MS;
  const locks = safeLocks(opts.locks);
  let waited = false;
  const done = (v: PageVerdict): DenialFlight => ({
    lead: false,
    waited,
    deniedAt: v && 'denied' in v ? v.denied : undefined,
    ...(v && 'denied' in v ? { reason: v.reason } : {}),
    settle: noop,
  });

  for (;;) {
    // This realm first, synchronously: its verdicts, then its own attempt.
    const seen = realmVerdict(key);
    if (seen) return done(seen);
    const local = inFlight.get(id);
    if (local) {
      waited = true;
      await local;
      continue;
    }
    const known = await pageVerdict(key, locks);
    if (known) return done(known);
    if (inFlight.has(id)) continue; // another call here started leading meanwhile

    // Synchronous from here to inFlight.set: one leader per realm.
    let end!: () => void;
    const ended = new Promise<void>((resolve) => { end = resolve; });
    inFlight.set(id, ended);
    let settled = false;
    // Stop holding the others; a later settle still records the verdict.
    const release = () => {
      clearTimeout(holdTimer);
      if (inFlight.get(id) === ended) inFlight.delete(id);
      end();
    };
    const holdTimer = setTimeout(release, holdMs);
    const leader: DenialFlight = {
      lead: true,
      waited,
      settle(verdict: FlightVerdict) {
        if (settled) return;
        settled = true;
        recordVerdict(key, verdict, locks);
        release();
      },
    };
    if (!locks) return leader;

    let isLeader: boolean;
    try {
      isLeader = await tryLead(locks, name, ended);
    } catch {
      return leader; // lock manager refused: fail open, upload as before
    }
    if (isLeader) {
      // A leader that just finished may have recorded its verdict between our
      // look and our lock: look once more while holding the lock.
      const after = await pageVerdict(key, locks);
      if (!after) return leader;
      settled = true;
      release();
      return done(after);
    }
    settled = true;
    release();

    // Another iframe leads. A shared request is granted once its exclusive
    // hold ends (settle, unload or LEADER_HOLD_MS); release it at once and
    // look again. No timeout here: giving up while the leader still runs is
    // what let every waiting macro upload at once.
    waited = true;
    try {
      await locks.request(name, { mode: 'shared' }, () => undefined);
    } catch {
      return done(undefined); // lock manager refused: fail open
    }
  }
}

export interface UploadDenialCheck {
  /** Skip the upload: the denial is known, why, and from where. */
  denial?: { deniedAt: number; reason: SkipReason; source: 'memo' | 'in_flight' };
  /** Upload and lead: settle it with the verdict when the attempt ends. */
  flight?: DenialFlight;
}

/**
 * Before a view-time backup upload: is a denial known for this key? Checks
 * this realm's memory, then the 24 h localStorage memo, then joins the page's
 * flight. With neither field set, upload without leading.
 */
export async function checkUploadDenial(key: DenialKey): Promise<UploadDenialCheck> {
  const seen = realmVerdict(key);
  if (seen && 'denied' in seen) return { denial: { deniedAt: seen.denied, reason: seen.reason, source: 'in_flight' } };
  const memo = isUploadDenied(key);
  if (memo) return { denial: { deniedAt: memo.deniedAt, reason: 'permission_denied', source: 'memo' } };
  const flight = await joinDenialFlight(key);
  if (flight.deniedAt !== undefined) {
    return { denial: { deniedAt: flight.deniedAt, reason: flight.reason ?? 'permission_denied', source: 'in_flight' } };
  }
  const memoAfterWait = flight.waited ? isUploadDenied(key)?.deniedAt : undefined;
  if (memoAfterWait !== undefined) {
    flight.settle('none');
    return { denial: { deniedAt: memoAfterWait, reason: 'permission_denied', source: 'in_flight' } };
  }
  return flight.lead ? { flight } : {};
}

/** Test-only: forget this realm's verdicts and attempts. */
export function _resetForTesting(): void {
  deniedThisLoad.clear();
  stoppedThisLoad.clear();
  allowedThisLoad.clear();
  inFlight.clear();
}
