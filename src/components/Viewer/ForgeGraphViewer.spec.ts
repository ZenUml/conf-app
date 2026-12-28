import { mount, enableAutoUnmount } from '@vue/test-utils';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import ForgeGraphViewer from '@/components/Viewer/ForgeGraphViewer.vue';
import store from '@/model/store2';
import { DiagramType, NULL_DIAGRAM } from '@/model/Diagram/Diagram';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { callRemote } from '@/utils/requestUtil';
import { awaitExternalIcons } from '@/utils/graph/externalIcons';
import { useExportEngine } from '@/components/ExportModal/useExportEngine';
import { captureBlob } from '@/model/captureBlob';

vi.mock('@/model/captureBlob', () => ({ captureBlob: vi.fn(), keepsDarkSurface: vi.fn(() => false) }));

/** Run a real export and read the view as it is when the DOM is photographed. */
async function viewDuringExport<T>(node: Element, read: () => T): Promise<T | undefined> {
  let seen: T | undefined;
  vi.mocked(captureBlob).mockImplementationOnce(async () => { seen = read(); return null; });
  await useExportEngine().exportDiagramToClipboard({ background: 'white' } as never, node as HTMLElement);
  return seen;
}

// These specs check rendering, not volume: keep every macro_viewed regardless
// of the December 2026 per-user cohort (tested in trackRenderTime.spec.ts).
vi.mock('@/lib/decemberEmergencySampling.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decemberEmergencySampling.js')>()),
  userCohortSample: () => ({ keep: true, rate: 1 }),
}))


vi.mock('@/utils/requestUtil', () => ({ callRemote: vi.fn() }));
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
}));

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      isDisplayMode: vi.fn(() => true),
    },
  },
}));

vi.mock('@/components/Viewer/GenericViewer.vue', () => ({
  default: {
    name: 'GenericViewer',
    template: '<div class="generic-viewer"><div class="header-nav-slot"><slot name="header-nav" /></div><div class="viewer-canvas"><slot /></div></div>',
  },
}));

const macroViewedCalls = () =>
  vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === 'macro_viewed');
const viewerLoadFailedCalls = () =>
  vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === 'viewer_load_failed');

/**
 * VTU's `trigger` cannot set `ctrlKey` — it is getter-only on MouseEvent — so
 * the modifier cases dispatch a real WheelEvent. Returns it, so a test can also
 * assert whether the page's scroll was taken away.
 */
function wheel(element: Element, init: WheelEventInit): WheelEvent {
  const event = new WheelEvent('wheel', { cancelable: true, bubbles: true, ...init });
  element.dispatchEvent(event);
  return event;
}

const VALID_XML = '<mxGraphModel><root></root></mxGraphModel>';

// File-wide: a wrapper left mounted by one test keeps emitting macro_viewed
// into the next test's analytics spy.
enableAutoUnmount(afterEach);

describe('ForgeGraphViewer render-failure telemetry', () => {

  beforeEach(() => {
    vi.clearAllMocks();
    window.__macroLoadStart = 0;
    store.state.diagram = {
      ...NULL_DIAGRAM,
      diagramType: DiagramType.Graph,
      graphXml: VALID_XML,
    };
    // @ts-ignore — DrawIO globals, loaded at runtime by loadDrawioViewer.ts.
    window.mxUtils = { parseXml: vi.fn(() => ({ documentElement: {} })) };
  });

  it.each([0.3, 1])('reports the initial Draw.io scale %s only on the first view', async (scale) => {
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400);
    window.GraphViewer = vi.fn(() => ({
      diagrams: [{}],
      graph: { view: { scale, graphBounds: { width: 120, height: 80 } } },
    }));
    try {
      const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });
      await wrapper.vm.$nextTick();
      expect(macroViewedCalls()).toHaveLength(1);
      expect(macroViewedCalls()[0][1]).toMatchObject({ macro_type: 'graph', initial_scale_ratio: scale });

      store.state.diagram = { ...store.state.diagram, graphXml: '<mxGraphModel><root /></mxGraphModel>' };
      await wrapper.vm.$nextTick();
      expect(macroViewedCalls()).toHaveLength(2);
      expect(macroViewedCalls()[1][1]).not.toHaveProperty('initial_scale_ratio');
    } finally {
      width.mockRestore();
    }
  });

  it('reports a whitespace body once when DrawIO rejects it, preserving render-failure telemetry (#113)', async () => {
    store.state.diagram.graphXml = ' \n\t ';
    // @ts-ignore — DrawIO globals
    window.mxUtils.parseXml = vi.fn(() => { throw new Error('bad xml'); });
    // @ts-ignore — DrawIO globals
    window.GraphViewer = vi.fn();
    mount(ForgeGraphViewer, { global: { plugins: [store] } });
    await vi.waitFor(() => expect(viewerLoadFailedCalls()).toHaveLength(1));
    expect(window.mxUtils.parseXml).toHaveBeenCalledWith(' \n\t ');
    expect(macroViewedCalls()).toHaveLength(1);
    expect(macroViewedCalls()[0][1]).toMatchObject({ macro_type: 'graph', content_state: 'empty' });
  });

  it('fits Graph axes from the current scaled bounds and centres the same graph', () => {
    const scaleAndTranslate = vi.fn();
    // @ts-ignore — GraphViewer global
    window.GraphViewer = vi.fn(() => ({ diagrams: [], graph: {
      getGraphBounds: () => ({ x: 60, y: 80, width: 1000, height: 400 }),
      view: { scale: 2, translate: { x: 10, y: 20 }, scaleAndTranslate },
    } }));
    const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });
    const container = wrapper.get('.graph-viewer-canvas').element;
    Object.defineProperties(container, {
      clientWidth: { value: 800 }, clientHeight: { value: 300 },
    });
    wrapper.vm.fitAxis('height');
    expect(scaleAndTranslate).toHaveBeenLastCalledWith(1.5, expect.closeTo(-3.333333, 4), -20);
    wrapper.vm.fitAxis('width');
    expect(scaleAndTranslate).toHaveBeenLastCalledWith(1.6, -20, -26.25);
  });

  it('fires viewer_load_failed AND does not fire macro_viewed when GraphViewer construction throws — audit §4: neither used to fire', async () => {
    // @ts-ignore
    window.GraphViewer = vi.fn(() => {
      throw new Error('drawio init boom');
    });

    mount(ForgeGraphViewer, { global: { plugins: [store] } });

    await vi.waitFor(() => {
      expect(viewerLoadFailedCalls()).toHaveLength(1);
    });
    const [, props] = viewerLoadFailedCalls()[0];
    expect(props).toMatchObject({
      feature_area: 'macro',
      surface: 'viewer',
      macro_type: 'graph',
      failure_stage: 'render_crash',
      failure_reason: 'drawio init boom',
    });
    // The pre-fix bug: trackRenderTime sits inside the same try block a
    // crash escapes, so macro_viewed never fires on this path either.
    expect(macroViewedCalls()).toHaveLength(0);
  });

  it('fires viewer_load_failed when mxUtils.parseXml throws (malformed graphXml)', async () => {
    // @ts-ignore
    window.mxUtils = {
      parseXml: vi.fn(() => {
        throw new Error('bad xml');
      }),
    };
    // @ts-ignore
    window.GraphViewer = vi.fn(() => ({ diagrams: [] }));

    mount(ForgeGraphViewer, { global: { plugins: [store] } });

    await vi.waitFor(() => {
      expect(viewerLoadFailedCalls()).toHaveLength(1);
    });
    expect(viewerLoadFailedCalls()[0][1]).toMatchObject({
      macro_type: 'graph',
      failure_stage: 'render_crash',
      failure_reason: 'bad xml',
    });
  });

  it('fires macro_viewed and no failure on a clean render', async () => {
    // @ts-ignore
    window.GraphViewer = vi.fn(() => ({ diagrams: [{}], currentPage: 0 }));

    mount(ForgeGraphViewer, { global: { plugins: [store] } });

    await vi.waitFor(() => {
      expect(macroViewedCalls()).toHaveLength(1);
    });
    expect(viewerLoadFailedCalls()).toHaveLength(0);
  });

  // #113: an empty body is the wipe signal, so the empty branch still reports
  // the view with the verdict and does not construct a GraphViewer.
  it('emits one macro_viewed with content_state=empty for a loaded empty body and does not render (#113)', async () => {
    // @ts-ignore
    window.GraphViewer = vi.fn(() => ({ diagrams: [{}], currentPage: 0 }));
    store.state.diagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Graph, graphXml: '' };

    const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });
    await wrapper.vm.$nextTick();

    expect(macroViewedCalls()).toHaveLength(1);
    expect(macroViewedCalls()[0][1]).toMatchObject({ macro_type: 'graph', content_state: 'empty' });
    // @ts-ignore
    expect(window.GraphViewer).not.toHaveBeenCalled();
    expect(viewerLoadFailedCalls()).toHaveLength(0);
    wrapper.unmount();
  });

  it('emits no macro_viewed for an empty body that never loaded (#113)', async () => {
    // @ts-ignore
    window.GraphViewer = vi.fn(() => ({ diagrams: [{}], currentPage: 0 }));
    store.state.diagram = { ...NULL_DIAGRAM };

    const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });
    await wrapper.vm.$nextTick();

    expect(macroViewedCalls()).toHaveLength(0);
    wrapper.unmount();
  });

  // bootstrapForgeViewer mounts the NULL_DIAGRAM shell (graphXml '') and the
  // document arrives later. A wiped body is '' too, so effectiveGraphXml never
  // changes ('' -> '') and its watcher alone would never re-enter renderViewer.
  it('reports content_state=empty once when a wiped document arrives after the shell mounted (#113)', async () => {
    // @ts-ignore
    window.GraphViewer = vi.fn(() => ({ diagrams: [{}], currentPage: 0 }));
    store.state.diagram = { ...NULL_DIAGRAM };

    const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });
    await wrapper.vm.$nextTick();
    expect(macroViewedCalls()).toHaveLength(0);

    store.state.diagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Graph, graphXml: '' };
    await wrapper.vm.$nextTick();
    await wrapper.vm.$nextTick();

    expect(macroViewedCalls()).toHaveLength(1);
    expect(macroViewedCalls()[0][1]).toMatchObject({ macro_type: 'graph', content_state: 'empty' });
    // @ts-ignore
    expect(window.GraphViewer).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('classifies a non-empty body as before (one event, authored) (#113)', async () => {
    // @ts-ignore
    window.GraphViewer = vi.fn(() => ({ diagrams: [{}], currentPage: 0 }));

    mount(ForgeGraphViewer, { global: { plugins: [store] } });

    await vi.waitFor(() => expect(macroViewedCalls()).toHaveLength(1));
    expect(macroViewedCalls()[0][1]).toMatchObject({ content_state: 'authored' });
  });

  it('publishes the rendered graph box for export framing', async () => {
    // GraphViewer's canvas intentionally remains 100% wide in fullscreen;
    // captureCrop uses these dimensions to retain the graph's own bounds.
    // @ts-ignore
    window.GraphViewer = vi.fn(() => ({
      graph: {
        getGraphBounds: () => ({ width: 200, height: 120 }),
        // graphBounds are already view-scaled CSS pixels in mxGraphView.
        view: { scale: 0.5 },
        border: 10,
      },
      diagrams: [{}],
      currentPage: 0,
    }));

    const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });
    await vi.waitFor(() => expect(wrapper.find('.graph-viewer-canvas').attributes()).toMatchObject({
      'data-diagram-capture-root': '',
      'data-capture-box-width': '220',
      'data-capture-box-height': '140',
    }));
  });

  it('switches to the page a comment back-link asks for, once rendered (#1047 pins)', async () => {
    const { viewerView } = await import('@/features/diagramComments/viewerView');
    viewerView.requestedGraphPage = 1;
    const selectPage = vi.fn();
    // @ts-ignore
    window.GraphViewer = vi.fn(() => ({
      graph: { getGraphBounds: () => ({ width: 200, height: 120 }), view: { scale: 1 }, border: 0, setPanning: vi.fn(), panningHandler: {} },
      diagrams: [{}, {}],
      currentPage: 0,
      addListener: vi.fn(),
      selectPage,
    }));
    mount(ForgeGraphViewer, { global: { plugins: [store] } });
    await vi.waitFor(() => expect(selectPage).toHaveBeenCalledWith(1));
    expect(viewerView.graphPage).toBe(1);
    expect(viewerView.requestedGraphPage).toBeNull();
  });

  describe('pan and zoom controls', () => {
    /** Opens at half natural size; scaleAndTranslate moves the view like mxGraph. */
    const graphStub = () => {
      const view = {
        scale: 0.5,
        translate: { x: 0, y: 0 },
        scaleAndTranslate: vi.fn((scale: number, x: number, y: number) => {
          view.scale = scale;
          view.translate = { x, y };
        }),
        setTranslate: vi.fn((x: number, y: number) => {
          view.translate = { x, y };
        }),
      };
      return {
        setPanning: vi.fn(),
        panningHandler: { useLeftButtonForPanning: false, ignoreCell: false, panGraph: vi.fn() },
        panGraph: vi.fn(),
        // 400 x 240 natural, drawn at the view's scale.
        getGraphBounds: () => ({
          x: view.translate.x * view.scale, y: view.translate.y * view.scale,
          width: 400 * view.scale, height: 240 * view.scale,
        }),
        view,
        border: 0,
      };
    };
    const mountGraph = async (graph: ReturnType<typeof graphStub>) => {
      // @ts-expect-error window.GraphViewer is injected by the drawio bundle
      window.GraphViewer = vi.fn(() => ({ graph, diagrams: [{}], currentPage: 0 }));
      const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });
      await vi.waitFor(() => expect(graph.setPanning).toHaveBeenCalled());
      const canvas = wrapper.get('.graph-viewer-canvas');
      Object.defineProperties(canvas.element, {
        clientWidth: { value: 200, configurable: true }, clientHeight: { value: 120, configurable: true },
      });
      return { wrapper, canvas };
    };

    afterEach(() => {
      delete (window as { forgeGlobal?: unknown }).forgeGlobal;
    });

    it('zooms from the shared toolbar, about the box centre', async () => {
      const graph = graphStub();
      const { wrapper } = await mountGraph(graph);
      expect(wrapper.get('[role="toolbar"]').attributes('aria-label')).toBe('Graph zoom controls');

      await wrapper.get('[aria-label="Zoom in"]').trigger('click');
      expect(graph.view.scale).toBeCloseTo(0.6, 5);
      await wrapper.get('[aria-label="Zoom out"]').trigger('click');
      expect(graph.view.scale).toBeCloseTo(0.5, 5);

      expect(trackAnalyticsEvent).toHaveBeenCalledWith('viewport_control_used', {
        feature_area: 'macro',
        surface: 'viewer',
        macro_type: 'graph',
        viewport_action: 'zoom_in',
        viewport_input: 'toolbar',
      });
    });

    it('is exported in its opening view after a zoom, and stays zoomed', async () => {
      const graph = graphStub();
      const { wrapper } = await mountGraph(graph);
      const view = () => ({ scale: graph.view.scale, ...graph.view.translate });
      const opening = view();
      await wrapper.get('[aria-label="Zoom in"]').trigger('click');
      const zoomed = view();

      expect(await viewDuringExport(wrapper.element, view)).toEqual(opening);
      expect(view()).toEqual(zoomed);
    });

    describe('on another page', () => {
      /**
       * Two pages, changed the way GraphViewer does it: selectPage puts that
       * page's fitted view on the graph, then fires graphChanged.
       */
      const mountTwoPages = async () => {
        const graph = graphStub();
        const listeners: (() => void)[] = [];
        const viewer = {
          graph,
          diagrams: [{}, {}],
          currentPage: 0,
          addListener: (name: string, listener: () => void) => { if (name === 'graphChanged') listeners.push(listener); },
          selectPage: (index: number) => {
            viewer.currentPage = index;
            graph.view.scaleAndTranslate(0.25, -900, -500);
            listeners.forEach((listener) => listener());
          },
        };
        window.GraphViewer = vi.fn(() => viewer);
        const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });
        await vi.waitFor(() => expect(graph.setPanning).toHaveBeenCalled());
        Object.defineProperties(wrapper.get('.graph-viewer-canvas').element, {
          clientWidth: { value: 200 }, clientHeight: { value: 120 },
        });
        const view = () => ({ scale: graph.view.scale, ...graph.view.translate });
        return { wrapper, viewer, view };
      };
      const secondPage = { scale: 0.25, x: -900, y: -500 };
      // The toolbar's page button, and a page link inside the diagram, which
      // calls the viewer without going through this component.
      const turns = {
        'page buttons': async ({ wrapper }: Awaited<ReturnType<typeof mountTwoPages>>) => {
          await wrapper.get('[aria-label="Next page"]').trigger('click');
        },
        'a page link in the diagram': async ({ viewer }: Awaited<ReturnType<typeof mountTwoPages>>) => {
          viewer.selectPage(1);
        },
      };

      it.each(Object.entries(turns))('is exported as that page opens after %s', async (_name, turn) => {
        const pages = await mountTwoPages();
        await pages.wrapper.get('[aria-label="Zoom in"]').trigger('click');

        await turn(pages);

        expect(await viewDuringExport(pages.wrapper.element, pages.view)).toEqual(secondPage);
        expect(pages.view()).toEqual(secondPage);
      });

      it.each(Object.entries(turns))('is exported in its own opening view after a zoom, reached by %s', async (_name, turn) => {
        const pages = await mountTwoPages();
        await pages.wrapper.get('[aria-label="Zoom in"]').trigger('click');
        await turn(pages);
        await pages.wrapper.get('[aria-label="Zoom in"]').trigger('click');

        expect(await viewDuringExport(pages.wrapper.element, pages.view)).toEqual(secondPage);
      });
    });

    /** A left-button drag from the canvas; the release lands wherever it ends. */
    const drag = (element: Element, dx: number, dy: number) => {
      const at = (type: string, x: number, y: number) => new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
      element.dispatchEvent(at('pointerdown', 0, 0));
      window.dispatchEvent(at('pointermove', dx, dy));
      window.dispatchEvent(at('pointerup', dx, dy));
    };

    // mxGraph's live pan preview writes the canvas transform, which holds the
    // view's scale and translate here: a drag must never reach it.
    it('pans by dragging without mxGraph panning', async () => {
      const graph = graphStub();
      const previewPan = graph.panGraph;
      const { wrapper, canvas } = await mountGraph(graph);
      expect(graph.setPanning).toHaveBeenCalledWith(false);
      for (let i = 0; i < 10; i += 1) await wrapper.get('[aria-label="Zoom in"]').trigger('click');
      const before = graph.getGraphBounds().x;

      drag(canvas.element, -50, 0);

      expect(graph.getGraphBounds().x).toBeCloseTo(before - 50, 5);
      expect(previewPan).not.toHaveBeenCalled();
      expect(graph.panningHandler.panGraph).not.toHaveBeenCalled();
    });

    it('leaves a click where it is', async () => {
      const graph = graphStub();
      const { canvas } = await mountGraph(graph);

      drag(canvas.element, 2, 2);

      expect(graph.view.setTranslate).not.toHaveBeenCalled();
    });

    it('zooms on Ctrl/Cmd + wheel, the way the other three viewports do', async () => {
      const graph = graphStub();
      const { canvas } = await mountGraph(graph);

      wheel(canvas.element, { deltaY: -100, ctrlKey: true });
      expect(graph.view.scale).toBeCloseTo(0.5 * Math.exp(0.1), 5);

      // macOS holds Cmd, and a trackpad pinch arrives as a ctrlKey wheel.
      wheel(canvas.element, { deltaY: 100, metaKey: true });
      expect(graph.view.scale).toBeCloseTo(0.5, 5);
    });

    it('zooms at the pointer, keeping the point under it still', async () => {
      const graph = graphStub();
      const { canvas } = await mountGraph(graph);

      // Model x under the pointer: 150 / 0.5 - 0 = 300.
      wheel(canvas.element, { deltaY: -100, ctrlKey: true, clientX: 150, clientY: 60 });
      const { scale, translate } = graph.view;
      expect((300 + translate.x) * scale).toBeCloseTo(150, 3);
    });

    it('leaves a plain wheel to the page rather than zooming', async () => {
      const graph = graphStub();
      const { canvas } = await mountGraph(graph);

      // The page viewer's Forge iframe is sized to the diagram, so a tall graph
      // covers the reading area: taking the wheel there traps the reader.
      const event = wheel(canvas.element, { deltaY: -400 });

      expect(graph.view.scaleAndTranslate).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    });

    it('zooms on a plain wheel in Fullscreen, which has no page to scroll', async () => {
      (window as { forgeGlobal?: unknown }).forgeGlobal = {
        forgeContext: { extension: { modal: { macroMode: 'fullscreen' } } },
      };
      const graph = graphStub();
      const { canvas } = await mountGraph(graph);

      const event = wheel(canvas.element, { deltaY: -100 });

      expect(event.defaultPrevented).toBe(true);
      expect(graph.view.scale).toBeCloseTo(0.5 * Math.exp(0.1), 5);
      const zooms = vi.mocked(trackAnalyticsEvent).mock.calls
        .filter(([name, props]) => name === 'viewport_control_used' && props?.viewport_input === 'wheel');
      expect(zooms[0][1]).toMatchObject({ surface: 'fullscreen', wheel_modifier: 'none' });
    });

    it('zooms on a wheel over the blank canvas around a short diagram in Fullscreen', async () => {
      (window as { forgeGlobal?: unknown }).forgeGlobal = {
        forgeContext: { extension: { modal: { macroMode: 'fullscreen' } } },
      };
      const graph = graphStub();
      const { wrapper } = await mountGraph(graph);

      // The graph container is only as tall as the diagram; the Fullscreen
      // canvas around it is taller. A wheel above or below the diagram must
      // zoom too, or most of the screen ignores the wheel.
      const event = wheel(wrapper.get('.viewer-canvas').element, { deltaY: -100 });

      expect(event.defaultPrevented).toBe(true);
      expect(graph.view.scale).toBeCloseTo(0.5 * Math.exp(0.1), 5);
    });

    it('zooms a little on each small trackpad delta', async () => {
      const graph = graphStub();
      const { canvas } = await mountGraph(graph);

      // A pinch is a stream of small Ctrl deltas; each one zooms a little, so the
      // view follows the fingers instead of jumping a step at a time.
      wheel(canvas.element, { deltaY: -10, ctrlKey: true });
      expect(graph.view.scale).toBeCloseTo(0.5 * Math.exp(0.1), 5);
    });

    it('never zooms out past the opening size or in past natural size', async () => {
      const graph = graphStub();
      const { wrapper } = await mountGraph(graph);

      await wrapper.get('[aria-label="Zoom out"]').trigger('click');
      expect(graph.view.scale).toBeCloseTo(0.5, 5);

      for (let i = 0; i < 10; i += 1) await wrapper.get('[aria-label="Zoom in"]').trigger('click');
      expect(graph.view.scale).toBeCloseTo(1, 5);
    });

    it('disables Zoom in at natural size and Zoom out at the opening size', async () => {
      const graph = graphStub();
      const { wrapper } = await mountGraph(graph);
      const button = (name: string) => wrapper.get(`[aria-label="${name}"]`);

      // Opened at 0.5: room to zoom in, none to zoom out.
      expect(button('Zoom in').attributes('disabled')).toBeUndefined();
      expect(button('Zoom out').attributes('disabled')).toBeDefined();

      for (let i = 0; i < 10; i += 1) await button('Zoom in').trigger('click');
      expect(button('Zoom in').attributes('disabled')).toBeDefined();
      expect(button('Zoom out').attributes('disabled')).toBeUndefined();
    });

    it('offers no Zoom in for a graph that opens at natural size', async () => {
      const graph = graphStub();
      graph.view.scale = 1;
      const { wrapper } = await mountGraph(graph);
      await wrapper.vm.$nextTick();
      expect(wrapper.get('[aria-label="Zoom in"]').attributes('disabled')).toBeDefined();
      expect(wrapper.get('[aria-label="Zoom out"]').attributes('disabled')).toBeDefined();
    });

    it('stops a drag at the diagram edge', async () => {
      const graph = graphStub();
      const { wrapper, canvas } = await mountGraph(graph);
      for (let i = 0; i < 10; i += 1) await wrapper.get('[aria-label="Zoom in"]').trigger('click');
      // At 1:1 the graph is 400 x 240 in a 200 x 120 box.
      expect(graph.view.scale).toBeCloseTo(1, 5);

      drag(canvas.element, 900, 900);
      expect(graph.getGraphBounds()).toMatchObject({ x: 0, y: 0 });
      drag(canvas.element, -900, -900);
      expect(graph.getGraphBounds()).toMatchObject({ x: -200, y: -120 });
    });

    it('is exported in its opening view after a drag', async () => {
      const graph = graphStub();
      const { wrapper, canvas } = await mountGraph(graph);
      const view = () => ({ scale: graph.view.scale, ...graph.view.translate });
      const opening = view();
      await wrapper.get('[aria-label="Zoom in"]').trigger('click');
      drag(canvas.element, -40, -20);

      expect(await viewDuringExport(wrapper.element, view)).toEqual(opening);
    });

    it('does not stack wheel listeners when the diagram re-renders', async () => {
      const graph = graphStub();
      const { canvas } = await mountGraph(graph);

      // container.innerHTML is cleared on re-render but the container element
      // itself survives, so a listener bound per render would double the zoom.
      store.state.diagram = { ...store.state.diagram, graphXml: '<mxGraphModel><root/></mxGraphModel>' };
      await vi.waitFor(() => expect(graph.setPanning).toHaveBeenCalledTimes(2));

      wheel(canvas.element, { deltaY: -100, ctrlKey: true });
      expect(graph.view.scaleAndTranslate).toHaveBeenCalledTimes(1);
    });

    it('keeps the controls off the Export PNG surface', async () => {
      (window as { forgeGlobal?: unknown }).forgeGlobal = {
        forgeContext: { extension: { modal: { macroMode: 'fullscreen', openExport: true } } },
      };
      // @ts-ignore
      window.GraphViewer = vi.fn(() => ({ graph: graphStub(), diagrams: [{}], currentPage: 0 }));

      const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });

      await vi.waitFor(() => expect(macroViewedCalls()).toHaveLength(1));
      // A zoom would change the bounds updateCaptureBox reports to the capture.
      expect(wrapper.find('[role="toolbar"]').exists()).toBe(false);
    });

    it('hides the controls when the render crashed', async () => {
      // @ts-ignore
      window.GraphViewer = vi.fn(() => {
        throw new Error('drawio init boom');
      });

      const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });

      await vi.waitFor(() => expect(viewerLoadFailedCalls()).toHaveLength(1));
      expect(wrapper.find('[role="toolbar"]').exists()).toBe(false);
    });
  });

});

// Staged header (2026-10): multi-page navigation moved from the bottom pill's
// prefix slot into GenericViewer's header (#header-nav), always visible.
describe('ForgeGraphViewer page navigation', () => {
  beforeEach(() => {
    store.state.diagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Graph, graphXml: VALID_XML };
    // @ts-ignore
    window.mxUtils = { parseXml: vi.fn(() => ({ documentElement: {} })) };
    // @ts-ignore — never resolves a viewer; the test drives pageCount directly.
    window.GraphViewer = vi.fn(() => { throw new Error('not under test'); });
  });

  it('renders prev / "N of M" / next into the header nav slot only for multi-page diagrams', async () => {
    const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });
    const nav = () => wrapper.find('.header-nav-slot');
    expect(nav().find('button').exists()).toBe(false);

    const selectPage = vi.fn();
    (wrapper.vm as any).graphViewer = { selectPage, graph: null };
    (wrapper.vm as any).pageCount = 3;
    await wrapper.vm.$nextTick();

    const prev = nav().find('button[aria-label="Previous page"]');
    const next = nav().find('button[aria-label="Next page"]');
    expect(prev.classes()).toContain('viewer-page-nav-btn');
    expect(prev.attributes('disabled')).toBeDefined();
    expect(nav().find('.viewer-page-nav-label').text()).toBe('1 of 3');

    await next.trigger('click');
    expect(selectPage).toHaveBeenCalledWith(1);
    expect(nav().find('.viewer-page-nav-label').text()).toBe('2 of 3');
    expect(wrapper.find('.viewer-pill-btn').exists()).toBe(false);
  });
});

describe('ForgeGraphViewer external icons (icons.diagrams.net through the backend proxy)', () => {
  const ICON = 'https://icons.diagrams.net/assets/azure/1/Azure_Service_Bus_Queues.svg';
  const DATA = 'data:image/svg+xml;base64,PHN2Zy8+';
  const iconCalls = (name: string) => vi.mocked(trackAnalyticsEvent).mock.calls.filter(([n]) => n === name);
  let viewer: any;

  const setup = (decodedXml: string) => {
    vi.clearAllMocks();
    window.__macroLoadStart = 0;
    store.state.diagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Graph, graphXml: VALID_XML };
    // @ts-ignore — DrawIO globals
    window.mxUtils = { parseXml: vi.fn(() => ({ documentElement: {} })), getXml: vi.fn(() => decodedXml) };
    viewer = { diagrams: [], xmlNode: {}, getImageUrl: vi.fn((u: string) => u), graph: { refresh: vi.fn() } };
    // @ts-ignore
    window.GraphViewer = vi.fn(() => viewer);
  };

  it('makes no proxy call and fires no icon event for a diagram without external icons', async () => {
    setup('<mxGraphModel><root><mxCell style="image=img/lib/a.svg;"/></root></mxGraphModel>');
    const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });
    await vi.waitFor(() => expect(macroViewedCalls()).toHaveLength(1));
    expect(callRemote).not.toHaveBeenCalled();
    expect(iconCalls('graph_icon_proxy_requested')).toHaveLength(0);
    expect(viewer.getImageUrl(ICON)).toBe(ICON);
    await expect(awaitExternalIcons(wrapper.get('.graph-viewer-canvas').element)).resolves.toBeUndefined();
  });

  it('renders first, then swaps in the proxied icon: the viewer does not wait for the backend', async () => {
    setup(`<mxGraphModel><root><mxCell style="image=${ICON};"/></root></mxGraphModel>`);
    let answer!: (v: unknown) => void;
    vi.mocked(callRemote).mockReturnValue(new Promise((r) => { answer = r; }));
    const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });
    // Rendered and reported while the backend call is still open.
    expect(window.GraphViewer).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(macroViewedCalls()).toHaveLength(1));
    expect(wrapper.vm.graphRendered).toBe(true);
    expect(viewer.graph.refresh).not.toHaveBeenCalled();
    expect(callRemote).toHaveBeenCalledWith('/graph-icon-proxy', 'POST', { urls: [ICON] });

    answer({ icons: { [ICON]: DATA }, failed: {} });
    await awaitExternalIcons(wrapper.get('.graph-viewer-canvas').element);
    expect(viewer.getImageUrl(ICON)).toBe(DATA);
    expect(viewer.graph.refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps the diagram rendered when the proxy fails, but refuses PNG capture', async () => {
    setup(`<mxGraphModel><root><mxCell style="image=${ICON};"/></root></mxGraphModel>`);
    vi.mocked(callRemote).mockRejectedValue(Object.assign(new Error('HTTP 502'), { status: 502 }));
    const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });
    await vi.waitFor(() => expect(macroViewedCalls()).toHaveLength(1));
    await expect(awaitExternalIcons(wrapper.get('.graph-viewer-canvas').element)).rejects.toThrow(/http_502/);
    expect(wrapper.vm.graphRendered).toBe(true);
    expect(viewerLoadFailedCalls()).toHaveLength(0);
    expect(viewer.graph.refresh).not.toHaveBeenCalled();
    expect(iconCalls('graph_icon_proxy_failed')).toHaveLength(1);
  });

  it('forgets a failed proxy when the next render has no external icons', async () => {
    setup(`<mxGraphModel><root><mxCell style="image=${ICON};"/></root></mxGraphModel>`);
    vi.mocked(callRemote).mockRejectedValue(new Error('boom'));
    const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } });
    const container = wrapper.get('.graph-viewer-canvas').element;
    await expect(awaitExternalIcons(container)).rejects.toThrow();
    (window.mxUtils as any).getXml = vi.fn(() => '<mxGraphModel><root/></mxGraphModel>');
    store.state.diagram = { ...store.state.diagram, graphXml: '<mxGraphModel><root><mxCell id="x"/></root></mxGraphModel>' };
    await wrapper.vm.$nextTick();
    await expect(awaitExternalIcons(container)).resolves.toBeUndefined();
  });
});

// F23 (PR #1575 user test): docking the comments list narrowed the canvas, and
// draw.io refits 100 ms after its resize sensor fires, so the diagram showed
// clipped behind the list first and was rescaled later. The viewer refits in
// the resize observer, before the narrower frame is painted.
describe('ForgeGraphViewer: a narrower canvas refits at once', () => {
  it('refits when the canvas changes size, unless the reader zoomed or panned', async () => {
    let resized: (() => void) | null = null
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { resized = cb }
      observe() {}
      disconnect() {}
    })
    store.state.diagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Graph, graphXml: VALID_XML }
    // @ts-ignore — DrawIO globals
    window.mxUtils = { parseXml: vi.fn(() => ({ documentElement: {} })) }
    const fitGraph = vi.fn()
    // @ts-ignore — GraphViewer global
    window.GraphViewer = vi.fn(() => ({ diagrams: [{}], currentPage: 0, fitGraph, graph: { view: { scale: 1 }, getGraphBounds: () => ({ x: 0, y: 0, width: 100, height: 50 }) } }))
    const wrapper = mount(ForgeGraphViewer, { global: { plugins: [store] } })
    await vi.waitFor(() => expect(resized).not.toBeNull())
    resized!()
    expect(fitGraph).toHaveBeenCalledTimes(1)
    ;(wrapper.vm as any).userMoved = true
    resized!()
    expect(fitGraph).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })
})
