import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeLockManager } from '../../../tests/fakeLockManager';
import { _resetForTesting, deniedInThisLoad, joinDenialFlight } from './permissionDenialFlight';

const key = { siteKey: 'cloud-1', pageId: 'page-1', accountId: 'acc-1' };

// Each macro iframe has its own copy of this module; load one per "iframe".
async function loadIframe() {
  vi.resetModules();
  return import('./permissionDenialFlight');
}

describe('permissionDenialFlight', () => {
  beforeEach(() => _resetForTesting());
  afterEach(() => vi.useRealTimers());

  it('makes the first caller on the page the leader and shares its denial with the waiting iframes', async () => {
    const locks = new FakeLockManager();
    const [a, b, c] = [await loadIframe(), await loadIframe(), await loadIframe()];

    const leader = await a.joinDenialFlight(key, { locks });
    expect(leader.waited).toBe(false);
    const waiting = [b.joinDenialFlight(key, { locks }), c.joinDenialFlight(key, { locks })];

    leader.settle(true);
    const followers = await Promise.all(waiting);

    for (const f of followers) {
      expect(f.waited).toBe(true);
      expect(f.deniedAt).toEqual(expect.any(Number));
    }
  });

  it('tells late iframes on the same page load about the denial without a wait', async () => {
    const locks = new FakeLockManager();
    const a = await loadIframe();
    (await a.joinDenialFlight(key, { locks })).settle(true);

    const late = await (await loadIframe()).joinDenialFlight(key, { locks });
    expect(late).toMatchObject({ waited: false, deniedAt: expect.any(Number) });
    expect(locks.heldCount('zenuml:attachment:denial-flight:cloud-1:page-1:acc-1')).toBe(0);
  });

  it('shares nothing but a denial: after any other outcome the waiting iframes upload', async () => {
    const locks = new FakeLockManager();
    const [a, b] = [await loadIframe(), await loadIframe()];
    const leader = await a.joinDenialFlight(key, { locks });
    const waiting = b.joinDenialFlight(key, { locks });

    leader.settle(false);

    expect(await waiting).toMatchObject({ waited: true, deniedAt: undefined });
  });

  it('does not wait longer than waitMs for a leader that never settles', async () => {
    vi.useFakeTimers();
    const locks = new FakeLockManager();
    const [a, b] = [await loadIframe(), await loadIframe()];
    await a.joinDenialFlight(key, { locks });

    const waiting = b.joinDenialFlight(key, { locks, waitMs: 1_000 });
    await vi.advanceTimersByTimeAsync(1_000);

    expect(await waiting).toMatchObject({ waited: true, deniedAt: undefined });
  });

  it('keeps keys apart: another page or account does not wait', async () => {
    const locks = new FakeLockManager();
    await joinDenialFlight(key, { locks });
    const otherPage = await (await loadIframe()).joinDenialFlight({ ...key, pageId: 'page-2' }, { locks });
    const otherAccount = await (await loadIframe()).joinDenialFlight({ ...key, accountId: 'acc-2' }, { locks });
    expect(otherPage.waited).toBe(false);
    expect(otherAccount.waited).toBe(false);
  });

  it('without Web Locks still coordinates calls in one iframe and remembers the denial', async () => {
    const noLocks = { request: undefined } as unknown as LockManager;
    const leader = await joinDenialFlight(key, { locks: noLocks });
    const waiting = joinDenialFlight(key, { locks: noLocks });
    leader.settle(true);

    expect(await waiting).toMatchObject({ waited: true, deniedAt: expect.any(Number) });
    expect(deniedInThisLoad(key)).toEqual(expect.any(Number));
  });

  it('fails open when the lock manager throws', async () => {
    const throwing = {
      request: () => { throw new DOMException('denied', 'SecurityError'); },
      query: () => Promise.reject(new Error('no')),
    } as unknown as LockManager;
    const flight = await joinDenialFlight(key, { locks: throwing });
    expect(flight.waited).toBe(false);
    expect(() => flight.settle(true)).not.toThrow();
    expect(deniedInThisLoad(key)).toEqual(expect.any(Number));
  });
});
