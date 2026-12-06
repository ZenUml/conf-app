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
 * the app fallback): every other macro skips. 'allowed' (the upload worked):
 * every other macro runs its own upload at once, since each macro has its own
 * attachment. No verdict (capture error, 429, 5xx, 404): the flight passes to
 * the next macro, so a 5xx on the first macro does not release a burst of
 * 403s from the rest. Everything fails open: no Web Locks, a lock error, or
 * waiting longer than FLIGHT_WAIT_MS in total means "upload as before".
 */
import { DENIAL_TTL_MS, isUploadDenied, type DenialKey } from './permissionDenialMemo';

const FLIGHT_PREFIX = 'zenuml:attachment:denial-flight:';
const DENIED_PREFIX = 'zenuml:attachment:denied-this-load:';
const ALLOWED_PREFIX = 'zenuml:attachment:allowed-this-load:';
/** Total wait budget. A capture plus user upload plus app fallback takes 3–10 s. */
export const FLIGHT_WAIT_MS = 20_000;

export type FlightVerdict = 'denied' | 'allowed' | 'none';

type Locks = Pick<LockManager, 'request' | 'query'>;

/** Verdicts seen in this realm on this page load: key -> when. */
const deniedThisLoad = new Map<string, number>();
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
  return live(deniedThisLoad.get(keyId(key)));
}

type PageVerdict = { denied: number } | { allowed: true } | undefined;

function realmVerdict(key: DenialKey): PageVerdict {
  const local = deniedInThisLoad(key);
  if (local !== undefined) return { denied: local };
  return allowedThisLoad.has(keyId(key)) ? { allowed: true } : undefined;
}

/** Verdict already reached on this page load, by this realm or another iframe. */
async function pageVerdict(key: DenialKey, locks: Locks | undefined): Promise<PageVerdict> {
  const id = keyId(key);
  const local = realmVerdict(key);
  if (local) return local;
  if (!locks || typeof locks.query !== 'function') return undefined;
  try {
    const held = (await locks.query()).held ?? [];
    const deniedPrefix = `${DENIED_PREFIX}${id}@`;
    const denied = held.find((l) => l.name?.startsWith(deniedPrefix));
    if (denied?.name) {
      const at = live(Number(denied.name.slice(deniedPrefix.length)));
      if (at !== undefined) return { denied: at };
    }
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
 * settle), with a known denial (skip), or as a non-leader that may upload (a
 * leader was allowed, or the wait budget ran out).
 */
export async function joinDenialFlight(
  key: DenialKey,
  opts: { locks?: Locks; waitMs?: number } = {},
): Promise<DenialFlight> {
  const id = keyId(key);
  const name = `${FLIGHT_PREFIX}${id}`;
  const deadline = Date.now() + (opts.waitMs ?? FLIGHT_WAIT_MS);
  const locks = safeLocks(opts.locks);
  let waited = false;
  const done = (v: PageVerdict): DenialFlight => ({
    lead: false,
    waited,
    deniedAt: v && 'denied' in v ? v.denied : undefined,
    settle: noop,
  });

  for (;;) {
    // This realm first, synchronously: its verdicts, then its own attempt.
    const seen = realmVerdict(key);
    if (seen) return done(seen);
    const local = inFlight.get(id);
    if (local) {
      if (Date.now() >= deadline) return done(undefined); // fail open
      waited = true;
      await withTimeout(local, deadline - Date.now());
      continue;
    }
    const known = await pageVerdict(key, locks);
    if (known) return done(known);
    if (Date.now() >= deadline) return done(undefined); // fail open
    if (inFlight.has(id)) continue; // another call here started leading meanwhile

    // Synchronous from here to inFlight.set: one leader per realm.
    let end!: () => void;
    const ended = new Promise<void>((resolve) => { end = resolve; });
    inFlight.set(id, ended);
    let settled = false;
    const finish = () => {
      settled = true;
      if (inFlight.get(id) === ended) inFlight.delete(id);
      end();
    };
    const leader: DenialFlight = {
      lead: true,
      waited,
      settle(verdict: FlightVerdict) {
        if (settled) return;
        recordVerdict(key, verdict, locks);
        finish();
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
      finish();
      return done(after);
    }
    finish();

    // Another iframe leads. A shared request is granted once its exclusive
    // hold ends; release it at once and look again.
    waited = true;
    await withTimeout(locks.request(name, { mode: 'shared' }, () => undefined), deadline - Date.now());
  }
}

export interface UploadDenialCheck {
  /** Skip the upload: the denial is known, from where. */
  denial?: { deniedAt: number; source: 'memo' | 'in_flight' };
  /** Upload and lead: settle it with the verdict when the attempt ends. */
  flight?: DenialFlight;
}

/**
 * Before a view-time backup upload: is a denial known for this key? Checks
 * this realm's memory, then the 24 h localStorage memo, then joins the page's
 * flight. With neither field set, upload without leading.
 */
export async function checkUploadDenial(key: DenialKey): Promise<UploadDenialCheck> {
  const seenAt = deniedInThisLoad(key);
  if (seenAt !== undefined) return { denial: { deniedAt: seenAt, source: 'in_flight' } };
  const memo = isUploadDenied(key);
  if (memo) return { denial: { deniedAt: memo.deniedAt, source: 'memo' } };
  const flight = await joinDenialFlight(key);
  const deniedAt = flight.deniedAt ?? (flight.waited ? isUploadDenied(key)?.deniedAt : undefined);
  if (deniedAt !== undefined) {
    flight.settle('none');
    return { denial: { deniedAt, source: 'in_flight' } };
  }
  return flight.lead ? { flight } : {};
}

/** Test-only: forget this realm's verdicts and attempts. */
export function _resetForTesting(): void {
  deniedThisLoad.clear();
  allowedThisLoad.clear();
  inFlight.clear();
}
