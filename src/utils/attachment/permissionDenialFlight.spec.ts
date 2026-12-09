import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeLockManager } from '../../../tests/fakeLockManager';
import { _resetForTesting, deniedInThisLoad, joinDenialFlight, STOPPED_MARKER_TTL_MS } from './permissionDenialFlight';

const key = { siteKey: 'cloud-1', pageId: 'page-1', accountId: 'acc-1' };
const FLIGHT = 'zenuml:attachment:denial-flight:cloud-1:page-1:acc-1';

// Each macro iframe has its own copy of this module; load one per "iframe".
async function loadIframe() {
  vi.resetModules();
  return import('./permissionDenialFlight');
}

describe('permissionDenialFlight', () => {
  beforeEach(() => _resetForTesting());
  afterEach(() => vi.useRealTimers());

  it('makes the first caller the leader and shares its denial with the waiting iframes', async () => {
    const locks = new FakeLockManager();
    const [a, b, c] = [await loadIframe(), await loadIframe(), await loadIframe()];

    const leader = await a.joinDenialFlight(key, { locks });
    expect(leader).toMatchObject({ lead: true, waited: false });
    const waiting = [b.joinDenialFlight(key, { locks }), c.joinDenialFlight(key, { locks })];

    leader.settle('denied');

    for (const f of await Promise.all(waiting)) {
      expect(f).toMatchObject({ lead: false, waited: true, deniedAt: expect.any(Number) });
    }
  });

  it('tells late iframes on the same page load about the denial without a wait', async () => {
    const locks = new FakeLockManager();
    (await (await loadIframe()).joinDenialFlight(key, { locks })).settle('denied');

    const late = await (await loadIframe()).joinDenialFlight(key, { locks });
    expect(late).toMatchObject({ lead: false, waited: false, deniedAt: expect.any(Number) });
    expect(locks.heldCount(FLIGHT)).toBe(0);
  });

  it('after an allowed upload releases every waiting iframe to upload, none leading', async () => {
    const locks = new FakeLockManager();
    const [a, b, c] = [await loadIframe(), await loadIframe(), await loadIframe()];
    const leader = await a.joinDenialFlight(key, { locks });
    const waiting = [b.joinDenialFlight(key, { locks }), c.joinDenialFlight(key, { locks })];

    leader.settle('allowed');

    for (const f of await Promise.all(waiting)) {
      expect(f).toMatchObject({ lead: false, waited: true, deniedAt: undefined });
    }
    expect(locks.heldCount(FLIGHT)).toBe(0);
  });

  it('passes the lead to one waiting iframe when the leader ends without a verdict', async () => {
    const locks = new FakeLockManager();
    const [a, b, c] = [await loadIframe(), await loadIframe(), await loadIframe()];
    const first = await a.joinDenialFlight(key, { locks });
    const pending = [b.joinDenialFlight(key, { locks }), c.joinDenialFlight(key, { locks })];

    first.settle('none');
    const second = await Promise.race(pending);
    expect(second).toMatchObject({ lead: true, waited: true });

    second.settle('denied');
    const results = await Promise.all(pending);
    expect(results.filter((f) => f.lead)).toHaveLength(1);
    expect(results.filter((f) => f.deniedAt !== undefined)).toHaveLength(1);
  });

  it('keeps waiting while the leader runs, then takes the lead after the hold limit', async () => {
    vi.useFakeTimers();
    const locks = new FakeLockManager();
    const [a, b] = [await loadIframe(), await loadIframe()];
    const first = await a.joinDenialFlight(key, { locks, holdMs: 60_000 });

    let result: Awaited<ReturnType<typeof joinDenialFlight>> | undefined;
    void b.joinDenialFlight(key, { locks }).then((f) => { result = f; });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(result).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(result).toMatchObject({ lead: true, waited: true });

    // The first leader's late verdict still reaches macros that come later.
    first.settle('denied');
    result!.settle('none');
    const late = await (await loadIframe()).joinDenialFlight(key, { locks });
    expect(late).toMatchObject({ lead: false, deniedAt: expect.any(Number), reason: 'permission_denied' });
  });

  it('a stopped verdict makes the others skip on this page load, with its own reason', async () => {
    const locks = new FakeLockManager();
    const [a, b] = [await loadIframe(), await loadIframe()];
    const leader = await a.joinDenialFlight(key, { locks });
    const waiting = b.joinDenialFlight(key, { locks });

    leader.settle('stopped');

    expect(await waiting).toMatchObject({ lead: false, waited: true, deniedAt: expect.any(Number), reason: 'fallback_failed' });
    expect(a.deniedInThisLoad(key)).toBeUndefined();
    const late = await (await loadIframe()).joinDenialFlight(key, { locks });
    expect(late).toMatchObject({ lead: false, waited: false, reason: 'fallback_failed' });
  });

  // The marker lock is shared by every same-origin context, including a
  // second tab or a reload of the same page. A transient failure must not
  // stop backups there for long.
  it('a stopped verdict reaches only macros that join within STOPPED_MARKER_TTL_MS', async () => {
    vi.useFakeTimers();
    const locks = new FakeLockManager();
    const first = await (await loadIframe()).joinDenialFlight(key, { locks });
    first.settle('stopped');

    const soon = await (await loadIframe()).joinDenialFlight(key, { locks });
    expect(soon).toMatchObject({ lead: false, reason: 'fallback_failed' });

    await vi.advanceTimersByTimeAsync(STOPPED_MARKER_TTL_MS + 1);
    const otherLoad = await (await loadIframe()).joinDenialFlight(key, { locks });
    expect(otherLoad.lead).toBe(true);
  });

  it('keeps keys apart: another page or account does not wait', async () => {
    const locks = new FakeLockManager();
    await joinDenialFlight(key, { locks });
    const otherPage = await (await loadIframe()).joinDenialFlight({ ...key, pageId: 'page-2' }, { locks });
    const otherAccount = await (await loadIframe()).joinDenialFlight({ ...key, accountId: 'acc-2' }, { locks });
    expect(otherPage).toMatchObject({ lead: true, waited: false });
    expect(otherAccount).toMatchObject({ lead: true, waited: false });
  });

  it('without Web Locks still coordinates calls in one iframe and remembers the denial', async () => {
    const noLocks = { request: undefined } as unknown as LockManager;
    const leader = await joinDenialFlight(key, { locks: noLocks });
    const waiting = joinDenialFlight(key, { locks: noLocks });
    leader.settle('denied');

    expect(await waiting).toMatchObject({ lead: false, waited: true, deniedAt: expect.any(Number) });
    expect(deniedInThisLoad(key)).toEqual(expect.any(Number));
  });

  it('fails open when the lock manager throws', async () => {
    const throwing = {
      request: () => { throw new DOMException('denied', 'SecurityError'); },
      query: () => Promise.reject(new Error('no')),
    } as unknown as LockManager;
    const flight = await joinDenialFlight(key, { locks: throwing });
    expect(flight).toMatchObject({ lead: true, waited: false });
    expect(() => flight.settle('denied')).not.toThrow();
    expect(deniedInThisLoad(key)).toEqual(expect.any(Number));
  });
});
