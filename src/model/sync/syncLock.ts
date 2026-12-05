// Review item 6: one background attempt per diagram per browser at a time,
// across every iframe of this origin (two macros pasted from one flagged
// macro, a view tab plus an editor tab). Web Locks when the browser has them
// (atomic across same-origin contexts); otherwise a localStorage lock with an
// expiry, written and read back (best effort).

const LOCK_TTL_MS = 2 * 60 * 1000;

export type LockedResult = { locked: true };

export async function withSyncLock<T>(name: string, fn: () => Promise<T>): Promise<T | LockedResult> {
  const locks: any = (globalThis.navigator as any)?.locks;
  if (locks?.request) {
    let ran = false;
    try {
      return await locks.request(name, { ifAvailable: true }, async (lock: unknown) => {
        if (!lock) return { locked: true } as LockedResult;
        ran = true;
        return fn();
      });
    } catch (e) {
      // Web Locks refused (sandboxed iframe): fall back to the storage lock,
      // unless the work itself ran and failed.
      if (ran) throw e;
    }
  }
  const key = `zenuml.syncLock.${name}`;
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    const held = localStorage.getItem(key);
    if (held && Date.now() - Number(held.split('-')[0]) < LOCK_TTL_MS) return { locked: true };
    localStorage.setItem(key, token);
    if (localStorage.getItem(key) !== token) return { locked: true };
  } catch {
    // no storage: run unlocked (nothing else could have kept a copy here)
    return fn();
  }
  try {
    return await fn();
  } finally {
    try {
      if (localStorage.getItem(key) === token) localStorage.removeItem(key);
    } catch {
      // noop
    }
  }
}

export function isLocked(r: unknown): r is LockedResult {
  return !!r && typeof r === 'object' && (r as any).locked === true;
}
