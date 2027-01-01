import { mount, enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import UnplacedDiagramsBanner from '@/components/Byline/UnplacedDiagramsBanner.vue';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { DiagramType } from '@/model/Diagram/Diagram';
import {
  DISMISSAL_QUIET_MS,
  MAX_BANNER_SHOWS,
  readUnplacedBannerMarker,
  recordUnplacedBannerDismissed,
  writeUnplacedMarker,
  isUnplacedBannerCandidate,
} from '@/utils/byline/unplacedMarker';

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }));

// The cross-user store. Its REST behaviour is covered in unplacedProperty.spec.ts.
const readUnplacedProperty = vi.hoisted(() => vi.fn());
const clearUnplacedProperty = vi.hoisted(() => vi.fn(async () => 'deleted'));
vi.mock('@/utils/byline/unplacedProperty', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/byline/unplacedProperty')>()),
  readUnplacedProperty,
  clearUnplacedProperty,
}));

// The cross-iframe half of the banner priority order.
const higherPriorityBannerPending = vi.hoisted(() => vi.fn(() => null as string | null));
const paywall = vi.hoisted(() => ({ unknown: false }));
vi.mock('@/utils/banners/priority', () => ({
  resolveHigherPriorityBanner: async () => ({
    choice: higherPriorityBannerPending(), ...(paywall.unknown ? { paywallUnknown: true } : {}),
  }),
}));

// The shared place-then-reload step. Its ordering (record rewritten before the
// reload, note withdrawn when the reload fails) is covered in placeDiagram.spec.
const placeDiagram = vi.hoisted(() =>
  vi.fn(async (_pageId: string, d: any, onPlaced?: () => any) => {
    await onPlaced?.();
    return { result: 'added', pageMacroCount: 1, placed: true, refused: false, message: null };
  }),
);
vi.mock('@/utils/byline/placeDiagram', () => ({ placeDiagram }));
const canPointToByline = vi.hoisted(() => vi.fn(async (_product?: string) => true));
vi.mock('@/utils/byline/bylineShown', () => ({ canPointToByline }));

// The modal's own behaviour is covered in PlacementPicker.spec. Here it answers
// at once with the default spot.
const CHOICE = vi.hoisted(() => ({
  placement: { index: 2, version: 7, after: 'a', before: null },
  position: 'end',
  blockCount: 2,
  defaultKept: true,
}));
const choosePlacement = vi.hoisted(() => vi.fn());
vi.mock('@/utils/byline/placementPicker', () => ({
  choosePlacement,
  PICKER_OPEN_FAILED_MESSAGE: "Couldn't open the page preview.",
  placementEventProps: (c: any) => ({
    placement_position: c.position,
    placement_block_count: c.blockCount,
    placement_default_kept: c.defaultKept,
  }),
}));

/** Make placeDiagram answer with one of its non-happy outcomes. */
const placeReturns = (result: string, over: Record<string, unknown> = {}) =>
  placeDiagram.mockImplementation(async (_p: string, _d: any, onPlaced?: () => any) => {
    const placed = result === 'added' || result === 'already_present';
    if (placed) await onPlaced?.();
    return {
      result,
      pageMacroCount: 1,
      placed,
      refused: result === 'forbidden',
      message: ({
        forbidden: 'You do not have permission to edit this page — copy the link and send it to someone who does.',
        conflict: 'Someone edited the page while we were adding it. Reload and try again.',
        failed: "Couldn't add it to the page. Try again, or copy the link and paste it into the editor.",
      } as any)[result] ?? null,
      ...over,
    };
  });

const apWrapper = vi.hoisted(() => ({
  referencedCustomContentIds: vi.fn(async () => [] as string[] | undefined),
}));
vi.mock('@/model/globals', () => ({ default: { apWrapper } }));

const viewClose = vi.hoisted(() => vi.fn(async () => {}));
const forgeGlobalMock = vi.hoisted(() => ({ forgeContext: {} as any }));
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: forgeGlobalMock,
  getView: vi.fn(async () => ({ close: viewClose })),
}));

vi.mock('@/utils/ContextParameters/ContextParameters', () => ({
  NO_SPACE_CONTEXT: 'no_space_context',
  getSpaceKey: () => 'SPACE',
  getClientDomain: () => 'example-tenant',
}));

const IDENTITY = { clientDomain: 'example-tenant', pageId: 'page-1' };
const FALLBACK = { viaProperty: false };
const STRAY = { id: 'cc-2', title: 'Login flow', diagramType: DiagramType.Sequence };
const SECOND = { id: 'cc-3', title: 'Retry path', diagramType: DiagramType.Mermaid };

const events = (name: string) =>
  vi.mocked(trackAnalyticsEvent).mock.calls.filter(([n]) => n === name);

/** Default source is the localStorage fallback, matching the shared host. */
async function mountBanner(props?: { source?: 'property' | 'marker' }) {
  const wrapper = mount(UnplacedDiagramsBanner, { props });
  await flushPromises();
  return wrapper;
}

/** What the byline recorded on the page itself. */
const propertyHolding = (entries: unknown[], total?: number) => ({
  status: 'ok',
  value: { entries, ...(total === undefined ? {} : { total }), updatedAt: '2026-08-30T00:00:00.000Z' },
  propertyId: '9001',
  version: 1,
});

describe('UnplacedDiagramsBanner', () => {
  enableAutoUnmount(afterEach);

  // These specs assert Lite's shape (every picker tile, confluence.zenuml.com
  // links); the unit-test build defaults PRODUCT_TYPE to 'full'.
  beforeEach(() => vi.stubEnv('PRODUCT_TYPE', 'lite'));
  afterEach(() => vi.unstubAllEnvs());

  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-08-31T00:00:00.000Z'));
    vi.clearAllMocks();
    choosePlacement.mockResolvedValue({ status: 'chosen', choice: CHOICE });
    window.localStorage.clear();
    forgeGlobalMock.forgeContext = { cloudId: 'cloud-1', extension: { content: { id: 'page-1' } } };
    apWrapper.referencedCustomContentIds.mockResolvedValue([]);
    readUnplacedProperty.mockResolvedValue({ status: 'absent' });
    higherPriorityBannerPending.mockReturnValue(null);
    clearUnplacedProperty.mockResolvedValue('deleted');
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => {}) },
      configurable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('verification — the marker is a candidate, never a claim', () => {
    it('says nothing when there is no record — but reports the load', async () => {
      // The host mounted us, so this IS a load past the gate, and the catalog
      // promises the evaluated event fires on every one of them.
      const wrapper = await mountBanner();

      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(viewClose).toHaveBeenCalled();
      expect(events('unplaced_banner_evaluated')[0][1]).toMatchObject({
        result: 'record_unreadable',
      });
    });

    it('shows the diagram the live page still does not reference', async () => {
      writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
      apWrapper.referencedCustomContentIds.mockResolvedValue(['cc-1']);
      const wrapper = await mountBanner();

      expect(wrapper.find('[data-testid="unplaced-banner-text"]').text()).toContain('Login flow');
      expect(wrapper.find('[data-testid="unplaced-banner-text"]').text()).toContain(
        "saved on this page but isn't placed on it",
      );
      expect(viewClose).not.toHaveBeenCalled();
      expect(events('unplaced_banner_shown')[0][1]).toMatchObject({
        surface: 'page_banner',
        unplaced_count: 1,
      });
    });

    it('stays quiet when the user has since pasted the link', async () => {
      // The marker records what the byline saw; the user may have fixed the page
      // a second later. Insisting otherwise would be worse than no banner.
      writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
      apWrapper.referencedCustomContentIds.mockResolvedValue(['cc-2']);
      const wrapper = await mountBanner();

      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(viewClose).toHaveBeenCalled();
      expect(events('unplaced_banner_evaluated')[0][1]).toMatchObject({
        result: 'all_placed',
        unplaced_count: 0,
      });
    });

    it('records the resolution so the next load exits at the synchronous gate', async () => {
      // Otherwise a stale marker buys a full-page ADF read on every single load
      // of this page for the next 30 days.
      writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
      apWrapper.referencedCustomContentIds.mockResolvedValue(['cc-2']);
      await mountBanner();

      expect(readUnplacedBannerMarker(IDENTITY).resolvedFor).toBeTruthy();
      expect(isUnplacedBannerCandidate(IDENTITY)).toBe(false);
    });

    it('claims nothing when the page ADF could not be read', async () => {
      writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
      apWrapper.referencedCustomContentIds.mockResolvedValue(undefined);
      const wrapper = await mountBanner();

      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(viewClose).toHaveBeenCalled();
      expect(events('unplaced_banner_evaluated')[0][1]).toMatchObject({ result: 'scan_failed' });
      // A failed scan is not a resolution — the next load must try again.
      expect(readUnplacedBannerMarker(IDENTITY).resolvedFor).toBeNull();
    });

    it('closes rather than stranding an empty banner slot when the scan throws', async () => {
      writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
      apWrapper.referencedCustomContentIds.mockRejectedValue(new Error('boom'));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const wrapper = await mountBanner();

      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(viewClose).toHaveBeenCalled();
      warn.mockRestore();
    });

    it('shows only the entries that are still unreferenced', async () => {
      writeUnplacedMarker(IDENTITY, [STRAY, SECOND], FALLBACK);
      apWrapper.referencedCustomContentIds.mockResolvedValue(['cc-3']);
      const wrapper = await mountBanner();

      expect(wrapper.find('[data-testid="unplaced-banner-text"]').text()).toContain('Login flow');
      expect(events('unplaced_banner_shown')[0][1]).toMatchObject({ unplaced_count: 1 });
    });
  });

  describe('the cross-user source', () => {
    it('reads the page property when the gated module admitted it', async () => {
      // Confluence has already confirmed the property exists — that is what
      // booted this iframe — so there is no local gate to run.
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      apWrapper.referencedCustomContentIds.mockResolvedValue([]);
      const wrapper = await mountBanner({ source: 'property' });

      expect(readUnplacedProperty).toHaveBeenCalledWith('page-1');
      expect(wrapper.find('[data-testid="unplaced-banner-text"]').text()).toContain('Login flow');
      expect(events('unplaced_banner_shown')[0][1]).toMatchObject({ unplaced_source: 'property' });
    });

    // The property names at most 20 diagrams. Counting those read "20
    // diagrams" on a page with 23 (whimet4 page 32997, 2026-10-16).
    it('counts the diagrams the capped record does not name', async () => {
      const named = Array.from({ length: 20 }, (_, i) => ({ id: `cc-${i}`, title: `D${i}`, diagramType: 'sequence' }));
      readUnplacedProperty.mockResolvedValue(propertyHolding(named, 23));
      const wrapper = await mountBanner({ source: 'property' });

      expect(wrapper.find('[data-testid="unplaced-banner-text"]').text()).toContain('23 diagrams');
      expect(events('unplaced_banner_shown')[0][1]).toMatchObject({ unplaced_count: 23 });
      await wrapper.find('[data-testid="unplaced-banner-toggle"]').trigger('click');
      expect(wrapper.findAll('[data-testid="unplaced-banner-row"]')).toHaveLength(20);
      expect(wrapper.find('[data-testid="unplaced-banner-more"]').text()).toContain('3 more');
    });

    it('keeps the record while diagrams past the cap remain, even with every named one placed', async () => {
      // Those three cannot be checked from here; deleting the property would
      // hide the notice with them still unplaced.
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY], 4));
      apWrapper.referencedCustomContentIds.mockResolvedValue([STRAY.id]);
      const wrapper = await mountBanner({ source: 'property' });

      expect(clearUnplacedProperty).not.toHaveBeenCalled();
      expect(wrapper.find('[data-testid="unplaced-banner-text"]').text()).toContain('3 diagrams');
    });

    it('says "1 diagram is", not "1 diagrams are", when the one left is past the cap', async () => {
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY], 2));
      apWrapper.referencedCustomContentIds.mockResolvedValue([STRAY.id]);
      const wrapper = await mountBanner({ source: 'property' });

      expect(wrapper.find('[data-testid="unplaced-banner-text"]').text())
        .toBe("1 diagram is saved on this page but isn't placed on it.");
    });

    it('speaks of API docs in the AsyncAPI app', async () => {
      vi.stubEnv('PRODUCT_TYPE', 'asyncapi');
      const named = Array.from({ length: 20 }, (_, i) => ({ id: `cc-${i}`, title: `D${i}`, diagramType: 'openapi' }));
      readUnplacedProperty.mockResolvedValue(propertyHolding(named, 22));
      const wrapper = await mountBanner({ source: 'property' });

      expect(wrapper.find('[data-testid="unplaced-banner-text"]').text())
        .toBe("22 API docs are saved on this page but aren't placed on it.");
      expect(wrapper.find('[data-testid="unplaced-banner-toggle"]').text()).toBe('Show API docs');
      await wrapper.find('[data-testid="unplaced-banner-toggle"]').trigger('click');
      expect(wrapper.find('[data-testid="unplaced-banner-more"]').text()).toContain('open API Docs under the page title');
    });

    it.each([[true, 22, '2 more — open Diagrams under the page title'], [false, 22, '2 more are not listed here. To add one, edit the page and insert “Embed a Diagram”.'], [false, 21, '1 more is not listed here.']])(
      'on Lite with the byline shown=%s, %s saved: "%s"', async (shown, total, text) => {
        vi.stubEnv('PRODUCT_TYPE', 'lite');
        canPointToByline.mockResolvedValueOnce(shown);
        const named = Array.from({ length: 20 }, (_, i) => ({ id: `cc-${i}`, title: `D${i}`, diagramType: 'sequence' }));
        readUnplacedProperty.mockResolvedValue(propertyHolding(named, total));
        const wrapper = await mountBanner({ source: 'property' });
        await wrapper.find('[data-testid="unplaced-banner-toggle"]').trigger('click');
        expect(wrapper.find('[data-testid="unplaced-banner-more"]').text()).toContain(text);
      });

    it('shows the fallback when no property covers the page', async () => {
      writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
      readUnplacedProperty.mockResolvedValue({ status: 'absent' });
      await mountBanner({ source: 'marker' });

      expect(events('unplaced_banner_shown')[0][1]).toMatchObject({ unplaced_source: 'marker' });
    });

    it('says nothing about a diagram that belongs to another page', async () => {
      // The ADF scan cannot catch this: another page's diagram is genuinely not
      // rendered here, so it "verifies" and comes out as "saved on this page".
      window.localStorage.setItem(
        `bylineUnplaced:example-tenant:page-1`,
        JSON.stringify({
          entries: [STRAY],
          updatedAt: '2026-08-30T00:00:00.000Z',
          pageId: 'page-somewhere-else',
        }),
      );
      const wrapper = await mountBanner({ source: 'marker' });

      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(viewClose).toHaveBeenCalled();
      expect(events('unplaced_banner_evaluated').at(-1)?.[1]).toMatchObject({
        result: 'page_mismatch',
      });
    });

    it('reports the stand-down as its own result, not as an unreadable record', async () => {
      // Counted as 'record_unreadable' these two cancel out: a healthy
      // cross-user path reads as a broken reader.
      writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      await mountBanner({ source: 'marker' });

      const results = events('unplaced_banner_evaluated').map(([, p]: any) => p.result);
      expect(results).toContain('property_covers_page');
      expect(results).not.toContain('record_unreadable');
    });

    it('stands the fallback down when a property exists after all', async () => {
      // Two authors: A's write landed (so the gated module is already showing
      // this page's notice) and B's was denied. `viaProperty` cannot catch it —
      // it records only what THIS browser managed to write — so without this
      // check B gets two banners saying the same thing.
      writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const wrapper = await mountBanner({ source: 'marker' });

      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(viewClose).toHaveBeenCalled();
    });

    it.each([['forbidden'], ['error']])(
      'stands the fallback down when the property read comes back %s',
      async status => {
        // Fail closed. A read that cannot answer "does a property cover this
        // page?" is not evidence that none does — and the gated module paints
        // off the property, not off this read. Showing anyway is how one page
        // ends up carrying the same notice twice.
        writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
        readUnplacedProperty.mockResolvedValue({ status });
        const wrapper = await mountBanner({ source: 'marker' });

        expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
        expect(viewClose).toHaveBeenCalled();
      },
    );

    it('DELETES the property once the diagrams are placed, taking the page off the gate', async () => {
      // Stamping a localStorage resolution would only silence this browser —
      // every other reader would keep booting the iframe forever.
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      apWrapper.referencedCustomContentIds.mockResolvedValue(['cc-2']);
      const wrapper = await mountBanner({ source: 'property' });

      expect(clearUnplacedProperty).toHaveBeenCalledWith('page-1');
      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(viewClose).toHaveBeenCalled();
    });

    it('does not delete the property when the scan failed', async () => {
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      apWrapper.referencedCustomContentIds.mockResolvedValue(undefined);
      await mountBanner({ source: 'property' });

      expect(clearUnplacedProperty).not.toHaveBeenCalled();
    });

    it('says nothing when the property cannot be read despite the gate', async () => {
      readUnplacedProperty.mockResolvedValue({ status: 'error' });
      const wrapper = await mountBanner({ source: 'property' });

      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(viewClose).toHaveBeenCalled();
      expect(events('unplaced_banner_evaluated')[0][1]).toMatchObject({
        result: 'record_unreadable',
        unplaced_source: 'property',
      });
    });

    it('reports whether it could retire a record it proved stale', async () => {
      // A reader without delete permission leaves the record standing and every
      // later reader keeps paying the ADF read. Silent, that is invisible.
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      apWrapper.referencedCustomContentIds.mockResolvedValue(['cc-2']);
      clearUnplacedProperty.mockResolvedValue('forbidden');
      await mountBanner({ source: 'property' });

      expect(events('unplaced_property_write')[0][1]).toMatchObject({
        result: 'forbidden',
        unplaced_source: 'property',
      });
    });

    it('honours a dismissal even with no synchronous gate ahead of it', async () => {
      // The shared host checks dismissal before mounting; the property path has
      // no such gate, so it must check here — and before the ADF read, so a
      // dismissed banner costs nothing more.
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const wrapper = await mountBanner({ source: 'property' });
      await wrapper.find('[data-testid="unplaced-banner-dismiss"]').trigger('click');
      await flushPromises();

      vi.clearAllMocks();
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const second = await mountBanner({ source: 'property' });

      expect(second.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(apWrapper.referencedCustomContentIds).not.toHaveBeenCalled();
    });
  });

  describe('one page, one banner', () => {
    it('stands down for a banner that outranks it', async () => {
      // Two Confluence modules means two iframes: the host's priority cascade
      // cannot reach this one, so it asks the same question itself. Observed
      // stacked above the CSAT survey on a real page before this existed.
      higherPriorityBannerPending.mockReturnValue('csat');
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const wrapper = await mountBanner({ source: 'property' });

      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(viewClose).toHaveBeenCalled();
      expect(events('unplaced_banner_evaluated')[0][1]).toMatchObject({
        result: 'yielded',
        suppressed_by: 'csat',
      });
    });

    it('stands down when its own paywall check got no answer', async () => {
      // The host sends a separate check and may be showing the warning already.
      paywall.unknown = true;
      try {
        readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
        const wrapper = await mountBanner({ source: 'property' });
        expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
        expect(viewClose).toHaveBeenCalled();
        expect(events('unplaced_banner_evaluated')[0][1]).toMatchObject({
          result: 'yielded', suppressed_by: 'paywall-unknown',
        });
      } finally {
        paywall.unknown = false;
      }
    });

    it('yields BEFORE reading the record, so it costs nothing', async () => {
      higherPriorityBannerPending.mockReturnValue('paywall');
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      await mountBanner({ source: 'property' });

      expect(readUnplacedProperty).not.toHaveBeenCalled();
      expect(apWrapper.referencedCustomContentIds).not.toHaveBeenCalled();
    });

    it('does not consume an impression or a dismissal when it yields', async () => {
      // Yielding is not being seen. Counting it would burn the show cap on
      // loads the user never had the chance to act on.
      higherPriorityBannerPending.mockReturnValue('csat');
      await mountBanner({ source: 'property' });

      expect(readUnplacedBannerMarker(IDENTITY).showCount).toBe(0);
      expect(readUnplacedBannerMarker(IDENTITY).dismissedFor).toBeNull();
    });
  });

  describe('bounds on the cost of a page nobody fixes', () => {
    it('stops paying for a record older than the TTL', async () => {
      readUnplacedProperty.mockResolvedValue({
        status: 'ok',
        value: { entries: [STRAY], updatedAt: '2025-01-01T00:00:00.000Z' },
        propertyId: '9001',
        version: 1,
      });
      const wrapper = await mountBanner({ source: 'property' });

      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(apWrapper.referencedCustomContentIds).not.toHaveBeenCalled();
      expect(events('unplaced_banner_evaluated')[0][1]).toMatchObject({ result: 'expired' });
    });

    it('stops asking after the show cap for the same record', async () => {
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      for (let i = 0; i < MAX_BANNER_SHOWS; i++) {
        vi.mocked(trackAnalyticsEvent).mockClear();
        const w = await mountBanner({ source: 'property' });
        expect(w.find('[data-testid="unplaced-banner"]').exists()).toBe(true);
      }
      vi.mocked(trackAnalyticsEvent).mockClear();
      const capped = await mountBanner({ source: 'property' });

      expect(capped.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(events('unplaced_banner_evaluated')[0][1]).toMatchObject({
        result: 'shows_exhausted',
      });
    });

    it('a dismissed page costs no request at all on the next load', async () => {
      // Confluence gates on page state and cannot know this user said no, so
      // without the quiet window a dismissing user buys a property GET on every
      // load of the page, forever.
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const first = await mountBanner({ source: 'property' });
      await first.find('[data-testid="unplaced-banner-dismiss"]').trigger('click');
      await flushPromises();

      readUnplacedProperty.mockClear();
      apWrapper.referencedCustomContentIds.mockClear();
      const second = await mountBanner({ source: 'property' });

      expect(second.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(readUnplacedProperty).not.toHaveBeenCalled();
      expect(apWrapper.referencedCustomContentIds).not.toHaveBeenCalled();
      // Silent here is what makes "the gate never fired" look identical to
      // "everyone already said no" — the exact question a missing banner asks.
      expect(events('unplaced_banner_evaluated').at(-1)?.[1]).toMatchObject({
        result: 'dismissed_quiet',
      });
    });

    it('reports a dismissal of this record version once the quiet window lapses', async () => {
      // Past the quiet window the record IS read, and the version-scoped
      // dismissal is what stands the banner down — a different verdict from
      // the quiet one, and worth telling apart in the readout.
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      recordUnplacedBannerDismissed(
        IDENTITY,
        '2026-08-30T00:00:00.000Z',
        Date.now() - DISMISSAL_QUIET_MS - 1000,
      );
      const wrapper = await mountBanner({ source: 'property' });

      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(events('unplaced_banner_evaluated').at(-1)?.[1]).toMatchObject({
        result: 'dismissed_version',
        unplaced_count: 1,
      });
    });
  });

  describe('placing the diagram', () => {
    it('copies the same typed deeplink the byline hands over', async () => {
      writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
      apWrapper.referencedCustomContentIds.mockResolvedValue([]);
      const wrapper = await mountBanner();

      await wrapper.find('[data-testid="unplaced-banner-copy"]').trigger('click');
      await flushPromises();

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        'https://confluence.zenuml.com/d/sequence/cloud-1/cc-2',
      );
      expect(events('advocacy_message_copied').at(-1)?.[1]).toMatchObject({
        ui_component: 'page_banner_unplaced_link',
        macro_type: 'sequence',
        result: 'copied',
      });
    });

    it('says what to do with the link once it is copied', async () => {
      // A link on the clipboard is half the job; that pasting a URL into the
      // editor is enough is the genuinely surprising step.
      writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
      const wrapper = await mountBanner();
      expect(wrapper.find('[data-testid="unplaced-banner-hint"]').exists()).toBe(false);

      await wrapper.find('[data-testid="unplaced-banner-copy"]').trigger('click');
      await flushPromises();

      expect(wrapper.find('[data-testid="unplaced-banner-hint"]').text()).toContain('paste the link');
    });

    it('still copies through the execCommand fallback when the Forge iframe denies the Clipboard API (#863)', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: vi.fn(async () => { throw new DOMException('denied', 'NotAllowedError'); }) },
        configurable: true,
      });
      const execCommand = vi.fn(() => true);
      Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
      vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
        const wrapper = await mountBanner();

        await wrapper.find('[data-testid="unplaced-banner-copy"]').trigger('click');
        await flushPromises();

        expect(execCommand).toHaveBeenCalledWith('copy');
        expect(events('advocacy_message_copied').at(-1)?.[1]).toMatchObject({ result: 'copied' });
        expect(wrapper.find('[data-testid="unplaced-banner-hint"]').exists()).toBe(true);
        expect(document.querySelector('textarea')).toBeNull();
      } finally {
        delete (document as { execCommand?: unknown }).execCommand;
      }
    });

    it('puts nothing on the clipboard when no link can be built', async () => {
      forgeGlobalMock.forgeContext = { extension: { content: { id: 'page-1' } } };
      writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const wrapper = await mountBanner();

      await wrapper.find('[data-testid="unplaced-banner-copy"]').trigger('click');
      await flushPromises();

      expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
      expect(events('advocacy_message_copied').at(-1)?.[1]).toMatchObject({ result: 'no_cloud_id' });
      error.mockRestore();
    });

    it('names each diagram behind a toggle when there is more than one', async () => {
      // The summary alone cannot say WHICH, and this banner sits above every
      // load of the page — it must not own the fold to say so.
      writeUnplacedMarker(IDENTITY, [STRAY, SECOND], FALLBACK);
      const wrapper = await mountBanner();

      expect(wrapper.findAll('[data-testid="unplaced-banner-row"]')).toHaveLength(0);
      expect(wrapper.find('[data-testid="unplaced-banner-text"]').text()).toContain('2 diagrams');

      await wrapper.find('[data-testid="unplaced-banner-toggle"]').trigger('click');

      const rows = wrapper.findAll('[data-testid="unplaced-banner-row"]');
      expect(rows).toHaveLength(2);
      expect(rows[1].text()).toContain('Retry path');
    });
  });

  describe('one-click place', () => {
    it('stays as it was when the user cancels the picker', async () => {
      choosePlacement.mockResolvedValue({ status: 'cancelled' });
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const wrapper = await mountBanner({ source: 'property' });

      await wrapper.find('[data-testid="unplaced-banner-add"]').trigger('click');
      await flushPromises();

      expect(placeDiagram).not.toHaveBeenCalled();
      expect(clearUnplacedProperty).not.toHaveBeenCalled();
      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(true);
    });

    it('says so when the picker cannot open, and writes nothing', async () => {
      choosePlacement.mockResolvedValue({ status: 'open_failed' });
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const wrapper = await mountBanner({ source: 'property' });

      await wrapper.find('[data-testid="unplaced-banner-add"]').trigger('click');
      await flushPromises();

      expect(placeDiagram).not.toHaveBeenCalled();
      expect(wrapper.find('[data-testid="unplaced-banner-add-failed"]').exists()).toBe(true);
      expect(events('placement_picker_opened')[0][1]).toMatchObject({ result: 'open_failed', surface: 'page_banner' });
    });

    it('places the diagram and closes, retiring the record immediately', async () => {
      // The page just changed. A banner that keeps naming a diagram the user
      // watched appear is the exact wrong answer, so the record goes now rather
      // than waiting for the next load's verification.
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const wrapper = await mountBanner({ source: 'property' });

      await wrapper.find('[data-testid="unplaced-banner-add"]').trigger('click');
      await flushPromises();

      expect(placeDiagram).toHaveBeenCalledWith('page-1', expect.objectContaining({ id: 'cc-2' }), expect.any(Function), CHOICE.placement);
      expect(clearUnplacedProperty).toHaveBeenCalledWith('page-1');
      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(viewClose).toHaveBeenCalled();
      expect(events('diagram_added_to_page')[0][1]).toMatchObject({
        result: 'added',
        surface: 'page_banner',
        page_macro_count: 1,
      });
      // The retire runs inside placeDiagram's onPlaced callback, which is what
      // puts it BEFORE the reload — the reloaded page reads this record and
      // would otherwise race the write. (placeDiagram.spec covers the ordering
      // itself; here we only care that the surface passes the work in.)
      expect(placeDiagram.mock.calls[0][2]).toEqual(expect.any(Function));
    });

    it('keeps the banner up for the diagrams still unplaced, and still reloads', async () => {
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY, SECOND]));
      const wrapper = await mountBanner({ source: 'property' });
      await wrapper.find('[data-testid="unplaced-banner-toggle"]').trigger('click');

      await wrapper.findAll('[data-testid="unplaced-banner-add"]')[0].trigger('click');
      await flushPromises();

      // Two became one, so the list collapses back to the single-diagram form
      // that names it outright — the same shape it would have had all along.
      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="unplaced-banner-text"]').text()).toContain('Retry path');
      expect(clearUnplacedProperty).not.toHaveBeenCalled();
      // Still placed through the shared step, which reloads on every success —
      // the reloaded page's banner then offers what is left.
      expect(placeDiagram).toHaveBeenCalledWith('page-1', expect.objectContaining({ id: 'cc-2' }), expect.any(Function), CHOICE.placement);
    });

    it('retires the record for a diagram the page already carried', async () => {
      // Nothing was written, but the page does render it, so the notice is wrong.
      placeReturns('already_present');
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const wrapper = await mountBanner({ source: 'property' });

      await wrapper.find('[data-testid="unplaced-banner-add"]').trigger('click');
      await flushPromises();

      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(clearUnplacedProperty).toHaveBeenCalledWith('page-1');
    });

    it('offers the link instead when the reader cannot edit the page', async () => {
      placeReturns('forbidden');
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const wrapper = await mountBanner({ source: 'property' });

      await wrapper.find('[data-testid="unplaced-banner-add"]').trigger('click');
      await flushPromises();

      expect(wrapper.find('[data-testid="unplaced-banner-add"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="unplaced-banner-copy"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="unplaced-banner-add-failed"]').text()).toContain('permission');
      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(true);
    });

    it('reports WHICH step failed, not just that something did', async () => {
      placeDiagram.mockResolvedValue({
        result: 'failed', placed: false, refused: false,
        reason: 'page_write_failed', status: 502,
        message: "Couldn't add it to the page. Try again, or copy the link and paste it into the editor.",
      });
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const wrapper = await mountBanner({ source: 'property' });

      await wrapper.find('[data-testid="unplaced-banner-add"]').trigger('click');
      await flushPromises();

      expect(events('diagram_added_to_page')[0][1]).toMatchObject({
        result: 'failed',
        failure_reason: 'page_write_failed',
        http_status: 502,
      });
    });

    it('keeps the button after a transient failure — that is not a permission answer', async () => {
      // One 500 used to take "Add to page" off every remaining row for the life
      // of the iframe. The fix for a blip is to try again.
      placeReturns('failed');
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const wrapper = await mountBanner({ source: 'property' });

      await wrapper.find('[data-testid="unplaced-banner-add"]').trigger('click');
      await flushPromises();

      expect(wrapper.find('[data-testid="unplaced-banner-add"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="unplaced-banner-add-failed"]').text()).toContain('Try again');
    });

    it('says so and stays put when the page changed underneath', async () => {
      placeReturns('conflict');
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const wrapper = await mountBanner({ source: 'property' });

      await wrapper.find('[data-testid="unplaced-banner-add"]').trigger('click');
      await flushPromises();

      expect(wrapper.find('[data-testid="unplaced-banner-add-failed"]').text()).toContain('Reload');
      // Still offered — a conflict is worth retrying, unlike a refusal.
      expect(wrapper.find('[data-testid="unplaced-banner-add"]').exists()).toBe(true);
    });

    it('keeps Copy link available even when the button works', async () => {
      // Placing it HERE is not the only reason to want the link.
      readUnplacedProperty.mockResolvedValue(propertyHolding([STRAY]));
      const wrapper = await mountBanner({ source: 'property' });

      expect(wrapper.find('[data-testid="unplaced-banner-add"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="unplaced-banner-copy"]').exists()).toBe(true);
    });
  });

  describe('dismissal', () => {
    it('silences this marker version and closes', async () => {
      writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
      const wrapper = await mountBanner();

      await wrapper.find('[data-testid="unplaced-banner-dismiss"]').trigger('click');
      await flushPromises();

      expect(wrapper.find('[data-testid="unplaced-banner"]').exists()).toBe(false);
      expect(viewClose).toHaveBeenCalled();
      expect(isUnplacedBannerCandidate(IDENTITY)).toBe(false);
      expect(events('unplaced_banner_dismissed')[0][1]).toMatchObject({ unplaced_count: 1 });
    });

    it('is "not now", not "never" — a newly stranded diagram re-arms it', async () => {
      writeUnplacedMarker(IDENTITY, [STRAY], FALLBACK);
      const wrapper = await mountBanner();
      await wrapper.find('[data-testid="unplaced-banner-dismiss"]').trigger('click');
      await flushPromises();

      // A new marker version must have a distinct timestamp to re-arm dismissal.
      vi.mocked(Date.now).mockReturnValue(Date.now() + 1);
      writeUnplacedMarker(IDENTITY, [STRAY, SECOND], FALLBACK);

      expect(isUnplacedBannerCandidate(IDENTITY)).toBe(true);
    });
  });
});
