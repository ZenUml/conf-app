import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet, onRequestPut } from '../../functions/api/csat-followup';
import { LITE_APP_ID } from '../../functions/metrics-cache/snapshot/common';

/**
 * The team-reply notice from page open to showCount: the real page-banner host,
 * component, client and API handlers over the real D1 migration in SQLite. Only
 * the network is simulated: the server acts when the request arrives and the
 * answer takes `delay` ms, so a count can land while its answer is still on the way.
 */
const h = vi.hoisted(() => ({
  callRemote: vi.fn(),
  track: vi.fn(),
  close: vi.fn(),
  prepare: vi.fn(),
  higher: vi.fn(),
  whatsNew: vi.fn(),
}));

vi.mock('@/utils/requestUtil', () => ({ callRemote: h.callRemote }));
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: h.track, trackBeforeCommit: vi.fn() }));
vi.mock('@forge/bridge', () => ({ view: { close: h.close } }));
vi.mock('@/model/globals', () => ({ default: { apWrapper: { initializeContext: h.prepare } } }));
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: { cloudId: 'site-1', accountId: 'viewer-1' } },
  getContext: vi.fn(async () => ({ moduleKey: 'zenuml-page-banner', extension: { type: 'confluence:pageBanner' } })),
  isEditorMode: vi.fn(async () => false),
  isFullscreenMode: vi.fn(async () => false),
  isExportEntry: vi.fn(async () => false),
  isInserting: vi.fn(async () => false),
  isConfiguring: vi.fn(async () => false),
  getView: vi.fn(async () => ({ close: h.close })),
  openModal: vi.fn(),
  openUrl: vi.fn(),
}));
vi.mock('@/utils/banners/priority', () => ({
  higherPriorityBannerPending: () => null,
  resolveHigherPriorityBanner: async () => ({ choice: h.higher() }),
}));
vi.mock('@/utils/byline/unplacedMarker', () => ({ deriveUnplacedIdentity: vi.fn(), isUnplacedBannerCandidate: () => false }));
vi.mock('@/utils/insertHint', () => ({ isInsertHintPendingNow: () => false }));
vi.mock('@/utils/whatsNew/state', () => ({ whatsNewCandidate: h.whatsNew, markWhatsNewAudience: vi.fn() }));
vi.mock('@/components/WhatsNew/WhatsNewBanner.vue', () => ({ default: { render: () => 'another banner' } }));
vi.mock('@/components/UpgradePrompt/PaywallWarningBanner.vue', () => ({ default: { render: () => 'paywall banner' } }));
vi.mock('@/utils/banners/appPageYield', () => ({ paywallYieldsToAppPage: async () => false }));
vi.mock('@/utils/analytics/renderPerf', () => ({
  markAppEntry: vi.fn(),
  markContentSource: vi.fn(),
  time: vi.fn(async (_phase, action) => action()),
}));
vi.mock('@/utils/paywall/spaceAdminProbe', () => ({ maybeProbeSpaceAdmin: vi.fn() }));
vi.mock('@/utils/firstSeen/firstSeenPing', () => ({ maybeSendFirstSeenPing: vi.fn() }));
vi.mock('@/utils/pageEditorOpened', () => ({ maybeSendPageEditorOpened: vi.fn() }));
vi.mock('@/utils/prefetch/throttle', () => ({ isPrefetchDue: () => false }));
vi.mock('@/features/targetedSurvey/survey', () => ({ loadTargetedSurvey: vi.fn(async () => null) }));
vi.mock('@/features/titleDraft/offer', () => ({ maybeOfferTitleDraft: vi.fn(async () => false) }));
vi.mock('@/features/liteWelcome/host', () => ({ maybeOpenLiteWelcome: vi.fn(async () => false) }));
vi.mock('@/features/liteWelcome/skipTelemetry', () => ({
  welcomeSkipTelemetry: () => ({ report: vi.fn(() => false), remember: vi.fn(), forget: vi.fn(), flush: vi.fn() }),
}));
// Unreached import graphs, mocked for the cold import time only.
vi.mock('./aiAide', () => ({ handleAiAideRoute: vi.fn() }));
vi.mock('@/utils/paywall/mountPaywallGate', () => ({ tryFullscreenViewerPaywall: vi.fn(), tryPageEditorPaywall: vi.fn() }));
vi.mock('@/model/ContentProvider/Persistence', () => ({ saveToPlatform: vi.fn() }));
vi.mock('@/mount-root', () => ({ mountRoot: vi.fn() }));
vi.mock('@/features/feedback/mountFeedback', () => ({ installFeedbackHost: vi.fn() }));
vi.mock('@/EventBus', () => ({ default: { $on: vi.fn(), $emit: vi.fn() } }));

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const REFERENCE = 'CSF-0123456789AB';
const PREVIEW = 'Synthetic team answer';
let db: InstanceType<typeof DatabaseSync>;
let switchValue: string;
let delay: { GET: number; PUT: number };
/** Replaces the client's answer to one PUT, after the server handled it or instead of it. */
let putFault: 'answer-lost' | 'not-delivered' | undefined;
let requests: Array<{ method: string; body: unknown }>;
let visibility: DocumentVisibilityState;
const pages: HTMLElement[] = [];
/** Page-banner hosts that are still choosing a banner. */
const running = new Set<Promise<unknown>>();

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function server(method: 'GET' | 'PUT', body: unknown, forgeAppId = LITE_APP_ID) {
  const handler = method === 'GET' ? onRequestGet : onRequestPut;
  const response = await handler({
    request: new Request('https://backend.invalid/api/csat-followup', method === 'GET' ? {} : { method, body: JSON.stringify(body) }),
    env: {
      KV_FEATURE_FLAGS: { get: async () => switchValue },
      DB: { prepare: (sql: string) => ({ bind: (...values: string[]) => ({ first: async () => db.prepare(sql).get(...values) ?? null }) }) },
    },
    data: { forgeContext: { cloudId: 'site-1', accountId: 'viewer-1', installationId: 'install-1', forgeAppId } },
  } as unknown as Parameters<typeof handler>[0]);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function teamReply(body = PREVIEW) {
  db.prepare("INSERT INTO CsatMessage (conversationId, submissionId, author, body) VALUES (1, ?, 'team', ?)").run(crypto.randomUUID(), body);
}
const showCount = () => (db.prepare('SELECT showCount FROM CsatConversation').get() as { showCount: number }).showCount;
const displayedEvents = () => h.track.mock.calls.filter(([name]) => name === 'csat_reply_displayed');
const puts = () => requests.filter(({ method }) => method === 'PUT');
const showsNotice = (page: HTMLElement) => page.textContent?.includes('replied to your feedback') ?? false;

/** Fake time, with the real dynamic imports settled between the steps. */
async function elapse(ms: number) {
  for (let left = ms; left > 0; left -= 100) {
    await vi.advanceTimersByTimeAsync(Math.min(100, left));
    await vi.dynamicImportSettled();
  }
}

async function openPage() {
  document.getElementById('app')?.removeAttribute('id');
  const page = document.createElement('div');
  page.id = 'app';
  document.body.appendChild(page);
  pages.push(page);
  vi.resetModules();
  const host = import('@/forgeIndex').then(module => module.default).finally(() => running.delete(host));
  running.add(host);
  await vi.dynamicImportSettled();
  return page;
}

function leavePage(page: HTMLElement) {
  (page as HTMLElement & { __vue_app__?: { unmount(): void } }).__vue_app__?.unmount();
  page.remove();
}

function setVisibility(state: DocumentVisibilityState) {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

// The first import of these graphs compiles them; keep that out of the test timeouts.
// Importing forgeIndex also runs the host once, so wait for that run to end.
beforeAll(async () => {
  await import('@/components/CSAT/CsatBanner.vue');
  await (await import('@/forgeIndex')).default;
}, 60_000);

beforeEach(() => {
  vi.stubEnv('PRODUCT_TYPE', 'lite');
  vi.useFakeTimers();
  localStorage.clear();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  switchValue = 'on';
  delay = { GET: 0, PUT: 0 };
  putFault = undefined;
  requests = [];
  h.track.mockReset();
  h.close.mockReset();
  h.prepare.mockReset().mockResolvedValue(undefined);
  h.higher.mockReset().mockReturnValue(null);
  h.whatsNew.mockReset().mockReturnValue(null);
  h.callRemote.mockReset().mockImplementation(async (_url: string, method: 'GET' | 'PUT', body: unknown) => {
    requests.push({ method, body });
    if (method === 'PUT' && putFault === 'not-delivered') throw new Error('offline');
    const answer = await server(method, body);
    await sleep(delay[method]);
    if (method === 'PUT' && putFault === 'answer-lost') throw new Error('connection lost');
    return answer;
  });
  db = new DatabaseSync(':memory:');
  db.exec(readFileSync('functions/migrations/0046_csat_conversation.sql', 'utf8'));
  db.prepare("INSERT INTO CsatConversation (id, reference, cloudId, accountId, product, score) VALUES (1, ?, 'site-1', 'viewer-1', 'lite', 2)").run(REFERENCE);
  teamReply();
});

afterEach(async () => {
  // A host left running would close or draw its page during the next test.
  while (running.size) await elapse(1000);
  pages.splice(0).forEach(leavePage);
  db.close();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('CSAT reply notice on slow pages', { timeout: 20_000 }, () => {
  // GET and PUT answer times in ms. 800/800 exceeds 1.5 s only as a sum.
  it.each([
    [0, 0], [100, 100], [100, 1600], [800, 800], [1600, 100], [1600, 1600],
  ])('GET %i ms, PUT %i ms: four visits show and count 1, 2, 3, 3', async (get, put) => {
    delay = { GET: get, PUT: put };
    const shown: number[] = [];
    const counted: number[] = [];
    let total = 0;
    for (let visit = 0; visit < 4; visit++) {
      const page = await openPage();
      await elapse(get + put + 300);
      if (showsNotice(page)) total++;
      shown.push(total);
      counted.push(showCount());
      leavePage(page);
      await elapse(800);
    }
    expect({ shown, counted }).toEqual({ shown: [1, 2, 3, 3], counted: [1, 2, 3, 3] });
  });

  it('counts and reports a showing when the notice appears, not when the lookup answers', async () => {
    delay = { GET: 2000, PUT: 0 };
    const page = await openPage();
    await elapse(1900);
    expect(showsNotice(page)).toBe(false);
    expect(showCount()).toBe(0);
    expect(displayedEvents()).toEqual([]);
    await elapse(200);
    expect(showsNotice(page)).toBe(true);
    expect(showCount()).toBe(1);
    expect(puts()).toEqual([{ method: 'PUT', body: { reference: REFERENCE, replyId: 1 } }]);
    // The complete property list: no preview, reference, email or other content.
    expect(displayedEvents()).toEqual([['csat_reply_displayed', {
      feature_area: 'feedback', surface: 'page_banner', csat_reply_late: true, csat_reply_wait_ms: expect.any(Number),
    }]]);
    const { csat_reply_wait_ms: waitMs } = displayedEvents()[0][1];
    expect(waitMs).toBeGreaterThanOrEqual(2000);
    expect(waitMs).toBeLessThanOrEqual(2100);
    expect(h.close).not.toHaveBeenCalled();
  });

  it('marks a reply that met the deadline as not late', async () => {
    delay = { GET: 100, PUT: 0 };
    await openPage();
    await elapse(300);
    expect(displayedEvents()).toEqual([['csat_reply_displayed', expect.objectContaining({ csat_reply_late: false })]]);
  });

  it('keeps the slot for a known reply while the component is slow to prepare', async () => {
    h.whatsNew.mockReturnValue({ id: 'release' });
    h.prepare.mockImplementationOnce(() => sleep(3000));
    const page = await openPage();
    await elapse(2900);
    expect(page.textContent).toBe('');
    expect(showCount()).toBe(0);
    await elapse(300);
    expect(showsNotice(page)).toBe(true);
    expect(showCount()).toBe(1);
  });

  it('neither counts nor reports a notice whose container left the page', async () => {
    h.prepare.mockImplementationOnce(() => sleep(500));
    const page = await openPage();
    await elapse(200);
    page.remove();
    await elapse(1000);
    expect(puts()).toEqual([]);
    expect(showCount()).toBe(0);
    expect(displayedEvents()).toEqual([]);
  });

  it.each([
    ['answer-lost', 1],
    ['not-delivered', 0],
  ] as const)('keeps the notice and does not retry when the count request fails: %s', async (fault, counted) => {
    putFault = fault;
    const page = await openPage();
    await elapse(10_000);
    expect(showsNotice(page)).toBe(true);
    expect(puts()).toHaveLength(1);
    expect(showCount()).toBe(counted);
    expect(displayedEvents()).toHaveLength(1);
  });

  it('waits for the tab to be visible before it counts and reports, once', async () => {
    visibility = 'hidden';
    const page = await openPage();
    await elapse(5000);
    expect(showsNotice(page)).toBe(true);
    expect(showCount()).toBe(0);
    expect(displayedEvents()).toEqual([]);
    for (const state of ['visible', 'hidden', 'visible'] as const) setVisibility(state);
    await elapse(100);
    expect(showCount()).toBe(1);
    expect(puts()).toHaveLength(1);
    expect(displayedEvents()).toHaveLength(1);
  });

  it('never counts a notice that was only ever in a background tab', async () => {
    visibility = 'hidden';
    const page = await openPage();
    await elapse(500);
    leavePage(page);
    setVisibility('visible');
    await elapse(100);
    expect(showCount()).toBe(0);
    expect(displayedEvents()).toEqual([]);
  });

  it('can exceed three showings by one for each extra page opened at the same time', async () => {
    db.exec('UPDATE CsatConversation SET showCount = 2');
    delay = { GET: 500, PUT: 0 };
    const first = await openPage();
    const second = await openPage();
    await elapse(800);
    expect([first, second].map(showsNotice)).toEqual([true, true]);
    expect(displayedEvents()).toHaveLength(2);
    expect(showCount()).toBe(3);
  });

  it('shows and counts nothing while the switch is off', async () => {
    switchValue = 'off';
    const page = await openPage();
    await elapse(500);
    expect(showsNotice(page)).toBe(false);
    expect(h.close).toHaveBeenCalledOnce();
    expect(puts()).toEqual([]);
    expect(showCount()).toBe(0);
    expect(displayedEvents()).toEqual([]);
  });

  it('does not count a new reply for a notice that shows the previous one', async () => {
    h.prepare.mockImplementationOnce(() => sleep(500));
    const page = await openPage();
    await elapse(200);
    teamReply('A newer synthetic answer');
    await elapse(600);
    expect(page.textContent).toContain(PREVIEW);
    expect(puts()).toHaveLength(1);
    expect(showCount()).toBe(0);
  });

  it('lets another banner have the slot at 1.5 s, then holds the slot for the reply on the next visit', async () => {
    h.whatsNew.mockReturnValue({ id: 'release' });
    delay = { GET: 3000, PUT: 0 };
    const first = await openPage();
    await elapse(1400);
    expect(first.textContent).toBe('');
    await elapse(200);
    expect(first.textContent).toBe('another banner');
    await elapse(2000);
    expect(first.textContent).toBe('another banner');
    expect(showCount()).toBe(0);
    const stored = JSON.stringify({ ...localStorage });
    expect(stored).toContain('zenuml.csatReplyWaiting:lite:site-1:viewer-1');
    expect(stored).not.toContain(REFERENCE);
    expect(stored).not.toContain(PREVIEW);
    leavePage(first);

    const second = await openPage();
    await elapse(2900);
    expect(second.textContent).toBe('');
    await elapse(300);
    expect(showsNotice(second)).toBe(true);
    expect(showCount()).toBe(1);
    expect(localStorage).toHaveLength(0);
  });

  it.each([
    ['clears the marker when the server has no reply', () => { switchValue = 'off'; }, 3000, 0],
    ['keeps the marker when the lookup gets no answer in 8 s', () => {}, 60_000, 1],
  ])('%s, and gives the slot to the other banner', async (_name, arrange, get, markers) => {
    localStorage.setItem('zenuml.csatReplyWaiting:lite:site-1:viewer-1', '1');
    h.whatsNew.mockReturnValue({ id: 'release' });
    arrange();
    delay = { GET: get, PUT: 0 };
    const page = await openPage();
    await elapse(Math.min(get, 8000) - 100);
    expect(page.textContent).toBe('');
    await elapse(300);
    expect(page.textContent).toBe('another banner');
    expect(localStorage).toHaveLength(markers);
  });

  it('closes an empty banner 8 s after a lookup that never answers', async () => {
    delay = { GET: 60_000, PUT: 0 };
    await openPage();
    await elapse(7900);
    expect(h.close).not.toHaveBeenCalled();
    await elapse(200);
    expect(h.close).toHaveBeenCalledOnce();
  });

  it.each(['paywall', 'team-share'])('does not look up a reply under the %s banner', async choice => {
    h.higher.mockReturnValue(choice);
    await openPage();
    await elapse(100);
    expect(requests).toEqual([]);
  });

  it.each([[600, 600], [60_000, 1500]])('Dismiss with a %i ms count request closes the iframe after %i ms', async (put, closesAt) => {
    delay = { GET: 0, PUT: put };
    const page = await openPage();
    await elapse(100);
    [...page.querySelectorAll('button')].find(button => button.textContent === 'Dismiss')!.click();
    await elapse(100);
    expect(showsNotice(page)).toBe(false);
    await elapse(closesAt - 300);
    expect(h.close).not.toHaveBeenCalled();
    await elapse(300);
    expect(h.close).toHaveBeenCalledOnce();
    expect(showCount()).toBe(1);
  });

  it('closes quietly on a backend that does not send the notice with the lookup yet', async () => {
    h.callRemote.mockImplementation(async (_url: string, method: string) => {
      requests.push({ method, body: undefined });
      return { pending: true };
    });
    const page = await openPage();
    await elapse(300);
    expect(page.textContent).toBe('');
    expect(h.close).toHaveBeenCalledOnce();
    expect(requests.map(({ method }) => method)).toEqual(['GET']);
  });
});
