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
const receipt = { eventType: 'macro_viewed', idempotencyKey: KEY };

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
