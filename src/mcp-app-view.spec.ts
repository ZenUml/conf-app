import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  applyHostContext,
  currentUserZoom,
  downloadName,
  diagramlyImportUrl,
  diagramlyOrigin,
  extractDiagram,
  fitScale,
  confluenceConnectorUrl,
  isUnsavedRender,
  saveRequestText,
  mcpModeOf,
  fullscreenAvailable,
  onHostMessage,
  onKeyDown,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onWheel,
  resetViewState,
  start,
  toggleFullscreen,
  UI_PROTOCOL_VERSION,
  zoom,
} from './mcp-app-view';
import { compress } from '@/utils/compress';
import { MERMAID_CONFIG } from '@/utils/mermaid/mermaidConfig';
import { inflateRaw } from 'pako';

const drawio = vi.hoisted(() => ({
  ensureDrawioViewerLoaded: vi.fn(async (_base?: string) => {}),
  ensureDrawioMathForDocument: vi.fn(),
}));
vi.mock('@/utils/drawio/loadDrawioViewer', () => drawio);

// The real engine needs a canvas, which jsdom lacks (engine.ts).
const { renderPlantUmlLocally, preloadPlantUmlEngine } = vi.hoisted(() => ({
  renderPlantUmlLocally: vi.fn<(code: string) => Promise<string>>(),
  preloadPlantUmlEngine: vi.fn<() => Promise<void>>(),
}));
vi.mock('@/utils/plantuml/engine', () => ({ renderPlantUmlLocally, preloadPlantUmlEngine }));

const swagger = vi.hoisted(() => {
  const updateSpec = vi.fn();
  const SwaggerUI = Object.assign(vi.fn((_config: Record<string, unknown>) => ({ specActions: { updateSpec } })), {
    presets: { apis: 'apis-preset' },
  });
  return { SwaggerUI, updateSpec };
});
vi.mock('swagger-ui', () => ({ default: swagger.SwaggerUI }));
vi.mock('swagger-ui/dist/swagger-ui.css', () => ({}));

const mermaidMock = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(async (_id: string, _source: string) => ({ svg: '<svg data-test="mermaid-block"></svg>' })),
}));
vi.mock('mermaid', () => ({ default: mermaidMock }));

const sequence = vi.hoisted(() => ({
  setDiagramFontUrl: vi.fn(),
  render: vi.fn(async () => {}),
  getSvg: vi.fn(async () => 'data:image/svg+xml;charset=utf-8,%3Csvg%20data-test%3D%22seq%22%3E%3C%2Fsvg%3E'),
}));
vi.mock('@zenuml/core', () => ({
  default: Object.assign(vi.fn(function () { return { render: sequence.render, getSvg: sequence.getSvg }; }), {
    setDiagramFontUrl: sequence.setDiagramFontUrl,
  }),
}));
vi.mock('@zenuml/core/fonts/IBMPlexSans-Regular-Latin1.woff2?url', () => ({ default: 'https://view.example/mcp-app/assets/plex.woff2' }));
vi.mock('@zenuml/core/fonts/MS-Sans-Serif.ttf?url', () => ({ default: 'https://view.example/mcp-app/assets/mssans.ttf' }));

// `start()` binds its listeners (message, keydown, wheel, pointer*, resize, the
// Safari pinch) to the window and <html> for the life of the iframe, and never
// removes them. Unit files share one jsdom window per worker, so each listener
// would outlive this file: a later file's Escape on window ran the stale
// keydown handler, which, with the module still in fullscreen, asked the host
// to leave it and started two timers (jsdom postMessage + the 10 s answer
// deadline) inside that file's fake clock. Remove every listener a test adds.
type AddedListener = [EventTarget, string, EventListenerOrEventListenerObject, boolean | EventListenerOptions | undefined];
const addedListeners: AddedListener[] = [];
beforeEach(() => {
  for (const target of [window, document.documentElement] as EventTarget[]) {
    const add = target.addEventListener;
    vi.spyOn(target, 'addEventListener').mockImplementation(function (this: EventTarget, type, listener, options) {
      if (listener) addedListeners.push([target, type, listener, options]);
      return add.call(this, type, listener, options);
    });
  }
});
afterEach(() => {
  for (const [target, type, listener, options] of addedListeners.splice(0)) {
    target.removeEventListener(type, listener, options);
  }
  vi.mocked(window.addEventListener).mockRestore?.();
  vi.mocked(document.documentElement.addEventListener).mockRestore?.();
});

describe('extractDiagram', () => {
  // The host decides which of these shapes it hands us, and the answer has
  // differed per host in practice, so all three are supported deliberately
  // rather than by accident.
  it('reads structuredContent when the host provides it', () => {
    expect(extractDiagram({ structuredContent: { diagramType: 'mermaid', dsl: 'graph TD;A-->B;' } }))
      .toEqual({ diagramType: 'mermaid', dsl: 'graph TD;A-->B;', title: undefined });
  });

  it('reads a JSON text block when structuredContent is absent', () => {
    const payload = { diagramType: 'sequence', dsl: 'A->B: hi', title: 'Login' };
    expect(extractDiagram({ content: [{ type: 'text', text: JSON.stringify(payload) }] }))
      .toEqual(payload);
  });

  it('reads a bare payload passed straight through', () => {
    expect(extractDiagram({ diagramType: 'sequence', dsl: 'A->B: hi' }))
      .toEqual({ diagramType: 'sequence', dsl: 'A->B: hi', title: undefined });
  });

  it('accepts `code` as well as `dsl`, so stored custom content renders', () => {
    // `dsl` is what the tools return; `code` is the field Confluence stores.
    expect(extractDiagram({ structuredContent: { diagramType: 'sequence', code: 'A->B: hi' } }))
      .toEqual({ diagramType: 'sequence', dsl: 'A->B: hi', title: undefined });
  });

  it('unwraps the stored body that read_diagram actually returns', () => {
    // The real shape, as Codex hands it to the view: the diagram lives in
    // `source`, a JSON string, not at the top level.
    const read = {
      contentId: '11698177',
      title: 'Order Service',
      type: 'ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence',
      version: 5,
      source: JSON.stringify({ title: 'Order Service', code: 'A->B: hi', diagramType: 'sequence' }),
    };
    const result = { content: [{ type: 'text', text: JSON.stringify(read) }], structuredContent: read };
    expect(extractDiagram(result)).toEqual({ diagramType: 'sequence', dsl: 'A->B: hi', title: 'Order Service' });
  });

  it('takes the source field that matches the stored type, not the stale tabs', () => {
    const stored = {
      title: 'Flow',
      diagramType: 'mermaid',
      code: 'A->B: stale zenuml draft',
      mermaidCode: 'graph TD; A-->B;',
      plantUmlCode: '@startuml\nA -> B\n@enduml',
    };
    expect(extractDiagram({ structuredContent: { source: JSON.stringify(stored) } })?.dsl).toBe('graph TD; A-->B;');
    expect(
      extractDiagram({ structuredContent: { source: JSON.stringify({ ...stored, diagramType: 'plantuml' }) } }),
    ).toEqual({ diagramType: 'plantuml', dsl: '@startuml\nA -> B\n@enduml', title: 'Flow' });
  });

  it('reads read_diagram\'s unwrapped shape: DSL in `source`, type alongside', () => {
    // Since 95920e6d read_diagram returns the DSL itself, not the stored envelope.
    const result = {
      structuredContent: { contentId: '1', title: 'Flow', diagramType: 'mermaid', source: 'graph TD; A-->B;' },
    };
    expect(extractDiagram(result)).toEqual({ diagramType: 'mermaid', dsl: 'graph TD; A-->B;', title: 'Flow' });
  });

  it('keeps a JSON OpenAPI spec in `source`: it is JSON, but not the stored envelope', () => {
    const spec = JSON.stringify({ openapi: '3.0.0', info: { title: 'Pets', version: '1' }, paths: {} });
    expect(
      extractDiagram({ structuredContent: { contentId: '1', title: 'Pets', diagramType: 'OpenAPI', source: spec } }),
    ).toEqual({ diagramType: 'OpenAPI', dsl: spec, title: 'Pets' });
  });

  it('takes a Board\'s boardGraphXml from the stored envelope, not the stale graphXml', () => {
    const stored = {
      title: 'Board',
      diagramType: 'graph',
      graphEditorMode: 'board',
      graphXml: '<mxGraphModel>stale</mxGraphModel>',
      boardGraphXml: '<mxfile>board</mxfile>',
    };
    expect(extractDiagram({ structuredContent: { source: JSON.stringify(stored) } })).toEqual({
      diagramType: 'graph',
      dsl: '<mxfile>board</mxfile>',
      title: 'Board',
    });
    const plain = { ...stored, graphEditorMode: undefined };
    expect(extractDiagram({ structuredContent: { source: JSON.stringify(plain) } })?.dsl).toBe(
      '<mxGraphModel>stale</mxGraphModel>',
    );
  });

  it('takes a Markdown record\'s markdownCode, not the stale code draft (#918)', () => {
    const stored = { title: 'Notes', diagramType: 'markdown', code: 'A->B: stale zenuml draft', markdownCode: '# Notes' };
    expect(extractDiagram({ structuredContent: { source: JSON.stringify(stored) } })?.dsl).toBe('# Notes');
  });

  it('skips a read_diagram source that is bare DSL with no type', () => {
    expect(extractDiagram({ structuredContent: { title: 'x', source: 'A->B: hi' } })).toBeNull();
  });

  it('prefers structuredContent over a text block that disagrees', () => {
    const result = {
      structuredContent: { diagramType: 'mermaid', dsl: 'from-structured' },
      content: [{ type: 'text', text: JSON.stringify({ diagramType: 'sequence', dsl: 'from-text' }) }],
    };
    expect(extractDiagram(result)?.dsl).toBe('from-structured');
  });

  it('skips a text block that is not JSON rather than giving up', () => {
    const result = {
      content: [
        { type: 'text', text: 'Updated the diagram.' },
        { type: 'text', text: JSON.stringify({ diagramType: 'mermaid', dsl: 'graph TD;A-->B;' }) },
      ],
    };
    expect(extractDiagram(result)?.dsl).toBe('graph TD;A-->B;');
  });

  it('returns null when there is no diagram, so the view can say so', () => {
    // A blank iframe is the worst outcome; null is what drives the message.
    for (const empty of [
      undefined,
      null,
      {},
      { content: [] },
      { content: [{ type: 'text', text: 'not json' }] },
      { structuredContent: { diagramType: 'mermaid' } },       // no dsl
      { structuredContent: { dsl: 'graph TD;A-->B;' } },        // no type
      { structuredContent: { diagramType: 42, dsl: 'x' } },
    ]) {
      expect(extractDiagram(empty)).toBeNull();
    }
  });

  it('ignores non-text content blocks', () => {
    expect(extractDiagram({ content: [{ type: 'image', data: 'base64' }] })).toBeNull();
  });
});

/**
 * The handshake, which is what actually decides whether anything renders.
 *
 * Claude Desktop fetched the view and drew nothing (2026-10-03) because the
 * View never answered the host's initialize response with
 * `ui/notifications/initialized`, and the host therefore never sent
 * tool-result. These tests exist so that cannot regress silently: the previous
 * spec covered only extractDiagram, so the whole transport was untested.
 */
describe('mcpModeOf', () => {
  it('reads only the local stamp from structuredContent', () => {
    expect(mcpModeOf({ structuredContent: { mcpMode: 'local' } })).toBe('local');
    expect(mcpModeOf({ structuredContent: { mcpMode: 'render' } })).toBeNull();
    expect(mcpModeOf({ structuredContent: {} })).toBeNull();
    expect(mcpModeOf(undefined)).toBeNull();
  });
});

describe('the host handshake', () => {
  let posted: Array<Record<string, unknown>>;
  let spy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    posted = [];
    spy = vi.spyOn(window, 'postMessage').mockImplementation(((msg: unknown) => {
      posted.push(msg as Record<string, unknown>);
    }) as typeof window.postMessage);
  });

  afterEach(() => spy.mockRestore());

  function fire(data: unknown): void {
    onHostMessage({ data } as MessageEvent);
  }

  it('opens with a conformant ui/initialize request', () => {
    start();
    const init = posted.find((m) => m.method === 'ui/initialize');
    expect(init).toBeDefined();
    expect(typeof init!.id).toBe('number');
    const params = init!.params as Record<string, unknown>;
    // Empty params are what the first version sent; the host needs these.
    expect(params.protocolVersion).toBe(UI_PROTOCOL_VERSION);
    // The schema's names, not the spec example's clientInfo/capabilities,
    // which claude.ai refuses.
    expect(params.appInfo).toMatchObject({ name: expect.any(String), version: expect.any(String) });
    expect(params.appCapabilities).toBeDefined();
    expect(params).not.toHaveProperty('clientInfo');
    expect(params).not.toHaveProperty('capabilities');
  });

  it('answers the initialize response with ui/notifications/initialized', () => {
    start();
    const id = posted.find((m) => m.method === 'ui/initialize')!.id;
    posted.length = 0;
    fire({ jsonrpc: '2.0', id, result: { protocolVersion: UI_PROTOCOL_VERSION, hostInfo: {} } });
    expect(posted.map((m) => m.method)).toContain('ui/notifications/initialized');
  });

  it('does not acknowledge a response that is not ours', () => {
    start();
    posted.length = 0;
    fire({ jsonrpc: '2.0', id: 9999, result: {} });
    expect(posted.map((m) => m.method)).not.toContain('ui/notifications/initialized');
  });

  it('says so rather than hanging when the host refuses the view', () => {
    start();
    const id = posted.find((m) => m.method === 'ui/initialize')!.id;
    posted.length = 0;
    fire({ jsonrpc: '2.0', id, error: { code: -32000, message: 'nope' } });
    expect(posted.map((m) => m.method)).not.toContain('ui/notifications/initialized');
  });
});

describe('drawing a PlantUML result', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>hi</text></svg>';
  const beacon = vi.fn((_url: string, _body: string) => true);
  const reports = () => beacon.mock.calls.map(([url, body]) => ({ path: new URL(url).pathname, body: JSON.parse(body) }));
  const result = (structuredContent: Record<string, unknown>) =>
    onHostMessage({
      data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent } },
    } as MessageEvent);

  beforeEach(() => {
    resetViewState();
    document.body.innerHTML = '<div id="app"></div>';
    beacon.mockClear();
    vi.stubGlobal('navigator', { ...navigator, sendBeacon: beacon });
    renderPlantUmlLocally.mockReset();
    renderPlantUmlLocally.mockResolvedValue(svg);
    preloadPlantUmlEngine.mockReset();
    preloadPlantUmlEngine.mockResolvedValue(undefined);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('draws with the local engine, as an image, and asks no server', async () => {
    const dsl = '@startuml\nAlice -> Bob: hi\n@enduml';
    result({ diagramType: 'PlantUml', dsl, title: 'Greeting' });

    await vi.waitFor(() => expect(document.querySelector('#app img')).not.toBeNull());
    const img = document.querySelector('#app img') as HTMLImageElement;
    expect(renderPlantUmlLocally).toHaveBeenCalledWith(dsl);
    // A data URL, so nothing in the drawing can run or reach the network.
    expect(img.getAttribute('src')).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
    expect(img.alt).toBe('Greeting');

    img.onload?.(new Event('load'));
    await vi.waitFor(() => expect(beacon).toHaveBeenCalledOnce());
    expect(reports()).toEqual([{
      path: '/mcp/view-event',
      body: { macro_type: 'plantuml', render_outcome: 'rendered', fullscreen_available: false, plantuml_renderer: 'local' },
    }]);
  });

  it('marks the report as local only when the result says the local server sent it', async () => {
    const dsl = '@startuml\nAlice -> Bob: hi\n@enduml';
    result({ diagramType: 'PlantUml', dsl, mcpMode: 'local' });
    await vi.waitFor(() => expect(document.querySelector('#app img')).not.toBeNull());
    (document.querySelector('#app img') as HTMLImageElement).onload?.(new Event('load'));
    await vi.waitFor(() => expect(beacon).toHaveBeenCalledOnce());

    // The next result, from a remote server, must not inherit the mode.
    result({ diagramType: 'PlantUml', dsl });
    await vi.waitFor(() => expect(renderPlantUmlLocally).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(document.querySelector('#app img')).not.toBeNull());
    (document.querySelector('#app img') as HTMLImageElement).onload?.(new Event('load'));
    await vi.waitFor(() => expect(beacon).toHaveBeenCalledTimes(2));

    expect(reports().map((r) => r.body.mcp_mode)).toEqual(['local', undefined]);
  });

  it('shows the error and reports why when the engine cannot draw it, with no fallback', async () => {
    const dsl = '@startuml\n!include <azure/Foo>\n@enduml';
    const failure = Object.assign(new Error('This diagram uses an !include library that is not available yet'), { reason: 'include' });
    renderPlantUmlLocally.mockRejectedValue(failure);
    result({ diagramType: 'plantuml', dsl });

    await vi.waitFor(() =>
      expect(document.querySelector('#app')?.textContent).toMatch(/!include library that is not available/),
    );
    expect(document.querySelector('#app img')).toBeNull();
    expect(reports()[0].body).toEqual({
      macro_type: 'plantuml', render_outcome: 'failed', fullscreen_available: false, plantuml_renderer: 'failed', plantuml_failure_reason: 'include',
    });
    expect(JSON.stringify(reports())).not.toContain('azure');
  });

  it('says the download failed, not that the library is missing, when a chunk will not load', async () => {
    renderPlantUmlLocally.mockRejectedValue(Object.assign(new Error('chunk 404'), { reason: 'load_failed' }));
    result({ diagramType: 'plantuml', dsl: '@startuml\n!include <C4/C4_Context>\n@enduml' });

    await vi.waitFor(() =>
      expect(document.querySelector('#app')?.textContent).toMatch(/Could not download the diagram renderer/),
    );
    expect(document.querySelector('#app')?.textContent).not.toMatch(/chunk 404/);
    expect(reports()[0].body).toEqual({
      macro_type: 'plantuml', render_outcome: 'failed', fullscreen_available: false, plantuml_renderer: 'failed', plantuml_failure_reason: 'load_failed',
    });
  });

  it('never lets a failed report break the drawing', async () => {
    beacon.mockImplementation(() => { throw new Error('blocked'); });
    result({ diagramType: 'plantuml', dsl: '@startuml\n@enduml' });
    await vi.waitFor(() => expect(document.querySelector('#app img')).not.toBeNull());
    (document.querySelector('#app img') as HTMLImageElement).onload?.(new Event('load'));
    await vi.waitFor(() => expect(beacon).toHaveBeenCalled());
    expect(document.querySelector('#app img')).not.toBeNull();
  });
});

function deliver(structuredContent: Record<string, unknown>): void {
  onHostMessage({
    data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent } },
  } as MessageEvent);
}

describe('drawing a Sequence result', () => {
  it('configures hosted fonts before the first render in the host sandbox', async () => {
    document.body.innerHTML = '<div id="app"></div>';
    sequence.setDiagramFontUrl.mockClear();
    sequence.render.mockClear();
    sequence.render.mockImplementationOnce(async () => {
      // Check at render time: configuring after render still attempts the
      // embedded data: font, which strict MCP host CSP refuses.
      expect(sequence.setDiagramFontUrl.mock.calls).toEqual([
        ['https://view.example/mcp-app/assets/plex.woff2'],
        ['https://view.example/mcp-app/assets/mssans.ttf', 'MS Sans Serif'],
      ]);
    });

    deliver({ diagramType: 'Sequence', dsl: 'Alice->Bob.hello()' });

    await vi.waitFor(() => expect(sequence.render).toHaveBeenCalledWith(
      'Alice->Bob.hello()', { theme: 'theme-default', stickyOffset: false },
    ));
    await vi.waitFor(() => expect(document.querySelector('#app')?.textContent).toBe(''));
  });
});

describe('drawing a Graph result', () => {
  const GraphViewer = vi.fn();
  const parseXml = vi.fn((xml: string) => new DOMParser().parseFromString(xml, 'text/xml'));

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    GraphViewer.mockClear();
    drawio.ensureDrawioViewerLoaded.mockClear();
    drawio.ensureDrawioMathForDocument.mockClear();
    vi.stubGlobal('GraphViewer', GraphViewer);
    vi.stubGlobal('mxUtils', { parseXml });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('loads the DrawIO viewer from our origin and draws the XML, with no link-out lightbox', async () => {
    deliver({ diagramType: 'graph', source: '<mxGraphModel><root/></mxGraphModel>' });

    await vi.waitFor(() => expect(GraphViewer).toHaveBeenCalledTimes(1));
    // An absolute base, never the frame's: the frame's base is the host sandbox.
    expect(drawio.ensureDrawioViewerLoaded.mock.calls[0][0]).toMatch(/^[a-z]+:\/\//);
    const [container, node, config] = GraphViewer.mock.calls[0];
    expect(document.querySelector('#app')?.contains(container)).toBe(true);
    expect((node as Element).nodeName).toBe('mxGraphModel');
    expect(config).toMatchObject({ 'auto-fit': false, lightbox: false });
    // Before the GraphViewer: only Editors created after initMath typeset math.
    expect(drawio.ensureDrawioMathForDocument.mock.calls[0][0]).toBe(node);
    expect(drawio.ensureDrawioMathForDocument.mock.invocationCallOrder[0]).toBeLessThan(GraphViewer.mock.invocationCallOrder[0]);
  });

  it('decompresses a legacy compressed record before drawing it', async () => {
    deliver({ diagramType: 'graph', source: compress('<mxGraphModel><root/></mxGraphModel>') });

    await vi.waitFor(() => expect(GraphViewer).toHaveBeenCalledTimes(1));
    expect((GraphViewer.mock.calls[0][1] as Element).nodeName).toBe('mxGraphModel');
  });

  it('says so rather than drawing garbage when the source is not XML', async () => {
    deliver({ diagramType: 'graph', source: 'A -> B' });

    await vi.waitFor(() => expect(document.querySelector('#app')?.textContent).toMatch(/Could not draw/));
    expect(GraphViewer).not.toHaveBeenCalled();
  });
});

describe('drawing an OpenAPI result', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    swagger.SwaggerUI.mockClear();
    swagger.updateSpec.mockClear();
  });

  it('hands the spec to a read-only swagger-ui: no Try it out, no validator call-out', async () => {
    const spec = 'openapi: 3.0.0\ninfo:\n  title: Pets\n  version: "1"\npaths: {}\n';
    deliver({ diagramType: 'OpenAPI', source: spec });

    await vi.waitFor(() => expect(swagger.updateSpec).toHaveBeenCalledWith(spec));
    const config = swagger.SwaggerUI.mock.calls[0][0];
    expect(config).toMatchObject({ supportedSubmitMethods: [], validatorUrl: null, presets: ['apis-preset'] });
    expect(document.querySelector('#app')?.contains(config.domNode as Node)).toBe(true);
  });
});

describe('drawing an AsyncAPI result', () => {
  beforeEach(() => { document.body.innerHTML = '<div id="app"></div>'; });

  it('draws an outline of the spec read_diagram returns', async () => {
    const spec = [
      'asyncapi: 3.0.0',
      'info:',
      '  title: Orders',
      '  version: 1.2.0',
      'channels:',
      '  orderPlaced:',
      '    address: orders/placed',
      'operations:',
      '  publishOrder:',
      '    action: send',
      '    channel:',
      '      $ref: "#/channels/orderPlaced"',
      '',
    ].join('\n');
    deliver({ diagramType: 'AsyncAPI', source: spec });

    await vi.waitFor(() => expect(document.querySelector('#app .zen-asyncapi h1')?.textContent).toBe('Orders'));
    const text = document.querySelector('#app')?.textContent ?? '';
    expect(text).toContain('Version 1.2.0');
    expect(text).toContain('orders/placed');
    expect(text).toMatch(/send\s*orderPlaced/);
  });

  it('says why when the source is not AsyncAPI', async () => {
    deliver({ diagramType: 'asyncapi', source: 'info:\n  title: x\n' });
    await vi.waitFor(() => expect(document.querySelector('#app')?.textContent).toMatch(/Could not draw the diagram: .*asyncapi/));
  });
});

describe('drawing a Markdown result', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    mermaidMock.render.mockClear();
  });

  it('renders the document and draws its mermaid blocks with the view\'s own Mermaid', async () => {
    const dsl = '# Notes\n\nSome **bold** text.\n\n```mermaid\nflowchart TD\n  A --> B\n```\n';
    deliver({ diagramType: 'markdown', dsl });

    await vi.waitFor(() => expect(document.querySelector('#app .zen-mcp-markdown h1')?.textContent).toBe('Notes'));
    expect(document.querySelector('#app strong')?.textContent).toBe('bold');
    expect(mermaidMock.render).toHaveBeenCalledWith(expect.stringMatching(/^zen-mcp-/), 'flowchart TD\n  A --> B\n');
    expect(document.querySelector('#app [data-test="mermaid-block"]')).not.toBeNull();
  });

  it('keeps raw HTML in the document escaped', async () => {
    deliver({ diagramType: 'markdown', dsl: 'Hi <img src=x onerror="alert(1)">' });
    await vi.waitFor(() => expect(document.querySelector('#app .zen-mcp-markdown')).not.toBeNull());
    expect(document.querySelector('#app img')).toBeNull();
  });
});

// Mermaid 12 defaults to the elk layout and the neo look. The view draws with
// the app's own site config so a diagram here looks as it does in Confluence.
describe('drawing with the app\'s Mermaid config', () => {
  const expected = { ...MERMAID_CONFIG, securityLevel: 'strict' };

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    mermaidMock.initialize.mockClear();
    mermaidMock.render.mockClear();
  });

  it('initializes Mermaid with MERMAID_CONFIG and the strict security level for a Mermaid result', async () => {
    deliver({ diagramType: 'mermaid', dsl: 'flowchart TD\n  A --> B\n' });
    await vi.waitFor(() => expect(mermaidMock.render).toHaveBeenCalled());
    expect(mermaidMock.initialize).toHaveBeenLastCalledWith(expected);
  });

  it('does the same for the mermaid blocks of a Markdown result', async () => {
    deliver({ diagramType: 'markdown', dsl: '```mermaid\nflowchart TD\n  A --> B\n```\n' });
    await vi.waitFor(() => expect(mermaidMock.render).toHaveBeenCalled());
    expect(mermaidMock.initialize).toHaveBeenLastCalledWith(expected);
  });
});

// #1038: the renderer download is the slow part of a first diagram, so it
// starts on tool-input, and a failed download says so instead of hanging.
describe('loading the renderer', () => {
  type View = typeof import('./mcp-app-view');
  let view: View;
  const GraphViewer = vi.fn();

  beforeEach(async () => {
    // A fresh module per test: the view keeps one download per renderer.
    vi.resetModules();
    view = await import('./mcp-app-view');
    document.body.innerHTML = '<div id="app"></div>';
    GraphViewer.mockClear();
    drawio.ensureDrawioViewerLoaded.mockReset();
    drawio.ensureDrawioViewerLoaded.mockImplementation(async () => {});
    vi.stubGlobal('GraphViewer', GraphViewer);
    vi.stubGlobal('mxUtils', { parseXml: (xml: string) => new DOMParser().parseFromString(xml, 'text/xml') });
  });
  afterEach(() => vi.unstubAllGlobals());

  function input(args: Record<string, unknown>): void {
    view.onHostMessage({
      data: { jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: args } },
    } as MessageEvent);
  }
  function result(structuredContent: Record<string, unknown>): void {
    view.onHostMessage({
      data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent } },
    } as MessageEvent);
  }
  const XML = '<mxGraphModel><root/></mxGraphModel>';

  it('reads the coming diagram type from the tool input, detecting it when diagramType is left out', () => {
    expect(view.typeFromToolInput({ arguments: { diagramType: 'Mermaid', source: 'A->B.call()' } })).toBe('mermaid');
    expect(view.typeFromToolInput({ arguments: { source: 'flowchart TD\n A --> B' } })).toBe('mermaid');
    expect(view.typeFromToolInput({ arguments: { source: '@startuml\nA -> B\n@enduml' } })).toBe('plantuml');
    expect(view.typeFromToolInput({ arguments: { source: 'A->B.call()' } })).toBe('sequence');
    // read_diagram and friends carry no source in their input
    expect(view.typeFromToolInput({ arguments: { cloudId: 'c', contentId: '1' } })).toBeNull();
    expect(view.typeFromToolInput(undefined)).toBeNull();
  });

  it('starts the download on tool-input, before the tool has answered', async () => {
    input({ diagramType: 'graph', source: XML });

    await vi.waitFor(() => expect(drawio.ensureDrawioViewerLoaded).toHaveBeenCalledTimes(1));
    expect(document.querySelector('#app')?.textContent).toBe('Loading the renderer…');
    expect(GraphViewer).not.toHaveBeenCalled();
  });

  it('downloads once: the result reuses the download the input started', async () => {
    input({ diagramType: 'graph', source: XML });
    result({ diagramType: 'graph', source: XML });

    await vi.waitFor(() => expect(GraphViewer).toHaveBeenCalledTimes(1));
    // once by the shared download; renderGraph's own call returns at once in the real loader
    expect(drawio.ensureDrawioViewerLoaded.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('keeps the old status when the input does not say which renderer', () => {
    input({ cloudId: 'c', contentId: '1' });
    expect(document.querySelector('#app')?.textContent).toBe('Loading the diagram…');
  });

  it('says the renderer could not be downloaded, and tries again on the next result', async () => {
    drawio.ensureDrawioViewerLoaded.mockRejectedValueOnce(new Error('network timeout'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    result({ diagramType: 'graph', source: XML });
    await vi.waitFor(() =>
      expect(document.querySelector('#app')?.textContent).toMatch(/Could not download the diagram renderer.*ask again/),
    );
    expect(GraphViewer).not.toHaveBeenCalled();

    result({ diagramType: 'graph', source: XML });
    await vi.waitFor(() => expect(GraphViewer).toHaveBeenCalledTimes(1));
  });
});

describe('fitting a drawing to its container', () => {
  const natural = { width: 1000, height: 400 };

  it('shrinks a wide drawing to the inline width, and never enlarges one inline', () => {
    expect(fitScale(natural, { width: 500, height: null }, false)).toBe(0.5);
    expect(fitScale({ width: 200, height: 100 }, { width: 500, height: null }, false)).toBe(1);
  });

  it('fits both width and height in fullscreen, enlarging up to a cap', () => {
    expect(fitScale(natural, { width: 2000, height: 400 }, true)).toBe(1);
    expect(fitScale({ width: 100, height: 50 }, { width: 2000, height: 1000 }, true)).toBe(3);
    expect(fitScale(natural, { width: 2000, height: 200 }, true)).toBe(0.5);
  });

  it('stops shrinking where the drawing would be unreadable, and lets the frame scroll', () => {
    expect(fitScale({ width: 10000, height: 100 }, { width: 500, height: null }, false)).toBe(0.25);
  });
});

describe('fullscreen', () => {
  let posted: Array<Record<string, unknown>>;
  let spy: ReturnType<typeof vi.spyOn>;
  const beacon = vi.fn((_url: string, _body: string) => true);
  const fire = (data: unknown) => onHostMessage({ data } as MessageEvent);
  const button = () => document.getElementById('zen-mcp-fullscreen') as HTMLButtonElement | null;
  const draw = async () => {
    fire({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: { diagramType: 'mermaid', dsl: 'graph TD;A-->B;' } } });
    await vi.waitFor(() => expect(document.querySelector('#app .zen-mcp-fit-inner svg')).not.toBeNull());
  };
  /** Answer the latest display-mode request the way a host would. */
  const answer = (reply: Record<string, unknown>) => {
    const req = posted.filter((m) => m.method === 'ui/request-display-mode').at(-1)!;
    fire({ jsonrpc: '2.0', id: req.id, ...reply });
    return req;
  };
  const fullscreenReports = () =>
    beacon.mock.calls.map(([, body]) => JSON.parse(body)).filter((b) => b.kind === 'fullscreen');

  beforeEach(() => {
    resetViewState();
    document.body.innerHTML = '<div id="app"></div>';
    posted = [];
    spy = vi.spyOn(window, 'postMessage').mockImplementation(((msg: unknown) => {
      posted.push(msg as Record<string, unknown>);
    }) as typeof window.postMessage);
    beacon.mockClear();
    vi.stubGlobal('navigator', { ...navigator, sendBeacon: beacon });
  });

  afterEach(() => {
    spy.mockRestore();
    vi.unstubAllGlobals();
  });

  it('tells the host the view supports fullscreen', () => {
    start();
    const init = posted.find((m) => m.method === 'ui/initialize')!;
    expect((init.params as { appCapabilities: unknown }).appCapabilities).toEqual({ availableDisplayModes: ['inline', 'fullscreen'] });
  });

  it('reads the host context from the initialize result', () => {
    start();
    const id = posted.find((m) => m.method === 'ui/initialize')!.id;
    fire({ jsonrpc: '2.0', id, result: { protocolVersion: UI_PROTOCOL_VERSION, hostContext: { availableDisplayModes: ['inline', 'fullscreen'] } } });
    expect(fullscreenAvailable()).toBe(true);
  });

  it('shows no button where the host does not offer fullscreen', async () => {
    applyHostContext({ availableDisplayModes: ['inline'] });
    await draw();
    expect(button()).toBeNull();
    expect(JSON.parse(beacon.mock.calls[0][1])).toMatchObject({ macro_type: 'mermaid', fullscreen_available: false });
  });

  it('shows the button once a diagram is drawn where the host offers fullscreen', async () => {
    applyHostContext({ availableDisplayModes: ['inline', 'fullscreen'] });
    expect(button()).toBeNull(); // nothing to enlarge yet
    await draw();
    expect(button()?.getAttribute('aria-label')).toBe('Fullscreen');
    expect(JSON.parse(beacon.mock.calls[0][1])).toMatchObject({ fullscreen_available: true });
  });

  it('asks the host for fullscreen, follows its answer, and reports it', async () => {
    applyHostContext({ availableDisplayModes: ['inline', 'fullscreen'], displayMode: 'inline' });
    await draw();
    button()!.click();
    const req = answer({ result: { mode: 'fullscreen' } });
    expect(req.params).toEqual({ mode: 'fullscreen' });
    await vi.waitFor(() => expect(fullscreenReports()).toHaveLength(1));
    expect(document.documentElement.dataset.displayMode).toBe('fullscreen');
    expect(button()?.getAttribute('aria-label')).toBe('Exit fullscreen');
    expect(fullscreenReports()[0]).toEqual({ kind: 'fullscreen', macro_type: 'mermaid', fullscreen_outcome: 'entered' });

    const leaving = toggleFullscreen();
    expect(answer({ result: { mode: 'inline' } }).params).toEqual({ mode: 'inline' });
    await leaving;
    expect(fullscreenReports()[1].fullscreen_outcome).toBe('exited');
    expect(button()?.getAttribute('aria-label')).toBe('Fullscreen');
  });

  it('stays inline when the host answers with the mode it was in', async () => {
    applyHostContext({ availableDisplayModes: ['inline', 'fullscreen'], displayMode: 'inline' });
    await draw();
    const asking = toggleFullscreen();
    answer({ result: { mode: 'inline' } });
    await asking;
    expect(document.documentElement.dataset.displayMode).toBe('inline');
    expect(fullscreenReports()[0].fullscreen_outcome).toBe('declined');
  });

  it('reports a failure when the host answers with an error', async () => {
    applyHostContext({ availableDisplayModes: ['inline', 'fullscreen'] });
    await draw();
    const asking = toggleFullscreen();
    answer({ error: { code: -32601, message: 'no' } });
    await asking;
    expect(fullscreenReports()[0].fullscreen_outcome).toBe('failed');
  });

  it('follows the host when it leaves fullscreen on its own', async () => {
    applyHostContext({ availableDisplayModes: ['inline', 'fullscreen'], displayMode: 'fullscreen' });
    await draw();
    fire({ jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { displayMode: 'inline' } });
    expect(document.documentElement.dataset.displayMode).toBe('inline');
    expect(button()?.getAttribute('aria-label')).toBe('Fullscreen');
    expect(fullscreenAvailable()).toBe(true); // a partial update keeps the rest
  });
});

// PR 1176 fitted sequence diagrams on their own; they now share the fit every
// drawing uses, which is what makes fullscreen fit them to the screen too.
describe('fitting a sequence diagram to the frame', () => {
  let natural = { width: 0, height: 0 };
  const restore: Array<() => void> = [];

  /** jsdom has no layout: give the fit box's inner element the size a browser would. */
  function stubLayout(frameWidth: number): void {
    const offset = (key: 'offsetWidth' | 'offsetHeight', pick: () => number) => {
      const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)!;
      Object.defineProperty(HTMLElement.prototype, key, {
        configurable: true,
        get(this: HTMLElement) {
          return this.classList.contains('zen-mcp-fit-inner') ? pick() : 0;
        },
      });
      restore.push(() => Object.defineProperty(HTMLElement.prototype, key, original));
    };
    offset('offsetWidth', () => natural.width);
    offset('offsetHeight', () => natural.height);
    applyHostContext({ containerDimensions: { width: frameWidth } });
  }

  const drawSequence = async () => {
    deliver({ diagramType: 'sequence', dsl: 'A->B.hi()' });
    await vi.waitFor(() => expect(document.querySelector<HTMLElement>('#app .zen-mcp-fit')?.dataset.scale).toBeDefined());
    const box = document.querySelector<HTMLElement>('#app .zen-mcp-fit')!;
    return { box, inner: box.querySelector<HTMLElement>('.zen-mcp-fit-inner')! };
  };

  beforeEach(() => {
    resetViewState();
    document.body.innerHTML = '<div id="app"></div>';
  });

  afterEach(() => {
    while (restore.length) restore.pop()!();
  });

  it('draws into the fit box, scales a wide diagram down to the frame width and sizes the box to the scaled height', async () => {
    natural = { width: 1128, height: 600 };
    stubLayout(884 + 16); // the frame, plus the page margins
    const { box, inner } = await drawSequence();
    const ZenUml = (await import('@zenuml/core')).default as unknown as ReturnType<typeof vi.fn>;
    expect(ZenUml.mock.calls.at(-1)![0]).toBe(inner);
    const scale = 884 / 1128;
    expect(inner.style.transform).toBe(`scale(${scale})`);
    expect(box.style.width).toBe(`${Math.ceil(1128 * scale)}px`);
    expect(box.style.height).toBe(`${Math.ceil(600 * scale)}px`);
  });

  it('leaves a diagram that already fits at its own size, never magnified', async () => {
    natural = { width: 400, height: 300 };
    stubLayout(900);
    const { box, inner } = await drawSequence();
    expect(inner.style.transform).toBe('');
    expect(box.dataset.scale).toBe('1.000');
    expect(box.style.height).toBe('300px');
  });

  it('does nothing before the diagram has a size', async () => {
    natural = { width: 0, height: 0 };
    stubLayout(900);
    deliver({ diagramType: 'sequence', dsl: 'A->B.hi()' });
    await vi.waitFor(() => expect(document.querySelector('#app .zen-mcp-fit-inner')).not.toBeNull());
    await new Promise((r) => setTimeout(r, 0));
    const box = document.querySelector<HTMLElement>('#app .zen-mcp-fit')!;
    expect(box.dataset.scale).toBeUndefined();
    expect(box.style.height).toBe('');
  });
});

describe('zooming a drawing', () => {
  let natural = { width: 1000, height: 400 };
  const restore: Array<() => void> = [];
  const beacon = vi.fn((_url: string, _body: string) => true);
  const zoomReports = () => beacon.mock.calls.map(([, body]) => JSON.parse(body)).filter((b) => b.kind === 'zoom');
  const box = () => document.querySelector<HTMLElement>('#app .zen-mcp-fit')!;
  const scale = () => Number(box().dataset.scale);

  function stubLayout(): void {
    for (const key of ['offsetWidth', 'offsetHeight'] as const) {
      const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)!;
      Object.defineProperty(HTMLElement.prototype, key, {
        configurable: true,
        get(this: HTMLElement) {
          if (!this.classList.contains('zen-mcp-fit-inner')) return 0;
          return key === 'offsetWidth' ? natural.width : natural.height;
        },
      });
      restore.push(() => Object.defineProperty(HTMLElement.prototype, key, original));
    }
  }

  const drawMermaid = async () => {
    deliver({ diagramType: 'mermaid', dsl: 'graph TD;A-->B;' });
    await vi.waitFor(() => expect(box()?.dataset.scale).toBeDefined());
  };

  beforeEach(() => {
    resetViewState();
    document.body.innerHTML = '<div id="app"></div>';
    natural = { width: 1000, height: 400 };
    stubLayout();
    applyHostContext({ containerDimensions: { width: 516 } }); // 500 after the page margins
    beacon.mockClear();
    vi.stubGlobal('navigator', { ...navigator, sendBeacon: beacon });
  });

  afterEach(() => {
    while (restore.length) restore.pop()!();
    vi.unstubAllGlobals();
  });

  it('shows zoom controls for a drawing, with the fitted percentage', async () => {
    await drawMermaid();
    expect(document.getElementById('zen-mcp-zoom-in')).not.toBeNull();
    expect(document.getElementById('zen-mcp-zoom-out')).not.toBeNull();
    expect(document.getElementById('zen-mcp-zoom-fit')?.textContent).toBe('50%');
  });

  it('shows no zoom controls for a document, which reflows instead', async () => {
    deliver({ diagramType: 'markdown', dsl: '# Title' });
    await vi.waitFor(() => expect(document.querySelector('#app .zen-mcp-markdown')).not.toBeNull());
    expect(document.getElementById('zen-mcp-zoom-in')).toBeNull();
    expect(zoom('zoom_in')).toBe(false);
  });

  it('zooms by the viewer\'s 1.2 step on top of the fit, and goes back to fit', async () => {
    await drawMermaid();
    document.getElementById('zen-mcp-zoom-in')!.click();
    expect(scale()).toBeCloseTo(0.6, 3);
    expect(box().style.width).toBe('600px');
    expect(document.getElementById('zen-mcp-zoom-fit')?.textContent).toBe('60%');
    document.getElementById('zen-mcp-zoom-out')!.click();
    document.getElementById('zen-mcp-zoom-out')!.click();
    expect(currentUserZoom()).toBeCloseTo(1 / 1.2, 5);
    document.getElementById('zen-mcp-zoom-fit')!.click();
    expect(currentUserZoom()).toBe(1);
    expect(scale()).toBe(0.5);
    expect(zoomReports().map((r) => r.viewport_action)).toEqual(['zoom_in', 'zoom_out', 'zoom_out', 'fit']);
    expect(zoomReports()[0]).toEqual({ kind: 'zoom', macro_type: 'mermaid', viewport_action: 'zoom_in', viewport_input: 'toolbar', fullscreen_active: false });
  });

  it('stops at the viewer\'s limits and reports nothing that did not change', async () => {
    await drawMermaid();
    for (let i = 0; i < 40; i++) zoom('zoom_in');
    expect(currentUserZoom()).toBe(12);
    expect(zoom('zoom_in')).toBe(false);
    expect(zoom('fit')).toBe(true);
    expect(zoom('fit')).toBe(false);
  });

  it('zooms with + - 0, but leaves Ctrl/Cmd keys to the browser', async () => {
    await drawMermaid();
    onKeyDown(new KeyboardEvent('keydown', { key: '+' }));
    expect(currentUserZoom()).toBeCloseTo(1.2, 5);
    onKeyDown(new KeyboardEvent('keydown', { key: '-', ctrlKey: true }));
    expect(currentUserZoom()).toBeCloseTo(1.2, 5);
    onKeyDown(new KeyboardEvent('keydown', { key: '0' }));
    expect(currentUserZoom()).toBe(1);
    expect(zoomReports().map((r) => r.viewport_input)).toEqual(['keyboard', 'keyboard']);
  });

  const wheel = (init: WheelEventInit) => {
    const e = new WheelEvent('wheel', { cancelable: true, ...init });
    onWheel(e);
    return e;
  };

  it('leaves a plain wheel to scroll the conversation when inline', async () => {
    await drawMermaid();
    const e = wheel({ deltaY: 1000 }); // ten ticks down, as when scrolling past the diagram
    expect(e.defaultPrevented).toBe(false);
    expect(currentUserZoom()).toBe(1);
    expect(zoomReports()).toHaveLength(0);
  });

  // One Ctrl/Cmd + mouse-wheel notch, capped at 50px, zooms exp(50 * 0.002): the
  // Confluence viewer's continuous curve (classifyWheel).
  const NOTCH = Math.exp(0.1);

  it('zooms inline on Ctrl/Cmd + wheel and on a pinch, reporting one gesture once', async () => {
    await drawMermaid();
    expect(wheel({ deltaY: -100, ctrlKey: true }).defaultPrevented).toBe(true);
    expect(currentUserZoom()).toBeCloseTo(NOTCH, 5);
    wheel({ deltaY: -100, metaKey: true });
    expect(currentUserZoom()).toBeCloseTo(NOTCH * NOTCH, 5);
    wheel({ deltaY: -10, ctrlKey: true }); // a trackpad pinch frame: small delta, steeper curve
    expect(currentUserZoom()).toBeCloseTo(NOTCH * NOTCH * Math.exp(0.1), 5);
    expect(zoomReports()).toHaveLength(1);
    expect(zoomReports()[0]).toMatchObject({ viewport_action: 'zoom_in', viewport_input: 'wheel' });
  });

  it('leaves Shift and sideways scrolling to the host when inline', async () => {
    await drawMermaid();
    expect(wheel({ deltaY: 100, shiftKey: true }).defaultPrevented).toBe(false);
    expect(wheel({ deltaX: 80, deltaY: 5 }).defaultPrevented).toBe(false);
    expect(currentUserZoom()).toBe(1);
  });

  it('zooms on a plain vertical wheel in fullscreen, as the Confluence fullscreen viewer does', async () => {
    await drawMermaid();
    applyHostContext({ displayMode: 'fullscreen' });
    expect(wheel({ deltaY: -100 }).defaultPrevented).toBe(true);
    expect(currentUserZoom()).toBeCloseTo(NOTCH, 5);
  });

  it('pans in fullscreen on Shift + wheel and on a sideways swipe, without zooming', async () => {
    await drawMermaid();
    applyHostContext({ displayMode: 'fullscreen' });
    const app = document.getElementById('app')!;
    app.scrollLeft = 0;
    app.scrollTop = 0;
    expect(wheel({ deltaY: 100, shiftKey: true }).defaultPrevented).toBe(true);
    expect(app.scrollLeft).toBe(100);
    expect(wheel({ deltaX: 40, deltaY: 5 }).defaultPrevented).toBe(true);
    expect(app.scrollLeft).toBe(140);
    expect(app.scrollTop).toBe(5);
    expect(currentUserZoom()).toBe(1);
    expect(zoomReports()).toHaveLength(0);
  });

  describe('dragging', () => {
    const pointer = (type: 'down' | 'move' | 'up', x: number, y: number, target: Element) => {
      const e = { button: 0, pointerId: 7, clientX: x, clientY: y, target, preventDefault: vi.fn() } as unknown as PointerEvent;
      if (type === 'down') onPointerDown(e);
      else if (type === 'move') onPointerMove(e);
      else onPointerUp(e);
      return e;
    };

    it('pans a fullscreen drawing past a 4px tolerance, and ends on release', async () => {
      await drawMermaid();
      applyHostContext({ displayMode: 'fullscreen' });
      const app = document.getElementById('app')!;
      app.scrollLeft = 200;
      app.scrollTop = 100;
      const target = box();
      pointer('down', 50, 50, target);
      pointer('move', 52, 51, target); // within the tolerance: still a click
      expect(app.scrollLeft).toBe(200);
      pointer('move', 60, 55, target);
      expect(app.scrollLeft).toBe(190);
      expect(app.scrollTop).toBe(95);
      expect(document.documentElement.dataset.dragging).toBe('true');
      pointer('up', 60, 55, target);
      expect(document.documentElement.dataset.dragging).toBeUndefined();
      pointer('move', 90, 90, target); // released: no more panning
      expect(app.scrollLeft).toBe(190);
    });

    it('does not drag inline, where the host scrolls', async () => {
      await drawMermaid();
      const app = document.getElementById('app')!;
      app.scrollLeft = 200;
      const target = box();
      pointer('down', 50, 50, target);
      pointer('move', 90, 90, target);
      expect(app.scrollLeft).toBe(200);
    });
  });

  it('leaves the wheel to scroll a document', async () => {
    deliver({ diagramType: 'markdown', dsl: '# Title' });
    await vi.waitFor(() => expect(document.querySelector('#app .zen-mcp-markdown')).not.toBeNull());
    const e = new WheelEvent('wheel', { cancelable: true, deltaY: -100 });
    onWheel(e);
    expect(e.defaultPrevented).toBe(false);
  });

  it('keeps the middle in place by scrolling #app, not the page, in fullscreen', async () => {
    await drawMermaid();
    applyHostContext({ displayMode: 'fullscreen' });
    const app = document.getElementById('app')!;
    const page = document.scrollingElement ?? document.documentElement;
    restore.push(() => {
      delete (app as unknown as Record<string, unknown>).scrollHeight;
      delete (app as unknown as Record<string, unknown>).clientHeight;
    });
    // #app's content grows with the zoom; it shows 500px of it.
    Object.defineProperty(app, 'scrollHeight', { configurable: true, get: () => 1000 * currentUserZoom() });
    Object.defineProperty(app, 'clientHeight', { configurable: true, get: () => 500 });
    app.scrollTop = 0; // the middle of the view is a quarter of the way down
    page.scrollTop = 0;
    expect(zoom('zoom_in')).toBe(true);
    // Same quarter-way middle at 1.2x: 0.25 * 1200 - 250 = 50.
    expect(app.scrollTop).toBeCloseTo(50, 5);
    expect(page.scrollTop).toBe(0);
  });

  it('starts a new diagram, and a change of display mode, fitted', async () => {
    await drawMermaid();
    zoom('zoom_in');
    applyHostContext({ displayMode: 'fullscreen' });
    expect(currentUserZoom()).toBe(1);
    zoom('zoom_in');
    await drawMermaid();
    expect(currentUserZoom()).toBe(1);
  });
});

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolveRead) => {
    const reader = new FileReader();
    reader.onload = () => resolveRead(String(reader.result));
    reader.readAsText(blob);
  });
}

describe('Copy and Download', () => {
  const beacon = vi.fn((_url: string, _body: string) => true);
  const actions = () => beacon.mock.calls.map(([, body]) => JSON.parse(body)).filter((b) => b.kind === 'action');
  const writeText = vi.fn(async (_text: string) => {});
  let saved: Array<{ name: string; blob: Blob }> = [];
  const blobs = new Map<string, Blob>();
  const button = (id: string) => document.getElementById(id) as HTMLButtonElement | null;
  // Every tooltip a button showed. A result flashes for 1.5 s and then reverts,
  // and a slow CI runner can read the title after that (#1306), so record them.
  let titles: Array<{ id: string; title: string }> = [];
  let titleWatch: MutationObserver | null = null;
  const titlesShown = (id: string) => titles.filter((t) => t.id === id).map((t) => t.title);

  beforeEach(() => {
    resetViewState();
    document.body.innerHTML = '<div id="app"></div>';
    titles = [];
    titleWatch = new MutationObserver((records) => {
      for (const r of records) {
        const el = r.target as HTMLElement;
        if (el.id) titles.push({ id: el.id, title: el.getAttribute('title') ?? '' });
      }
    });
    titleWatch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['title'] });
    beacon.mockClear();
    writeText.mockReset();
    writeText.mockResolvedValue(undefined);
    saved = [];
    blobs.clear();
    vi.stubGlobal('navigator', { ...navigator, sendBeacon: beacon, clipboard: { writeText } });
    let n = 0;
    vi.stubGlobal('URL', Object.assign(class extends URL {}, {
      createObjectURL: (blob: Blob) => { const url = `blob:test/${n++}`; blobs.set(url, blob); return url; },
      revokeObjectURL: () => {},
    }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ name: this.download, blob: blobs.get(this.href)! });
    });
  });

  afterEach(() => {
    titleWatch?.disconnect();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('puts Copy and Download first in the toolbar of a drawing', async () => {
    deliver({ diagramType: 'mermaid', dsl: 'graph TD;A-->B;' });
    await vi.waitFor(() => expect(button('zen-mcp-download')).not.toBeNull());
    const ids = [...document.querySelectorAll('#zen-mcp-toolbar button')].map((b) => b.id);
    expect(ids.slice(0, 5)).toEqual(['zen-mcp-copy', 'zen-mcp-download', 'zen-mcp-zoom-out', 'zen-mcp-zoom-fit', 'zen-mcp-zoom-in']);
    expect(button('zen-mcp-download')?.title).toBe('Download SVG');
  });

  it('copies the source and reports it, without the source', async () => {
    const dsl = 'graph TD;A-->B;';
    deliver({ diagramType: 'mermaid', dsl });
    await vi.waitFor(() => expect(button('zen-mcp-copy')).not.toBeNull());
    button('zen-mcp-copy')!.click();
    await vi.waitFor(() => expect(actions()).toHaveLength(1));
    expect(writeText).toHaveBeenCalledWith(dsl);
    expect(actions()[0]).toEqual({ kind: 'action', macro_type: 'mermaid', view_action: 'copy_source', action_outcome: 'done' });
    await vi.waitFor(() => expect(titlesShown('zen-mcp-copy')).toContain('Copied'));
  });

  it('reports a refused copy as failed when the copy command fails too', async () => {
    writeText.mockRejectedValue(new Error('not allowed'));
    document.execCommand = vi.fn(() => false);
    deliver({ diagramType: 'mermaid', dsl: 'graph TD;A-->B;' });
    await vi.waitFor(() => expect(button('zen-mcp-copy')).not.toBeNull());
    button('zen-mcp-copy')!.click();
    await vi.waitFor(() => expect(actions()).toHaveLength(1));
    expect(document.execCommand).toHaveBeenCalledWith('copy');
    expect(actions()[0].action_outcome).toBe('failed');
    await vi.waitFor(() => expect(titlesShown('zen-mcp-copy')).toContain('Copy source failed'));
  });

  it('downloads a Mermaid drawing as the SVG it drew, named after the title', async () => {
    deliver({ diagramType: 'mermaid', dsl: 'graph TD;A-->B;', title: 'Login flow' });
    await vi.waitFor(() => expect(button('zen-mcp-download')).not.toBeNull());
    button('zen-mcp-download')!.click();
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].name).toBe('Login-flow.svg');
    expect(saved[0].blob.type).toBe('image/svg+xml');
    expect(await readBlob(saved[0].blob)).toContain('data-test="mermaid-block"');
    await vi.waitFor(() => expect(actions()).toHaveLength(1));
    expect(actions()[0]).toEqual({ kind: 'action', macro_type: 'mermaid', view_action: 'download', download_format: 'svg', action_outcome: 'done' });
  });

  it('downloads a Mermaid drawing at its natural size, not mermaid\'s width="100%"', async () => {
    mermaidMock.render.mockResolvedValueOnce({
      svg: '<svg width="100%" style="max-width: 150px;" viewBox="0 0 150 400" data-test="sized"></svg>',
    });
    deliver({ diagramType: 'mermaid', dsl: 'graph TD;A-->B;' });
    await vi.waitFor(() => expect(button('zen-mcp-download')).not.toBeNull());
    button('zen-mcp-download')!.click();
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    const text = await readBlob(saved[0].blob);
    expect(text).toContain('width="150"');
    expect(text).toContain('height="400"');
    expect(text).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(text).not.toContain('100%');
    expect(text).not.toContain('max-width');
  });

  it('downloads a sequence diagram through core\'s getSvg', async () => {
    deliver({ diagramType: 'sequence', dsl: 'A.b()' });
    await vi.waitFor(() => expect(button('zen-mcp-download')).not.toBeNull());
    button('zen-mcp-download')!.click();
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    expect(sequence.getSvg).toHaveBeenCalled();
    expect(saved[0].name).toBe('sequence-diagram.svg');
    expect(await readBlob(saved[0].blob)).toBe('<svg data-test="seq"></svg>');
  });

  it('downloads an OpenAPI document as its source file', async () => {
    const spec = 'openapi: 3.0.0\ninfo:\n  title: Pets\n  version: "1"\npaths: {}\n';
    deliver({ diagramType: 'OpenAPI', source: spec });
    await vi.waitFor(() => expect(button('zen-mcp-download')).not.toBeNull());
    expect(button('zen-mcp-download')?.title).toBe('Download source');
    button('zen-mcp-download')!.click();
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].name).toBe('openapi-diagram.yaml');
    expect(await readBlob(saved[0].blob)).toBe(spec);
    await vi.waitFor(() => expect(actions()).toHaveLength(1));
    expect(actions()[0]).toMatchObject({ view_action: 'download', download_format: 'source', action_outcome: 'done' });
  });

  describe('where the host declares downloadFile', () => {
    let posted: Array<Record<string, unknown>>;

    beforeEach(() => {
      posted = [];
      vi.spyOn(window, 'postMessage').mockImplementation(((msg: unknown) => {
        posted.push(msg as Record<string, unknown>);
      }) as typeof window.postMessage);
      start();
      const id = posted.find((m) => m.method === 'ui/initialize')!.id;
      onHostMessage({ data: { jsonrpc: '2.0', id, result: { protocolVersion: UI_PROTOCOL_VERSION, hostCapabilities: { downloadFile: {} } } } } as MessageEvent);
    });

    const downloadRequest = () => posted.find((m) => m.method === 'ui/download-file');

    async function pressDownload(): Promise<Record<string, unknown>> {
      deliver({ diagramType: 'mermaid', dsl: 'graph TD;A-->B;', title: 'Login flow' });
      await vi.waitFor(() => expect(button('zen-mcp-download')).not.toBeNull());
      button('zen-mcp-download')!.click();
      await vi.waitFor(() => expect(downloadRequest()).toBeDefined());
      return downloadRequest()!;
    }

    it('asks the host to save the file instead of clicking a link', async () => {
      const request = await pressDownload();
      expect(request.params).toEqual({
        contents: [{ type: 'resource', resource: { uri: 'file:///Login-flow.svg', mimeType: 'image/svg+xml', text: expect.stringContaining('data-test="mermaid-block"') } }],
      });
      onHostMessage({ data: { jsonrpc: '2.0', id: request.id, result: { isError: false } } } as MessageEvent);
      await vi.waitFor(() => expect(actions()).toHaveLength(1));
      expect(saved).toHaveLength(0);
      expect(actions()[0]).toMatchObject({ view_action: 'download', download_format: 'svg', action_outcome: 'done' });
    });

    it('reports a download the host refused, or the user cancelled, as failed', async () => {
      const request = await pressDownload();
      onHostMessage({ data: { jsonrpc: '2.0', id: request.id, result: { isError: true } } } as MessageEvent);
      await vi.waitFor(() => expect(actions()).toHaveLength(1));
      expect(actions()[0].action_outcome).toBe('failed');
      await vi.waitFor(() => expect(titlesShown('zen-mcp-download')).toContain('Download SVG failed'));
    });
  });

  describe('Save to Confluence', () => {
    let posted: Array<Record<string, unknown>>;
    const render = { diagramType: 'mermaid', source: 'graph TD;A-->B;', title: 'Login flow', valid: true };

    function connect(hostCapabilities: Record<string, unknown>, hostContext: Record<string, unknown> = {}): void {
      posted = [];
      vi.spyOn(window, 'postMessage').mockImplementation(((msg: unknown) => {
        posted.push(msg as Record<string, unknown>);
      }) as typeof window.postMessage);
      start();
      const id = posted.find((m) => m.method === 'ui/initialize')!.id;
      onHostMessage({ data: { jsonrpc: '2.0', id, result: { protocolVersion: UI_PROTOCOL_VERSION, hostCapabilities, hostContext } } } as MessageEvent);
    }

    async function drawn(result: Record<string, unknown>): Promise<void> {
      deliver(result);
      await vi.waitFor(() => expect(button('zen-mcp-download')).not.toBeNull());
    }

    it('asks the agent, in the chat, to save a fresh render', async () => {
      connect({ message: { text: {} } });
      await drawn(render);
      const ids = [...document.querySelectorAll('#zen-mcp-toolbar button')].map((b) => b.id);
      expect(ids.slice(0, 3)).toEqual(['zen-mcp-copy', 'zen-mcp-download', 'zen-mcp-save']);
      button('zen-mcp-save')!.click();
      await vi.waitFor(() => expect(posted.find((m) => m.method === 'ui/message')).toBeDefined());
      const request = posted.find((m) => m.method === 'ui/message')!;
      expect(request.params).toEqual({
        role: 'user',
        content: [{ type: 'text', text: expect.stringContaining('for the mermaid diagram "Login flow"') }],
      });
      onHostMessage({ data: { jsonrpc: '2.0', id: request.id, result: { isError: false } } } as MessageEvent);
      await vi.waitFor(() => expect(actions()).toHaveLength(1));
      expect(actions()[0]).toEqual({ kind: 'action', macro_type: 'mermaid', view_action: 'save_confluence', action_outcome: 'done' });
      await vi.waitFor(() => expect(titlesShown('zen-mcp-save')).toContain('Sent to the chat'));
    });

    it('reports a message the host refused as failed', async () => {
      connect({ message: {} });
      await drawn(render);
      button('zen-mcp-save')!.click();
      await vi.waitFor(() => expect(posted.find((m) => m.method === 'ui/message')).toBeDefined());
      onHostMessage({ data: { jsonrpc: '2.0', id: posted.find((m) => m.method === 'ui/message')!.id, result: { isError: true } } } as MessageEvent);
      await vi.waitFor(() => expect(actions()).toHaveLength(1));
      expect(actions()[0].action_outcome).toBe('failed');
    });

    it.each([
      ['the host takes no messages', {}, {}, render],
      ['the host takes no text', { message: { image: {} } }, {}, render],
      ['the diagram is already in Confluence', { message: { text: {} } }, {}, { diagramType: 'mermaid', source: 'graph TD;A-->B;', contentId: '42' }],
      ['the source did not parse', { message: { text: {} } }, {}, { ...render, valid: false }],
      ['the host names another tool', { message: { text: {} } }, { toolInfo: { tool: { name: 'read_diagram' } } }, render],
    ])('offers no save when %s', async (_label, caps, context, result) => {
      connect(caps, context);
      await drawn(result);
      expect(button('zen-mcp-save')).toBeNull();
    });
  });

  describe('Open in Diagramly.ai', () => {
    let posted: Array<Record<string, unknown>>;

    function connect(hostCapabilities: Record<string, unknown>): void {
      posted = [];
      vi.spyOn(window, 'postMessage').mockImplementation(((msg: unknown) => {
        posted.push(msg as Record<string, unknown>);
      }) as typeof window.postMessage);
      start();
      const id = posted.find((m) => m.method === 'ui/initialize')!.id;
      onHostMessage({ data: { jsonrpc: '2.0', id, result: { protocolVersion: UI_PROTOCOL_VERSION, hostCapabilities } } } as MessageEvent);
    }

    async function drawn(result: Record<string, unknown>): Promise<void> {
      deliver(result);
      await vi.waitFor(() => expect(button('zen-mcp-download')).not.toBeNull());
    }

    it('opens the import link through the host', async () => {
      connect({ openLinks: {} });
      await drawn({ diagramType: 'mermaid', dsl: 'graph TD;A-->B;', title: 'Login flow' });
      button('zen-mcp-diagramly')!.click();
      await vi.waitFor(() => expect(posted.find((m) => m.method === 'ui/open-link')).toBeDefined());
      const request = posted.find((m) => m.method === 'ui/open-link')!;
      const url = (request.params as { url: string }).url;
      expect(url).toMatch(/^https:\/\/[a-z.]*diagramly\.ai\/import#v1\./);
      onHostMessage({ data: { jsonrpc: '2.0', id: request.id, result: { isError: false } } } as MessageEvent);
      await vi.waitFor(() => expect(actions()).toHaveLength(1));
      expect(actions()[0]).toEqual({ kind: 'action', macro_type: 'mermaid', view_action: 'open_diagramly', action_outcome: 'done' });
    });

    it('reports a cancelled or refused link as failed', async () => {
      connect({ openLinks: {} });
      await drawn({ diagramType: 'sequence', dsl: 'A.b()' });
      button('zen-mcp-diagramly')!.click();
      await vi.waitFor(() => expect(posted.find((m) => m.method === 'ui/open-link')).toBeDefined());
      onHostMessage({ data: { jsonrpc: '2.0', id: posted.find((m) => m.method === 'ui/open-link')!.id, error: { code: -32000, message: 'Link opening denied by user' } } } as MessageEvent);
      await vi.waitFor(() => expect(actions()).toHaveLength(1));
      expect(actions()[0].action_outcome).toBe('failed');
    });

    it.each([
      ['the host cannot open links', {}, { diagramType: 'mermaid', dsl: 'graph TD;A-->B;' }],
      ['Diagramly.ai has no engine for the type', { openLinks: {} }, { diagramType: 'OpenAPI', source: 'openapi: 3.0.0\ninfo: {title: x, version: "1"}\npaths: {}\n' }],
    ])('offers no button when %s', async (_label, caps, result) => {
      connect(caps);
      await drawn(result);
      expect(button('zen-mcp-diagramly')).toBeNull();
    });
  });

  it('takes the buttons away when the result has no diagram', async () => {
    deliver({ diagramType: 'mermaid', dsl: 'graph TD;A-->B;' });
    await vi.waitFor(() => expect(button('zen-mcp-copy')).not.toBeNull());
    onHostMessage({ data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { content: [] } } } as MessageEvent);
    expect(button('zen-mcp-copy')).toBeNull();
    expect(button('zen-mcp-download')).toBeNull();
  });
});

describe('downloadName', () => {
  it('keeps a title readable and safe as a file name', () => {
    expect(downloadName({ diagramType: 'Mermaid', dsl: '', title: ' a/b: c*d ' }, 'svg')).toBe('ab-cd.svg');
    expect(downloadName({ diagramType: 'Mermaid', dsl: '', title: '///' }, 'svg')).toBe('mermaid-diagram.svg');
  });
});

describe('isUnsavedRender', () => {
  beforeEach(() => resetViewState());

  it('knows a render result by its shape when the host names no tool', () => {
    expect(isUnsavedRender({ structuredContent: { diagramType: 'mermaid', source: 'x', valid: true } })).toBe(true);
    expect(isUnsavedRender({ structuredContent: { diagramType: 'mermaid', source: 'x' } })).toBe(false);
    expect(isUnsavedRender({ content: [] })).toBe(false);
  });

  it('trusts the tool name the host gives', () => {
    applyHostContext({ toolInfo: { tool: { name: 'render_diagram' } } });
    expect(isUnsavedRender({ structuredContent: { diagramType: 'mermaid', source: 'x' } })).toBe(true);
  });
});

describe('saveRequestText', () => {
  const url = 'https://conf-lite.zenuml.com/agent-link/mcp';

  it('reports what the user did, in the app\'s voice, without the source', () => {
    const text = saveRequestText({ diagramType: 'mermaid', dsl: 'graph TD;SECRET-->B;', title: 'Login flow' }, url);
    expect(text).toMatch(/^The user pressed "Save to Confluence"/);
    expect(text).toContain('mermaid diagram "Login flow"');
    expect(text).toContain('Ask the user which Confluence page');
    expect(text).toContain('create_diagram');
    expect(text).not.toContain('SECRET');
    // Not phrased as if the user typed it: claude.ai labels it as the app's.
    expect(text).not.toMatch(/\b(me|my|I)\b/);
  });

  it('gives the connector address for when it is not connected', () => {
    expect(saveRequestText({ diagramType: 'sequence', dsl: 'A.b()' }, url)).toContain(`custom connector with this URL: ${url}`);
  });
});

describe('confluenceConnectorUrl', () => {
  it('pairs a production view with the production connector and the rest with staging', () => {
    expect(confluenceConnectorUrl('https://zenuml.com/mcp-app/assets/view.js')).toBe('https://conf-lite.zenuml.com/agent-link/mcp');
    expect(confluenceConnectorUrl('https://conf-lite.zenuml.com/mcp-app/assets/view.js')).toBe('https://conf-lite.zenuml.com/agent-link/mcp');
    expect(confluenceConnectorUrl('https://conf-stg-lite.zenuml.com/mcp-app/assets/view.js')).toBe('https://conf-stg-lite.zenuml.com/agent-link/mcp');
  });
});

describe('diagramlyImportUrl', () => {
  function decode(url: string): Record<string, unknown> {
    const fragment = url.split('#')[1];
    expect(fragment.startsWith('v1.')).toBe(true);
    const b64 = fragment.slice(3).replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(inflateRaw(bytes)));
  }

  it('carries the source, type and title in the fragment, under Diagramly.ai names', async () => {
    const url = await diagramlyImportUrl({ diagramType: 'Sequence', dsl: 'A.b() // é ✓', title: ' Login ' }, 'https://diagramly.ai');
    expect(url!.startsWith('https://diagramly.ai/import#v1.')).toBe(true);
    expect(url).not.toContain('A.b()');
    expect(decode(url!)).toEqual({ v: 1, type: 'zenuml', source: 'A.b() // é ✓', title: 'Login', ref: 'render_mcp' });
  });

  it('maps Graph to drawio and unpacks legacy compressed XML', async () => {
    const xml = '<mxfile><diagram>x</diagram></mxfile>';
    const url = await diagramlyImportUrl({ diagramType: 'graph', dsl: compress(xml) }, 'https://diagramly.ai');
    expect(decode(url!)).toMatchObject({ type: 'drawio', source: xml });
  });

  it('gives no link for a document type, or one too large', async () => {
    expect(await diagramlyImportUrl({ diagramType: 'openapi', dsl: 'x' }, 'https://diagramly.ai')).toBeNull();
    // Pseudo-random text, which deflate cannot shrink much.
    let noisy = '';
    let seed = 1;
    for (let i = 0; i < 200_000; i++) {
      // xorshift32: stays in 32-bit integers, unlike an LCG product in a double.
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      noisy += String.fromCharCode(33 + ((seed >>> 0) % 90));
    }
    expect(await diagramlyImportUrl({ diagramType: 'mermaid', dsl: noisy }, 'https://diagramly.ai')).toBeNull();
  });
});

describe('diagramlyOrigin', () => {
  it('sends production views to diagramly.ai and the rest to staging', () => {
    expect(diagramlyOrigin('https://zenuml.com/mcp-app/assets/view.js')).toBe('https://diagramly.ai');
    expect(diagramlyOrigin('https://conf-lite.zenuml.com/mcp-app/assets/view.js')).toBe('https://diagramly.ai');
    expect(diagramlyOrigin('https://conf-stg-lite.zenuml.com/mcp-app/assets/view.js')).toBe('https://staging.diagramly.ai');
    expect(diagramlyOrigin('http://localhost:5173/x.js')).toBe('https://staging.diagramly.ai');
  });
});
