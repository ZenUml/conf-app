import { flushPromises, mount } from '@vue/test-utils';
// @ts-ignore tiny-emitter/instance has no type declarations
import emitter from 'tiny-emitter/instance';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeConfluence, type Content } from '../tests/fakeConfluence';

/**
 * A Lite diagram through the real conversion, the real Full editor and save, and
 * the real viewers, against one in-memory Confluence. The conversion writes as
 * the app; the editor and the viewers read and write as a person.
 * All ids, names and diagrams are synthetic.
 */
const h = vi.hoisted(() => ({
  asApp: vi.fn(),
  asUser: vi.fn(),
  invokeRemote: vi.fn(),
  mountRoot: vi.fn(),
  view: { submit: vi.fn(async () => undefined), close: vi.fn(async () => undefined) },
}));
vi.mock('@forge/api', () => ({
  default: { asApp: () => ({ requestConfluence: h.asApp }) },
  invokeRemote: h.invokeRemote,
  route: (parts: TemplateStringsArray, ...values: string[]) =>
    parts.reduce((out, part, i) => out + part + (i < values.length ? encodeURIComponent(values[i]) : ''), ''),
}));
vi.mock('@forge/bridge', () => ({
  view: h.view, Modal: vi.fn(), router: {}, invoke: vi.fn(), invokeRemote: vi.fn(async () => ({ status: 404 })), requestConfluence: h.asUser,
}));
// forgeRequest talks to a mock host when the page is not in an iframe, as here.
vi.mock('@/utils/requestUtil', async (original) => ({
  ...(await original<typeof import('@/utils/requestUtil')>()),
  forgeRequest: async (url: string, method = 'GET', data?: unknown) =>
    (await h.asUser(url, { method, body: data && JSON.stringify(data) })).json(),
}));
vi.mock('@/components/Workspace.vue', () => ({ default: {} }));
vi.mock('@/components/DiagramPortal.vue', () => ({ default: {} }));
vi.mock('@/components/DrawIoExtension/ForgeGraphEditor.vue', () => ({ default: {} }));
vi.mock('@/components/OpenApi/SwaggerForgeEditorShell.vue', () => ({ default: {} }));
vi.mock('@/components/Viewer/ForgeGraphViewer.vue', () => ({ default: {} }));
vi.mock('@/components/Viewer/OpenApiViewer.vue', () => ({ default: {} }));
vi.mock('@/components/Viewer/ForgeEmbedViewer.vue', () => ({ default: {} }));
vi.mock('@/utils/drawio/loadDrawioViewer', () => ({ ensureDrawioViewerLoaded: vi.fn(async () => undefined), whenDrawioMathSettled: vi.fn(async () => true) }));
vi.mock('@/model/Attachment', () => ({ default: vi.fn(async () => undefined), writeAttachment: vi.fn() }));
vi.mock('@/model/SnapshotAttachment', async (original) => ({
  ...(await original<typeof import('@/model/SnapshotAttachment')>()), maybeBackfillSnapshot: vi.fn(async () => undefined), uploadSnapshot: vi.fn(async () => undefined),
}));
vi.mock('@/services/CustomContent', () => ({ syncCustomContent: vi.fn(async () => undefined) }));
vi.mock('@/services/MacroMetrics', () => ({ default: { getMacroMetrics: vi.fn(async () => ({})), reportMacroMetrics: vi.fn(async () => ({})) } }));
vi.mock('@/services/DiagramImpact', () => ({ getDiagramImpact: vi.fn(async () => undefined), registerDiagramImpactView: vi.fn(async () => undefined) }));
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(), trackBeforeCommit: vi.fn(async () => undefined), trackAnalyticsEventBeforeUnload: vi.fn(async () => undefined),
}));
vi.mock('@/utils/window', async (original) => ({ ...(await original<typeof import('@/utils/window')>()), trackEvent: vi.fn() }));
vi.mock('@/utils/cohorts/userCohorts', () => ({ refreshUserCohortsIfStale: vi.fn() }));
vi.mock('@/utils/renderGate/maybeGateViewerRender', () => ({
  maybeGateViewerRender: vi.fn(async () => undefined), awaitGateBlocking: vi.fn(async () => undefined),
  getGateMode: vi.fn(() => 'load'), getGateTelemetry: vi.fn(() => ({})),
}));
vi.mock('@/utils/paywall/mountPaywallGate', () => ({ tryFullscreenViewerPaywall: vi.fn(async () => false), tryPageEditorPaywall: vi.fn(async () => false) }));
vi.mock('@/utils/paywall/editRecoveryActivation', () => ({ activateEditRecoveryAfterSave: vi.fn(async () => undefined) }));
vi.mock('@/utils/teamShare', () => ({ armTeamShareIfEligible: vi.fn(async () => false) }));
vi.mock('@/utils/stalenessHint/maybeShowStalenessHint', () => ({ maybeShowStalenessHint: vi.fn(async () => undefined) }));
vi.mock('@/features/feedback/mountFeedback', () => ({ installFeedbackHost: vi.fn() }));
vi.mock('@/utils/byline/revealDiagram', () => ({ claimReveal: vi.fn(() => null), revealThisMacro: vi.fn(), followThisMacro: vi.fn() }));
vi.mock('@/apis/aiTitleFeatureFlag', async (original) => ({
  ...(await original<typeof import('@/apis/aiTitleFeatureFlag')>()), isLocalFirstSyncEnabled: vi.fn(async () => false),
}));

import { LITE_APP_ID, runConversionTick } from './lite-full-conversion';

const ENV_ID = '11111111-2222-3333-4444-555555555555';
const FULL_APP_ID = 'd9e4002b-120b-426b-834b-402a4a5adce7';
const PAGE = '1';
const NAMES: Record<string, string> = { maker: 'Original Maker', editor: 'Lite Editor', 'full-editor': 'Full Editor', app: 'ZenUML app' };

const kinds = {
  sequence: { key: 'zenuml-sequence-macro', body: { diagramType: 'sequence', code: 'A.old' }, field: 'code', edited: 'A.new' },
  mermaid: { key: 'zenuml-sequence-macro', body: { diagramType: 'mermaid', mermaidCode: 'graph TD; A-->B' }, field: 'mermaidCode', edited: 'graph TD; A-->C' },
  graph: { key: 'zenuml-graph-macro', body: { diagramType: 'graph', graphXml: '<mxGraphModel/>' }, field: 'graphXml', edited: '<mxGraphModel><root/></mxGraphModel>' },
  openapi: { key: 'zenuml-openapi-macro', body: { diagramType: 'OpenAPI', code: 'openapi: 3.0.0' }, field: 'code', edited: 'openapi: 3.0.1' },
} as const;
type Kind = keyof typeof kinds;
const allKinds = Object.keys(kinds) as Kind[];

let site: FakeConfluence;

const liteMacro = (id: string, key: string) => ({
  type: 'extension',
  attrs: {
    extensionType: 'com.atlassian.ecosystem', extensionKey: `${LITE_APP_ID}/${ENV_ID}/static/${key}-lite`,
    parameters: { guestParams: { customContentId: id } }, localId: `local-${id}`,
  },
});
const adfOf = (...content: unknown[]) => ({ type: 'doc', version: 1, content });

function addLitePage(pageId: string, kind: Kind, draftOnly: unknown[] = []) {
  const id = `${pageId}01`;
  const published = adfOf(liteMacro(id, kinds[kind].key));
  site.contents[id] = {
    id, type: 'ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence', status: 'current', title: 'Login flow', pageId, version: 3,
    body: JSON.stringify({ title: 'Login flow', ...kinds[kind].body }),
    authorId: 'maker', createdAt: '2026-01-02T12:00:00.000Z', versionAuthorId: 'editor', versionCreatedAt: '2026-03-04T12:00:00.000Z',
  };
  site.pages[pageId] = {
    status: 'current', spaceId: '9', title: `Page ${pageId}`, version: 1, adf: JSON.stringify(published),
    draft: { title: `Page ${pageId}`, adf: JSON.stringify({ ...published, content: [...published.content, ...draftOnly] }) },
  };
}

/** The Full diagram that the page shows now. */
function shown(pageId = PAGE): Content {
  const node = JSON.parse(site.pages[pageId].adf).content[0];
  expect(node.attrs.extensionKey).toContain(FULL_APP_ID);
  return site.contents[node.attrs.parameters.guestParams.customContentId];
}

async function convert(...pageIds: string[]) {
  h.invokeRemote.mockImplementation(async (_remote: string, { path }: { path: string }) => ({
    ok: true, status: 200,
    json: async () => path === '/conversion/claim'
      ? { job: { id: 'job', spaceKey: null, pageIds, dryRun: false, requestSource: 'test' }, app: { appId: FULL_APP_ID, environmentId: ENV_ID, environmentType: 'STAGING' } }
      : {},
  }));
  await runConversionTick();
}

/** A macro iframe: every one starts with fresh modules and no event listeners. */
async function open(moduleKey: string, contentId: string, extension: Record<string, unknown> = {}) {
  vi.resetModules();
  emitter.e = {};
  h.mountRoot.mockClear();
  // Registered per iframe, so that it writes to this iframe's store.
  vi.doMock('@/mount-root', async (original) => ({
    mountRoot: h.mountRoot.mockImplementation((await original<typeof import('@/mount-root')>()).mountRoot),
  }));
  (window as any).diagram = undefined;
  const { default: forgeGlobal } = await import('@/model/globals/forgeGlobal');
  Object.assign(forgeGlobal, {
    isForge: true, isLite: false, view: h.view,
    forgeContext: {
      moduleKey, cloudId: 'cloud', accountId: 'full-editor', localId: 'local', environmentType: 'STAGING',
      extension: {
        type: 'macro', location: 'https://example.atlassian.net/wiki/spaces/DEMO/pages/1',
        content: { id: PAGE, type: 'page' }, space: { id: '9', key: 'DEMO' }, config: { customContentId: contentId }, ...extension,
      },
    },
  });
  await (await import('@/forgeIndex')).default;
}

const fromViewer = { modal: { macroMode: 'editor' } };
const fromPageEditor = { macro: { isConfiguring: true } };

async function editAndPublish(kind: Kind, contentId: string, extension: Record<string, unknown> = fromViewer) {
  const { key, field, edited } = kinds[kind];
  await open(key, contentId, extension);
  await vi.waitFor(() => expect(h.mountRoot).toHaveBeenCalled());
  const props = h.mountRoot.mock.calls[0][2];
  h.view.close.mockClear();
  h.view.submit.mockClear();
  if (kind === 'graph') {
    await props.saveGraphAndExit({ graphXml: edited });
  } else if (kind === 'openapi') {
    const { saveAndExit } = await props.loadDocument();
    (window as any).specContent = edited;
    await saveAndExit();
  } else {
    const { default: store } = await import('@/model/store2');
    store.commit(field === 'code' ? 'updateCode2' : 'updateMermaidCode', edited);
    const { default: EventBus } = await import('@/EventBus');
    EventBus.$emit('save');
  }
  await vi.waitFor(() => expect(h.view.close.mock.calls.length + h.view.submit.mock.calls.length).toBe(1), { timeout: 5000 });
}

/** The author line under the diagram, as a reader sees it. */
async function authorLine() {
  const { default: store } = await import('@/model/store2');
  await vi.waitFor(() => expect(store.state.diagramAttribution).toBeTruthy());
  sessionStorage.clear();
  const { default: Footer } = await import('@/components/Viewer/DiagramAttributionFooter.vue');
  const footer = mount(Footer, { props: { attribution: store.state.diagramAttribution, macroType: 'sequence', ready: false, drawn: true } });
  await flushPromises();
  await vi.waitFor(() => expect(footer.find('[data-testid=attribution-full]').exists()).toBe(true));
  const text = footer.get('[data-testid=attribution-full]').text();
  footer.unmount();
  return text;
}

/** The rows of the version history, newest first, as a reader sees them. */
async function historyRows(id: string) {
  const { versionHistory } = await import('@/utils/versionHistory');
  const { default: VersionHistory } = await import('@/components/Viewer/VersionHistory.vue');
  const panel = mount(VersionHistory, { props: { client: versionHistory(id), surface: 'viewer' }, global: { stubs: { VersionDiagram: true } } });
  await vi.waitFor(() => expect(panel.find('.name').exists() && !panel.text().includes('Unknown author')).toBe(true));
  const rows = panel.findAll('.item').map((row) => [row.get('.tag').text(), row.get('.name').text(), ...row.findAll('.comment').map((c) => c.text())]);
  panel.unmount();
  return rows;
}
const converted = 'Converted from ZenUML Lite. Created by Original Maker.';

const surfaces: [string, (kind: Kind) => string, Record<string, unknown>][] = [
  ['on the page', (kind) => kinds[kind].key, {}],
  ['in fullscreen', (kind) => kinds[kind].key, { modal: { macroMode: 'fullscreen' } }],
  ['in an Embed macro on another page', () => 'zenuml-embed-macro', { content: { id: '2', type: 'page' } }],
];

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  localStorage.clear();
  sessionStorage.clear();
  site = new FakeConfluence();
  h.asApp.mockImplementation(async (path: string, init?: { method?: string; body?: string }) =>
    site.answer(init?.method ?? 'GET', path, init?.body && JSON.parse(init.body)));
  h.asUser.mockImplementation(async (path: string, init: { method: string; body?: string }) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    const json = (value: unknown) => ({ ok: true, status: 200, json: async () => value });
    if (path.endsWith('/permission/check')) return json({ hasPermission: true });
    if (path.includes('/users-bulk')) return json({ results: body.accountIds.map((accountId: string) => ({ accountId, displayName: NAMES[accountId], accountType: accountId === 'app' ? 'app' : 'atlassian' })) });
    return site.answer(init.method, path, body, 'full-editor', '2026-07-08T12:00:00.000Z');
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});

// The first fresh import of the app is slow on a cold cache.
describe.each(allKinds)('a converted %s diagram', { timeout: 60_000 }, (kind) => {
  beforeEach(async () => {
    addLitePage(PAGE, kind);
    await convert(PAGE);
  });

  it.each(surfaces)('names the people of the Lite original %s', async (_where, key, extension) => {
    expect(shown().authorId).toBe('app');
    await open(key(kind), shown().id, extension);
    expect(await authorLine()).toBe('Created by Original Maker · Last updated by Lite Editor, Mar 4, 2026');
  });

  it('says in the version history why the app wrote version 1', async () => {
    await open(kinds[kind].key, shown().id);
    expect(await historyRows(shown().id)).toEqual([['V1', 'ZenUML app', converted]]);
  });

  it('keeps the original maker after an edit and publish on Full', async () => {
    const { id } = shown();
    await editAndPublish(kind, id);
    expect(shown()).toMatchObject({ id, version: 2, versionAuthorId: 'full-editor' });
    expect(JSON.parse(shown().body)[kinds[kind].field]).toBe(kinds[kind].edited);
    for (const [, key, extension] of surfaces) {
      localStorage.clear();
      await open(key(kind), id, extension);
      expect(await authorLine()).toBe('Created by Original Maker · Last updated by Full Editor, Jul 8, 2026');
    }
  });
});

describe('a converted diagram', { timeout: 60_000 }, () => {
  const kind = 'mermaid';
  beforeEach(async () => {
    addLitePage(PAGE, kind);
    await convert(PAGE);
  });

  it('keeps the original maker after an earlier version is restored', async () => {
    const { id } = shown();
    await editAndPublish(kind, id);
    await open(kinds[kind].key, id);
    await authorLine();
    const { versionHistory } = await import('@/utils/versionHistory');
    const { default: VersionActions } = await import('@/components/Viewer/VersionActions.vue');
    const { default: store } = await import('@/model/store2');
    const actions = mount(VersionActions, {
      props: { contentId: id, inPlace: true, readOnly: false, client: versionHistory(id) },
      global: { stubs: { VersionHistory: true, teleport: true } },
    });
    const receipt = await versionHistory(id).restore(1, 2);
    store.state.diagramAttribution = null;
    actions.getComponent({ name: 'VersionHistory' }).vm.$emit('close', receipt);
    expect(await authorLine()).toBe('Created by Original Maker · Last updated by Full Editor, Jul 8, 2026');
    actions.unmount();
    expect(await historyRows(id)).toEqual([['V3', 'Full Editor'], ['V2', 'Full Editor'], ['V1', 'ZenUML app', converted]]);
    // The next visit starts from the entry the restore left in the cache.
    const { getCachedContent } = await import('@/utils/renderCache/contentCacheStore');
    expect(getCachedContent(id)?.attribution).toMatchObject({ version: 3, createdByAccountId: 'maker' });
  });

  it('on a copy of the page: names the maker until an edit there makes a new diagram', async () => {
    const { id } = shown();
    site.pages['2'] = { ...site.pages[PAGE] };
    const onCopy = { content: { id: '2', type: 'page' } };
    await open(kinds[kind].key, id, onCopy);
    expect(await authorLine()).toBe('Created by Original Maker · Last updated by Lite Editor, Mar 4, 2026');
    await editAndPublish(kind, id, { ...onCopy, ...fromPageEditor });
    const { customContentId } = (h.view.submit.mock.calls as any)[0][0].config;
    expect(customContentId).not.toBe(id);
    expect(shown()).toMatchObject({ id, version: 1 });
    await open(kinds[kind].key, customContentId, onCopy);
    expect(await authorLine()).toBe('Created by Full Editor, Jul 8, 2026');
    expect(await historyRows(customContentId)).toEqual([['V1', 'Full Editor']]);
  });
});

describe('unpublished drafts', { timeout: 60_000 }, () => {
  it('converts a page with only an empty last line and leaves one with real edits alone', async () => {
    addLitePage('1', 'mermaid', [{ type: 'paragraph', attrs: { localId: 'x' } }]);
    addLitePage('2', 'mermaid', [{ type: 'paragraph', content: [{ type: 'text', text: 'not published yet' }] }]);
    const untouched = structuredClone(site.pages['2']);
    await convert('1', '2');
    await open(kinds.mermaid.key, shown('1').id);
    expect(await authorLine()).toContain('Created by Original Maker');
    expect(site.pages['2']).toEqual(untouched);
    expect(Object.values(site.contents).filter((c) => c.pageId === '2').map((c) => c.id)).toEqual(['201']);
  });
});
