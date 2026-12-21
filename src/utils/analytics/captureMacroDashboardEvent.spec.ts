// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MACRO_DASHBOARD_BATCH } from '@/lib/macroDashboardEvents';

const { callRemote, forgeGlobal } = vi.hoisted(() => ({
  callRemote: vi.fn(),
  forgeGlobal: {
    isForge: true,
    forgeContext: {
      cloudId: 'test-site',
      accountId: 'test-author',
      localId: 'test-macro',
      extension: { content: { id: 'test-page' } },
    },
  },
}));

vi.mock('@/utils/requestUtil', () => ({ callRemote }));
vi.mock('@/model/globals/forgeGlobal', () => ({ default: forgeGlobal }));

const KEY = 'f441afe4-ac39-4f22-9043-1c17d08bc437';
const START = Date.parse('2026-12-20T12:00:00.000Z');
const receipt = { eventType: 'macro_viewed', idempotencyKey: KEY, occurredAt: new Date(START).toISOString() };

async function loadFrame() {
  vi.resetModules();
  const frameDocument = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('document', frameDocument);
  return { frameDocument, ...(await import('./captureMacroDashboardEvent')) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  localStorage.clear();
  forgeGlobal.forgeContext.localId = 'test-macro';
  forgeGlobal.forgeContext.extension.content.id = 'test-page';
  callRemote.mockReset();
  callRemote.mockResolvedValue(undefined);
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(KEY);
  vi.stubGlobal('navigator', { locks: { request: async (_name: string, ...args: unknown[]) => {
    const callback = args.at(-1) as () => unknown;
    return callback();
  } } });
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('dashboard page queue recovery', () => {
  it.each([1_000, 31_000])('recovers the original receipt after returning at %i ms', async (returnAt) => {
    const first = await loadFrame();
    first.captureMacroDashboardEvent('macro_viewed');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(vi.getTimerCount()).toBe(1);
    expect(callRemote).not.toHaveBeenCalled();

    // The iframe is destroyed one second into the debounce. Its successor
    // loads fresh code but shares the browser partition's saved receipts.
    const stored = localStorage.getItem('zenuml.dashboardViews:test-site');
    expect(stored).toContain('test-macro');
    expect(localStorage.getItem('zenuml.dashboardPending:["test-site","test-page","test-author"]')).toContain(KEY);
    vi.clearAllTimers();
    vi.setSystemTime(START + returnAt);
    expect(vi.getTimerCount()).toBe(0);
    const returned = await loadFrame();
    expect(localStorage.getItem('zenuml.dashboardViews:test-site')).toBe(stored);
    returned.captureMacroDashboardEvent('macro_viewed');
    await vi.advanceTimersByTimeAsync(2_000);

    expect(callRemote).toHaveBeenCalledExactlyOnceWith('/forge-user-behavior', 'POST', {
      eventType: MACRO_DASHBOARD_BATCH,
      events: [receipt],
    });
    expect(crypto.randomUUID).toHaveBeenCalledTimes(1);
  });

  it('limits an outage to one POST from 100 waiting iframes on the same site', async () => {
    const locks = new Map<string, Promise<unknown>>();
    vi.stubGlobal('navigator', { locks: { request: (key: string, callback: () => unknown) => {
      const claim = (locks.get(key) ?? Promise.resolve()).then(callback);
      locks.set(key, claim.catch(() => undefined));
      return claim;
    } } });
    let keyCounter = 0;
    vi.mocked(crypto.randomUUID).mockImplementation(() => `00000000-0000-4000-8000-${String(++keyCounter).padStart(12, '0')}`);
    const frames = [];
    for (let i = 0; i < 100; i += 1) frames.push(await loadFrame());
    callRemote.mockRejectedValue(new Error('Remote offline'));
    for (const [i, frame] of frames.entries()) {
      forgeGlobal.forgeContext.localId = `macro-${i}`;
      frame.captureMacroDashboardEvent('macro_viewed');
    }
    await vi.advanceTimersByTimeAsync(2_000);
    expect(callRemote).toHaveBeenCalledTimes(1);
    expect(callRemote.mock.calls[0][2].events).toHaveLength(50);

    forgeGlobal.forgeContext.extension.content.id = 'second-page';
    forgeGlobal.forgeContext.localId = 'second-page-macro';
    const second = await loadFrame();
    second.captureMacroDashboardEvent('macro_viewed');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(callRemote).toHaveBeenCalledTimes(1);
    second.captureMacroDashboardEvent('macro_save_succeeded');
    await vi.advanceTimersByTimeAsync(1);
    expect(callRemote).toHaveBeenCalledTimes(1);

    vi.setSystemTime(START + 602_000);
    forgeGlobal.forgeContext.extension.content.id = 'test-page';
    forgeGlobal.forgeContext.localId = 'macro-0';
    const probe = await loadFrame();
    callRemote.mockResolvedValue(undefined);
    probe.captureMacroDashboardEvent('macro_viewed');
    await vi.advanceTimersByTimeAsync(1);
    expect(callRemote).toHaveBeenCalledTimes(2);
    expect(callRemote.mock.calls[1][2]).toEqual(callRemote.mock.calls[0][2]);

    probe.frameDocument.visibilityState = 'hidden';
    probe.frameDocument.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(1);
    expect(callRemote).toHaveBeenCalledTimes(2);

    const returned = await loadFrame();
    returned.captureMacroDashboardEvent('macro_viewed');
    await vi.advanceTimersByTimeAsync(1);
    expect(callRemote).toHaveBeenCalledTimes(3);
    expect(callRemote.mock.calls[2][2].events).toHaveLength(50);
  });

  it.each([
    ['2026-10-04T12:59:55.000Z', true],
    ['2026-10-04T13:00:00.000Z', false],
  ])('checks the Sydney expiry boundary at %s across daylight saving', async (revisitAt, retained) => {
    const capturedAt = '2026-10-02T14:05:00.000Z'; // 00:05 Saturday in Sydney.
    vi.setSystemTime(Date.parse(capturedAt));
    const first = await loadFrame();
    first.captureMacroDashboardEvent('macro_viewed');
    await vi.advanceTimersByTimeAsync(1_000);
    vi.clearAllTimers();
    vi.setSystemTime(Date.parse(revisitAt));
    vi.mocked(crypto.randomUUID).mockReturnValue('b3b29ae6-c7d4-4f8f-8da7-584476a46023');
    const returned = await loadFrame();
    returned.captureMacroDashboardEvent('macro_viewed');
    await vi.advanceTimersByTimeAsync(2_000);

    const sent = callRemote.mock.calls.flatMap(([, , body]) => body.events);
    expect(sent.some(event => event.idempotencyKey === KEY)).toBe(retained);
  });

  it('drops a queued view on revisit 45 days after the iframe was destroyed', async () => {
    const first = await loadFrame();
    first.captureMacroDashboardEvent('macro_viewed');
    await vi.advanceTimersByTimeAsync(1_000);
    vi.clearAllTimers();
    vi.setSystemTime(START + 45 * 86_400_000);
    const replacementKey = 'b3b29ae6-c7d4-4f8f-8da7-584476a46023';
    vi.mocked(crypto.randomUUID).mockReturnValue(replacementKey);
    const returned = await loadFrame();
    returned.captureMacroDashboardEvent('macro_viewed');
    await vi.advanceTimersByTimeAsync(2_000);

    expect(callRemote).toHaveBeenCalledOnce();
    expect(callRemote.mock.calls[0][2].events.map((e: { idempotencyKey: string }) => e.idempotencyKey))
      .toEqual([replacementKey]);
  });

  it('flushes on hide and a later visit finds the receipt acknowledged', async () => {
    const frame = await loadFrame();
    frame.captureMacroDashboardEvent('macro_viewed');
    await vi.advanceTimersByTimeAsync(500);
    expect(callRemote).not.toHaveBeenCalled();

    frame.frameDocument.visibilityState = 'hidden';
    frame.frameDocument.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(callRemote).toHaveBeenCalledExactlyOnceWith('/forge-user-behavior', 'POST', {
      eventType: MACRO_DASHBOARD_BATCH,
      events: [receipt],
    });

    const returned = await loadFrame();
    returned.captureMacroDashboardEvent('macro_viewed');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(callRemote).toHaveBeenCalledTimes(1);
  });

  it('replays the same UUID when an outgoing request lost its acknowledgement', async () => {
    callRemote.mockImplementationOnce(() => new Promise(() => {}));
    const frame = await loadFrame();
    frame.captureMacroDashboardEvent('macro_viewed');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(callRemote).toHaveBeenCalledTimes(1);

    // Destroyed frames release the Web Lock, even if the server had already
    // handled the POST. Its successor can now acquire it and retry.
    vi.clearAllTimers();
    vi.setSystemTime(START + 3_000);
    const returned = await loadFrame();
    returned.captureMacroDashboardEvent('macro_viewed');
    await vi.advanceTimersByTimeAsync(0);

    const batch = { eventType: MACRO_DASHBOARD_BATCH, events: [receipt] };
    expect(callRemote.mock.calls).toEqual([
      ['/forge-user-behavior', 'POST', batch],
      ['/forge-user-behavior', 'POST', batch],
    ]);
    expect(crypto.randomUUID).toHaveBeenCalledTimes(1);
  });
});
