// The write half of the headless surface, where the interesting cases are all
// refusals: a truncating update, a page someone else just edited, a diagram
// already on the page, and a free space at its limit.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { extractDiagram } from '../../../src/mcp-app-view';
import {
  callHeadlessTool,
  canonicalDiagramType,
  HEADLESS_TOOLS,
  HeadlessToolError,
  sourceFieldFor,
  spaceKeyFromLinks,
  type HeadlessContext,
} from './headlessTools';
import { checkCreateAllowed, MACROS_LIMIT, type GateEnv } from './headlessGate';
import { buildMacroNode, countExtensions, referencesCustomContent } from '../macroNode';
import { saveGrant, type GrantStore } from './tokenStore';
import { handleHeadlessRpc } from './headlessMcp';
import { issueAccessToken } from './asStore';
import { resourceFor } from './asMetadata';
import type { FetchLike } from './atlassianClient';
import { sqliteD1 } from '../../../tests/unit/fixtures/sqliteD1';

const ACCOUNT = '712020:abc';
const ORIGIN = 'https://conf-stg-lite.zenuml.com';
// A real UUID: analytics only records a cloudId that looks like one.
const CLOUD = '11111111-2222-4333-8444-555555555555';
const LITE_APP_ID = '8ad26115-211f-4216-971b-0540f606303d';
const ENV_ID = '26ad8f7e-aa24-4afe-83a3-e8216f9e5220';
/**
 * The ZenUML parser's first call loads its grammar and can take several
 * seconds on a cold worker, which made the guard-touching tests flake against
 * vitest's 5s default (seen 2026-09-29, 1 in 3 runs).
 */
const GUARD_TIMEOUT_MS = 30_000;

/** Long enough that a truncation removes more than the guard's DATA_LOSS_MIN_REMOVED_NONWS floor. */
const CURRENT_DSL = Array.from({ length: 40 }, (_, i) => `A${i}.method${i}()`).join('\n');

function memoryStore(): { store: GrantStore; kv: Map<string, string> } {
  const kv = new Map<string, string>();
  return {
    kv,
    store: {
      get: async (k) => kv.get(k) ?? null,
      put: async (k, v) => { kv.set(k, v); },
      delete: async (k) => { kv.delete(k); },
    },
  };
}

interface FakeSite {
  /** ADF of the target page, as stored. */
  pageAdf: { content: unknown[] };
  pageVersion: number;
  /** contentId -> stored body JSON. */
  content: Map<string, Record<string, unknown>>;
  contentVersion: Map<string, number>;
  /** contentId -> custom-content type; defaults to ours. */
  contentTypes?: Map<string, string>;
  /** Statuses to force, by "METHOD path-fragment". */
  force?: Record<string, number>;
  /** What the caller may do on page-1 (GET /pages/page-1/operations); defaults to read + update. */
  pageOperations?: string[];
}

function fakeAtlassian(site: FakeSite) {
  const writes: Array<{ method: string; url: string; body: unknown }> = [];
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const fetchImpl: FetchLike = async (url, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    if (method !== 'GET') writes.push({ method, url, body });

    for (const [key, status] of Object.entries(site.force ?? {})) {
      const [m, fragment] = key.split(' ');
      if (m === method && url.includes(fragment)) {
        // A forced 409/400 stands in for Confluence's stale-version answer,
        // whose body names the version; a plain forced 400 does not.
        const body = status === 409 ? { message: 'Version must be incremented' } : { error: 'forced' };
        return json(status, body);
      }
    }

    if (url === 'https://api.atlassian.com/oauth/token/accessible-resources') {
      return json(200, [{ id: CLOUD, name: 'One', url: 'https://one.atlassian.net', scopes: [] }]);
    }
    // macroIdentity's probe: one Lite row carrying a real extensionKey.
    if (url.includes('/custom-content?type=')) {
      if (!url.includes('zenuml-content-sequence')) return json(404, {});
      return json(200, {
        results: [
          {
            id: 'probe-1',
            type: 'ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence',
            title: 'Probe',
            pageId: 'page-1',
          },
        ],
      });
    }
    if (url.includes('/pages/page-1/operations')) {
      return json(200, { operations: (site.pageOperations ?? ['read', 'update']).map((operation) => ({ operation, targetType: 'page' })) });
    }
    if (url.includes('/pages/page-1/custom-content')) {
      return json(200, { results: [] });
    }
    if (url.includes('/pages/page-1?body-format=atlas_doc_format')) {
      return json(200, {
        id: 'page-1',
        title: 'Design notes',
        spaceId: 'space-1',
        version: { number: site.pageVersion },
        body: { atlas_doc_format: { value: JSON.stringify(site.pageAdf) } },
        // Where the space key comes from now: /wiki/api/v2/spaces/{id} needs a
        // scope we do not request and answers 401.
        _links: { webui: '/spaces/DESIGN/pages/page-1/Design+notes' },
      });
    }
    if (method === 'PUT' && url.includes('/pages/page-1')) {
      site.pageVersion = body.version.number;
      site.pageAdf = JSON.parse(body.body.value);
      return json(200, { id: 'page-1', version: { number: site.pageVersion } });
    }
    if (url.includes('/spaces/space-1')) return json(200, { id: 'space-1', key: 'DESIGN' });
    if (method === 'POST' && url.endsWith('/custom-content')) {
      site.content.set('new-1', body);
      return json(200, { id: 'new-1', type: body.type, title: body.title, version: {number: 1} });
    }
    const contentMatch = /\/custom-content\/([^?]+)/.exec(url);
    if (contentMatch) {
      const id = contentMatch[1];
      const stored = site.content.get(id);
      if (!stored) return json(404, {});
      if (method === 'PUT') {
        site.content.set(id, body);
        site.contentVersion.set(id, body.version.number);
        return json(200, { id, version: { number: body.version.number } });
      }
      if (method === 'DELETE') {
        site.content.delete(id);
        return new Response(null, { status: 204 });
      }
      return json(200, {
        id,
        type: site.contentTypes?.get(id) ?? 'ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence',
        status: 'current',
        pageId: 'page-1',
        title: stored.title ?? 'Diagram',
        version: { number: site.contentVersion.get(id) ?? 1 },
        body: { raw: { value: JSON.stringify(stored) } },
      });
    }
    return new Response(`unexpected ${method} ${url}`, { status: 500 });
  };

  return { fetchImpl, writes };
}

async function contextFor(site: FakeSite, gateEnv: GateEnv = {}): Promise<{ ctx: HeadlessContext; writes: Array<{ method: string; url: string; body: unknown }> }> {
  const { store } = memoryStore();
  await saveGrant(store, 'grant-key', ACCOUNT, {
    accessToken: 'at-1',
    refreshToken: 'rt-1',
    accessTokenExpiresAtMs: Date.now() + 3_600_000,
    scope: 'write:page:confluence',
  });
  const { fetchImpl, writes } = fakeAtlassian(site);
  return {
    writes,
    ctx: {
      store,
      secret: 'grant-key',
      app: { clientId: 'c', clientSecret: 's', redirectUri: 'https://x/cb' },
      fetchImpl,
      userId: ACCOUNT,
      gateEnv,
    },
  };
}

/**
 * A page that already carries one ZenUML macro.
 *
 * Not decoration: `resolveMacroIdentity` learns the install's appId and
 * environmentId by reading an existing macro node off a page, so a site with
 * no macro at all has no identity to resolve — the same reason a brand-new
 * site cannot be written to headlessly until someone places one diagram.
 */
function emptyPage(): FakeSite {
  return {
    pageAdf: {
      content: [
        { type: 'paragraph', content: [] },
        buildMacroNode(`${LITE_APP_ID}/${ENV_ID}/static/zenuml-sequence-macro-lite`, 'probe-1'),
      ],
    },
    pageVersion: 4,
    content: new Map([['cc-1', { title: 'Checkout', code: CURRENT_DSL, diagramType: 'Sequence' }]]),
    contentVersion: new Map([['cc-1', 3]]),
  };
}

// Not a write, but list_diagrams leans on the same identity probe, and this
// harness is the one that models it.
describe('list_diagrams', () => {
  it('lists diagrams on a site whose pages carry only pre-Forge macro keys', async () => {
    // zenuml.atlassian.net, 2026-10-10: the probe found ZenUML content but no
    // Forge-shaped extensionKey, and listing refused outright. Listing needs
    // the variant, not the key.
    const site = emptyPage();
    site.pageAdf.content = [buildMacroNode('zenuml-sequence-macro-lite', 'probe-1')];
    const { ctx } = await contextFor(site);
    const out = (await callHeadlessTool('list_diagrams', { cloudId: CLOUD }, ctx)) as {
      variants: string[];
      diagrams: Array<{ contentId: string }>;
    };
    // The harness answers every variant's content type, so each variant lists
    // the same row; a real site's types hold distinct content.
    expect(out.variants).toContain('lite');
    expect(out.diagrams.map((d) => d.contentId)).toContain('probe-1');
  });

  it('asks Confluence for the newest diagrams, not the oldest', async () => {
    // Sorting client-side only orders whatever came back; with more diagrams
    // than `limit`, an unsorted request returns the oldest ones.
    const calls: string[] = [];
    const { ctx } = await contextFor(emptyPage());
    const inner = ctx.fetchImpl!;
    ctx.fetchImpl = async (url, init) => {
      calls.push(url);
      return inner(url, init);
    };
    await callHeadlessTool('list_diagrams', { cloudId: CLOUD, limit: 5 }, ctx);
    const listing = calls.filter((u) => u.includes('/custom-content?type=') && u.includes('limit=5'));
    expect(listing.length).toBeGreaterThan(0);
    for (const url of listing) expect(url).toContain('sort=-modified-date');
  });
});

describe('update_diagram', () => {
  it('writes a new version and preserves fields it did not set', async () => {
    const site = emptyPage();
    site.content.set('cc-1', { title: 'Checkout', code: CURRENT_DSL, diagramType: 'Sequence', theme: 'dark' });
    const { ctx, writes } = await contextFor(site);
    const out = (await callHeadlessTool(
      'update_diagram',
      { cloudId: CLOUD, contentId: 'cc-1', dsl: `${CURRENT_DSL}\nB.extra()`, summary: 'add a step' },
      ctx,
    )) as { result: string; version: number };

    expect(out.result).toBe('updated');
    expect(out.version).toBe(4);
    const stored = site.content.get('cc-1') as { body: { value: string }; version: { message: string } };
    const written = JSON.parse(stored.body.value) as Record<string, unknown>;
    expect(written.code).toContain('B.extra()');
    expect(written.theme).toBe('dark');
    // §9.3: page history has to show an agent made this edit
    expect(stored.version.message).toContain('Agent Link');
    expect(stored.version.message).toContain('add a step');
    expect(writes.filter((w) => w.method === 'PUT')).toHaveLength(1);
  }, GUARD_TIMEOUT_MS);

  it('returns the updated diagram in the shape the view draws', async () => {
    // The view under update_diagram showed "No diagram in this result." in
    // claude.ai (2026-10-24): the result carried no diagramType or source.
    const site = emptyPage();
    site.content.set('cc-1', { title: 'Checkout', code: CURRENT_DSL, diagramType: 'sequence' });
    const { ctx } = await contextFor(site);
    const dsl = `${CURRENT_DSL}\nB.extra()`;
    const out = await callHeadlessTool('update_diagram', { cloudId: CLOUD, contentId: 'cc-1', dsl }, ctx);
    expect(extractDiagram({ structuredContent: out })).toEqual({ diagramType: 'sequence', dsl, title: 'Checkout' });
  }, GUARD_TIMEOUT_MS);

  describe('title (#789)', () => {
    // Same shape the viewer rename leaves: the body JSON title AND the record
    // title move together (renameDiagramTitle -> updateCustomContentV2).
    const putBody = (writes: Array<{ method: string; body: unknown }>) =>
      writes.find((w) => w.method === 'PUT')!.body as { title: string; body: { value: string } };

    it('renames the record and the body JSON when title is given, keeping the sent dsl', async () => {
      const site = emptyPage();
      const { ctx, writes } = await contextFor(site);
      const out = (await callHeadlessTool(
        'update_diagram',
        { cloudId: CLOUD, contentId: 'cc-1', dsl: CURRENT_DSL, title: '  New name  ', summary: 'rename' },
        ctx,
      )) as { result: string; titleChanged?: boolean };

      const put = putBody(writes);
      expect(put.title).toBe('New name');
      const written = JSON.parse(put.body.value) as Record<string, unknown>;
      expect(written.title).toBe('New name');
      expect(written.code).toBe(CURRENT_DSL);
      expect(out.titleChanged).toBe(true);
      const message = (site.content.get('cc-1') as { version: { message: string } }).version.message;
      expect(message).toContain('Agent Link');
      expect(message).toContain('New name');
      expect(message).toContain('rename');
    }, GUARD_TIMEOUT_MS);

    it.each([undefined, '', '   ', 42])('leaves both titles untouched when title is %j', async (title) => {
      const site = emptyPage();
      const { ctx, writes } = await contextFor(site);
      const out = (await callHeadlessTool(
        'update_diagram',
        { cloudId: CLOUD, contentId: 'cc-1', dsl: `${CURRENT_DSL}\nB.extra()`, ...(title === undefined ? {} : { title }) },
        ctx,
      )) as { titleChanged?: boolean };

      const put = putBody(writes);
      expect(put.title).toBe('Checkout');
      expect((JSON.parse(put.body.value) as Record<string, unknown>).title).toBe('Checkout');
      expect(out.titleChanged).toBe(false);
      const message = (site.content.get('cc-1') as { version: { message: string } }).version.message;
      expect(message).toBe('Updated by ZenUML Agent Link');
    }, GUARD_TIMEOUT_MS);

    it('advertises an optional title and says it renames the diagram', () => {
      const tool = HEADLESS_TOOLS.find((t) => t.name === 'update_diagram')!;
      const schema = tool.inputSchema as { properties: Record<string, unknown>; required: string[] };
      expect(schema.properties.title).toBeDefined();
      expect(schema.required).not.toContain('title');
      expect(tool.description).toMatch(/rename/i);
    });
  });

  it('refuses a change that would truncate the diagram, writing nothing', async () => {
    const site = emptyPage();
    const { ctx, writes } = await contextFor(site);
    await expect(
      callHeadlessTool('update_diagram', { cloudId: CLOUD, contentId: 'cc-1', dsl: 'A.one()' }, ctx),
    ).rejects.toMatchObject({ code: 'guardrail_rejected' });
    expect(writes).toHaveLength(0);
  }, GUARD_TIMEOUT_MS);

  it('refuses a change that does not parse', async () => {
    const site = emptyPage();
    const { ctx, writes } = await contextFor(site);
    // An unclosed call, the same shape updateDiagramGuard.spec.ts uses.
    const broken = `${CURRENT_DSL}\nB.method(`;
    await expect(
      callHeadlessTool('update_diagram', { cloudId: CLOUD, contentId: 'cc-1', dsl: broken }, ctx),
    ).rejects.toBeInstanceOf(HeadlessToolError);
    expect(writes).toHaveLength(0);
  }, GUARD_TIMEOUT_MS);

  it('reports a concurrent edit as conflict rather than forcing', async () => {
    const site = emptyPage();
    site.force = { 'PUT /custom-content/cc-1': 409 };
    const { ctx } = await contextFor(site);
    await expect(
      callHeadlessTool('update_diagram', { cloudId: CLOUD, contentId: 'cc-1', dsl: `${CURRENT_DSL}\nB.x()` }, ctx),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('reports a read-only user as forbidden', async () => {
    const site = emptyPage();
    site.force = { 'PUT /custom-content/cc-1': 403 };
    const { ctx } = await contextFor(site);
    await expect(
      callHeadlessTool('update_diagram', { cloudId: CLOUD, contentId: 'cc-1', dsl: `${CURRENT_DSL}\nB.x()` }, ctx),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('the three blockers found in review', () => {
  it('stores a diagramType the viewer actually recognises', async () => {
    const site = emptyPage();
    const { ctx } = await contextFor(site);
    // The casing an agent naturally sends, and the casing this tool used to ask for.
    await callHeadlessTool('create_diagram', { cloudId: CLOUD, pageId: 'page-1', type: 'Mermaid', dsl: 'graph TD\n A-->B' }, ctx);
    const created = site.content.get('new-1') as { body: { value: string } };
    const body = JSON.parse(created.body.value) as { diagramType: string };
    // DiagramType.Mermaid is 'mermaid'; every consumer compares with ===
    expect(body.diagramType).toBe('mermaid');
  });

  it('normalises the mixed-case enum values too, and refuses anything else', async () => {
    expect(canonicalDiagramType('OPENAPI')).toBe('OpenAPI');
    expect(canonicalDiagramType(' sequence ')).toBe('sequence');
    expect(canonicalDiagramType('PlantUml')).toBe('plantuml');
    expect(canonicalDiagramType('drawio')).toBeNull();

    const site = emptyPage();
    const { ctx, writes } = await contextFor(site);
    await expect(
      callHeadlessTool('create_diagram', { cloudId: CLOUD, pageId: 'page-1', type: 'drawio', dsl: 'x' }, ctx),
    ).rejects.toMatchObject({ code: 'bad_params' });
    expect(writes).toHaveLength(0);
  });

  it('reads the space key off the page, not from an endpoint we lack the scope for', async () => {
    const site = emptyPage();
    const { ctx } = await contextFor(site, {
      // Keyed by the space the page's _links.webui names.
      confluence_plugin_features: { get: async () => ({ spaces: { DESIGN: { total: MACROS_LIMIT } } }) },
    });
    const out = (await callHeadlessTool(
      'create_diagram',
      { cloudId: CLOUD, pageId: 'page-1', type: 'sequence', dsl: 'A.b()' },
      ctx,
    )) as { gate: string };
    // 'over_limit' is only reachable if the count was read under DESIGN.
    expect(out.gate).toBe('over_limit');
    // and it never calls the endpoint that 401s on our scopes
    expect(spaceKeyFromLinks({ webui: '/spaces/DESIGN/pages/480411697/Test+page' })).toBe('DESIGN');
    expect(spaceKeyFromLinks(undefined)).toBe('');
  });

  it('reports a validation 400 as an error, not as a conflict to retry', async () => {
    const site = emptyPage();
    // A 400 that says nothing about versions — a bad field, not a stale write.
    site.force = { 'PUT /custom-content/cc-1': 400 };
    const { ctx } = await contextFor(site);
    await expect(
      callHeadlessTool('update_diagram', { cloudId: CLOUD, contentId: 'cc-1', dsl: `${CURRENT_DSL}\nB.x()` }, ctx),
    ).rejects.toMatchObject({ code: 'upstream' });
  });

  it('does not leave orphaned content when the page write is refused', async () => {
    const site = emptyPage();
    site.force = { 'PUT /pages/page-1': 403 };
    const { ctx, writes } = await contextFor(site);
    await expect(
      callHeadlessTool('create_diagram', { cloudId: CLOUD, pageId: 'page-1', type: 'sequence', dsl: 'A.b()' }, ctx),
    ).rejects.toMatchObject({ code: 'forbidden' });
    // it tried to take the content back rather than leaving it stranded
    expect(writes.some((w) => w.method === 'DELETE' && w.url.includes('/custom-content/new-1'))).toBe(true);
  });

  it('refuses to rewrite custom content that is not a ZenUML diagram', async () => {
    const site = emptyPage();
    // A draw.io drawing, which sits in the same custom-content store.
    site.content.set('cc-2', { xml: '<mxGraphModel>…</mxGraphModel>' });
    site.contentVersion.set('cc-2', 5);
    site.contentTypes = new Map([['cc-2', 'ac:com.mxgraph.confluence.plugins.diagramly:drawio-diagram']]);
    const { ctx, writes } = await contextFor(site);
    await expect(
      callHeadlessTool('update_diagram', { cloudId: CLOUD, contentId: 'cc-2', dsl: CURRENT_DSL }, ctx),
    ).rejects.toMatchObject({ code: 'bad_params' });
    expect(writes).toHaveLength(0);
    expect(site.content.get('cc-2')).toEqual({ xml: '<mxGraphModel>…</mxGraphModel>' });
  });
});

// The viewer renders each type from its own field (getDiagramData in
// src/model/Diagram/DiagramTypeConfig.ts). The first headless version used
// `code` for everything, so a mermaid diagram it created rendered as the empty
// "Start with Mermaid" state (zenuml.atlassian.net, 2026-10-10).
describe('source field per diagram type', () => {
  const MERMAID = Array.from({ length: 12 }, (_, i) => `  N${i} --> N${i + 1}`).join('\n');
  const storedBody = (site: FakeSite, id: string) =>
    JSON.parse((site.content.get(id) as { body: { value: string } }).body.value) as Record<string, unknown>;

  it.each([
    ['sequence', 'code'],
    ['openapi', 'code'],
    ['mermaid', 'mermaidCode'],
    ['plantuml', 'plantUmlCode'],
    ['markdown', 'markdownCode'],
    ['graph', 'graphXml'],
    ['asyncapi', 'code'],
  ])('create_diagram stores %s source under %s', async (type, field) => {
    const site = emptyPage();
    const { ctx } = await contextFor(site);
    await callHeadlessTool('create_diagram', { cloudId: CLOUD, pageId: 'page-1', type, dsl: 'SOURCE' }, ctx);
    const body = storedBody(site, 'new-1');
    expect(body[field]).toBe('SOURCE');
    if (field !== 'code') expect(body).not.toHaveProperty('code');
  });

  it('reads and updates an app-written mermaid diagram through mermaidCode, not its stale code', async () => {
    const site = emptyPage();
    // What the editor saves: the mermaid source, plus a sample left in `code`.
    site.content.set('md-1', { title: 'Flow', diagramType: 'mermaid', code: 'A.sample()', mermaidCode: `flowchart LR\n${MERMAID}` });
    const { ctx } = await contextFor(site);

    const read = (await callHeadlessTool('read_diagram', { cloudId: CLOUD, contentId: 'md-1' }, ctx)) as { source: string };
    expect(read.source).toBe(`flowchart LR\n${MERMAID}`);

    await callHeadlessTool(
      'update_diagram',
      { cloudId: CLOUD, contentId: 'md-1', dsl: `flowchart TD\n${MERMAID}` },
      ctx,
    );
    const written = storedBody(site, 'md-1');
    expect(written.mermaidCode).toBe(`flowchart TD\n${MERMAID}`);
    expect(written.code).toBe('A.sample()');
  });

  it('repairs a mermaid diagram the first headless version stored under code', async () => {
    const site = emptyPage();
    site.content.set('md-2', { title: 'Flow', diagramType: 'mermaid', code: `flowchart LR\n${MERMAID}` });
    const { ctx } = await contextFor(site);

    const read = (await callHeadlessTool('read_diagram', { cloudId: CLOUD, contentId: 'md-2' }, ctx)) as { source: string };
    expect(read.source).toBe(`flowchart LR\n${MERMAID}`);

    await callHeadlessTool('update_diagram', { cloudId: CLOUD, contentId: 'md-2', dsl: `flowchart TD\n${MERMAID}` }, ctx);
    expect(storedBody(site, 'md-2').mermaidCode).toBe(`flowchart TD\n${MERMAID}`);
  });

  it('follows a Board macro to boardGraphXml, and a legacy Board record to graphXml', () => {
    expect(sourceFieldFor('graph', { graphEditorMode: 'board', boardGraphXml: '' })).toBe('boardGraphXml');
    expect(sourceFieldFor('graph', { graphEditorMode: 'board' })).toBe('graphXml');
    expect(sourceFieldFor('graph', { graphEditorMode: 'diagram', boardGraphXml: '<x/>' })).toBe('graphXml');
    expect(sourceFieldFor('OpenAPI')).toBe('code');
    expect(sourceFieldFor(undefined)).toBe('code');
  });
});

describe('page edit permission (#1604)', () => {
  it('update_diagram refuses a user who cannot edit the page, writing nothing', async () => {
    const site = emptyPage();
    site.pageOperations = ['read'];
    const { ctx, writes } = await contextFor(site);
    await expect(
      callHeadlessTool('update_diagram', { cloudId: CLOUD, contentId: 'cc-1', dsl: `${CURRENT_DSL}\nB.x()` }, ctx),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(writes).toHaveLength(0);
    expect(site.contentVersion.get('cc-1')).toBe(3);
  }, GUARD_TIMEOUT_MS);

  it('create_diagram refuses a user who cannot edit the page, creating nothing', async () => {
    const site = emptyPage();
    site.pageOperations = ['read'];
    const { ctx, writes } = await contextFor(site);
    await expect(
      callHeadlessTool('create_diagram', { cloudId: CLOUD, pageId: 'page-1', type: 'Sequence', dsl: 'A.b()', title: 'Login' }, ctx),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(writes).toHaveLength(0);
    expect(site.content.has('new-1')).toBe(false);
  });

  it('writes as before when the permission read fails (unknown is not a refusal)', async () => {
    const site = emptyPage();
    site.force = { 'GET /pages/page-1/operations': 500 };
    const { ctx } = await contextFor(site);
    const out = (await callHeadlessTool(
      'update_diagram',
      { cloudId: CLOUD, contentId: 'cc-1', dsl: `${CURRENT_DSL}\nB.extra()` },
      ctx,
    )) as { result: string };
    expect(out.result).toBe('updated');
  }, GUARD_TIMEOUT_MS);
});

describe('create_diagram', () => {
  it('stores the diagram, appends one macro, and publishes one page version', async () => {
    const site = emptyPage();
    const { ctx } = await contextFor(site);
    const out = (await callHeadlessTool(
      'create_diagram',
      { cloudId: CLOUD, pageId: 'page-1', type: 'Sequence', dsl: 'A.b()', title: 'Login' },
      ctx,
    )) as { result: string; contentId: string; pageVersion: number };

    expect(out.result).toBe('added');
    expect(out.contentId).toBe('new-1');
    expect(out.pageVersion).toBe(5);
    expect(out).toMatchObject({version: 1});
    expect(countExtensions(site.pageAdf)).toBe(2); // the seeded one, plus ours
    // the node names the diagram, so the page renders it
    expect(referencesCustomContent(site.pageAdf, 'new-1', CLOUD)).toBe(true);
  });

  it('returns the new diagram in the shape the view draws', async () => {
    const site = emptyPage();
    const { ctx } = await contextFor(site);
    const out = await callHeadlessTool(
      'create_diagram',
      { cloudId: CLOUD, pageId: 'page-1', type: 'Mermaid', dsl: 'flowchart LR\n A --> B', title: 'Flow' },
      ctx,
    );
    expect(extractDiagram({ structuredContent: out })).toEqual({
      diagramType: 'mermaid',
      dsl: 'flowchart LR\n A --> B',
      title: 'Flow',
    });
  });

  it('builds the extensionKey from the resolved install, not a guess', async () => {
    const site = emptyPage();
    const { ctx } = await contextFor(site);
    await callHeadlessTool('create_diagram', { cloudId: CLOUD, pageId: 'page-1', type: 'Sequence', dsl: 'A.b()' }, ctx);
    const nodes = (site.pageAdf.content as Array<Record<string, any>>).filter((n) => n.type === 'extension');
    const node = nodes[nodes.length - 1];
    expect(node.attrs.extensionKey).toBe(`${LITE_APP_ID}/${ENV_ID}/static/zenuml-sequence-macro-lite`);
  });

  // Every type now has a macro on Lite; the per-variant refusals (no graph on
  // diagramly, no AsyncAPI on full, …) are covered in macroIdentity.spec.ts.
  it.each([
    ['AsyncApi', 'AsyncAPI', 'zenuml-asyncapi-macro-lite'],
    ['markdown', 'markdown', 'zenuml-sequence-macro-lite'],
  ])('creates a %s diagram on lite with its own macro', async (type, stored, macroKey) => {
    const site = emptyPage();
    const { ctx } = await contextFor(site);
    await callHeadlessTool('create_diagram', { cloudId: CLOUD, pageId: 'page-1', type, dsl: 'SOURCE' }, ctx);
    const body = JSON.parse((site.content.get('new-1') as { body: { value: string } }).body.value) as Record<string, unknown>;
    expect(body.diagramType).toBe(stored);
    const nodes = (site.pageAdf.content as Array<Record<string, any>>).filter((n) => n.type === 'extension');
    expect(nodes[nodes.length - 1].attrs.extensionKey).toBe(`${LITE_APP_ID}/${ENV_ID}/static/${macroKey}`);
  });

  it('refuses a type it does not know, naming every supported one', async () => {
    const site = emptyPage();
    const { ctx } = await contextFor(site);
    await expect(
      callHeadlessTool('create_diagram', { cloudId: CLOUD, pageId: 'page-1', type: 'visio', dsl: 'x' }, ctx),
    ).rejects.toMatchObject({ code: 'bad_params', message: expect.stringMatching(/markdown, graph, openapi, asyncapi/) });
  });

  it('loses to a human editor rather than overwriting the page', async () => {
    const site = emptyPage();
    site.force = { 'PUT /pages/page-1': 409 };
    const { ctx } = await contextFor(site);
    const out = (await callHeadlessTool(
      'create_diagram',
      { cloudId: CLOUD, pageId: 'page-1', type: 'Sequence', dsl: 'A.b()' },
      ctx,
    )) as { result: string };
    expect(out.result).toBe('conflict');
  });

  it('does not duplicate a diagram the page already carries', async () => {
    const site = emptyPage();
    // The page already places what the create will produce (a retry).
    site.pageAdf.content.push(buildMacroNode('app/env/static/zenuml-sequence-macro-lite', 'new-1'));
    const { ctx } = await contextFor(site);
    const out = (await callHeadlessTool(
      'create_diagram',
      { cloudId: CLOUD, pageId: 'page-1', type: 'Sequence', dsl: 'A.b()' },
      ctx,
    )) as { result: string };
    expect(out.result).toBe('already_present');
    expect(countExtensions(site.pageAdf)).toBe(2); // unchanged: the seeded macro and the retry's own
  });

  it('creates in an unpaid space at the limit, as the UI does', async () => {
    const site = emptyPage();
    const { ctx } = await contextFor(site, {
      confluence_plugin_features: {
        get: async () => ({ spaces: { DESIGN: { total: MACROS_LIMIT } } }),
      },
    });
    const out = (await callHeadlessTool(
      'create_diagram',
      { cloudId: CLOUD, pageId: 'page-1', type: 'Sequence', dsl: 'A.b()' },
      ctx,
    )) as { result: string; gate: string };
    expect(out.result).toBe('added');
    expect(out.gate).toBe('over_limit');
    expect(site.content.has('new-1')).toBe(true);
  });

  it('allows creation in a licensed space that is over the limit', async () => {
    const site = emptyPage();
    const { ctx } = await contextFor(site, {
      SPACE_LICENSE_KV: {
        get: async (key: string) =>
          key === `license:${CLOUD}:DESIGN`
            ? JSON.stringify({ status: 'active', expiresAt: '2099-01-01T00:00:00Z' })
            : null,
      },
      confluence_plugin_features: { get: async () => ({ spaces: { DESIGN: { total: 500 } } }) },
    });
    const out = (await callHeadlessTool(
      'create_diagram',
      { cloudId: CLOUD, pageId: 'page-1', type: 'Sequence', dsl: 'A.b()' },
      ctx,
    )) as { result: string; gate: string };
    expect(out.result).toBe('added');
    expect(out.gate).toBe('paid');
  });
});

describe('write analytics', () => {
  /**
   * The gate's decision has to reach Mixpanel or the fail-open question (§9.1)
   * stays unanswerable: the frontend's paywall_gate_evaluated never fires on
   * this path, so `paywall_gate` here is the only record of whether the Lite
   * limit was applied or skipped.
   */
  // mixpanelService posts with the GLOBAL fetch, not the injected one, so the
  // only place to observe an emit is there.
  function captureEvents() {
    const events: Array<Record<string, any>> = [];
    const original = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: any, init: any) => {
      const href = String(url);
      if (href.includes('mixpanel.com')) {
        try {
          const parsed = JSON.parse(String(init?.body ?? '[]'));
          for (const e of Array.isArray(parsed) ? parsed : [parsed]) events.push(e);
        } catch {
          // the identify call posts a different shape; not what we are counting
        }
        return new Response('1', { status: 200 });
      }
      return original(url, init);
    });
    return events;
  }

  afterEach(() => vi.unstubAllGlobals());

  async function rpcCreate(
    site: FakeSite,
    gateEnv: GateEnv,
    call: { name: string; arguments: Record<string, unknown> } = {
      name: 'create_diagram',
      arguments: { cloudId: CLOUD, pageId: 'page-1', type: 'Sequence', dsl: 'A.b()' },
    },
  ) {
    const { ctx } = await contextFor(site, gateEnv);
    const events = captureEvents();
    const fetchImpl = ctx.fetchImpl;
    const token = await issueAccessToken(
      ctx.store,
      {
        userId: ACCOUNT,
        clientId: 'client-A',
        scope: 'diagram.read diagram.write',
        resource: resourceFor(ORIGIN),
      },
      Date.now(),
    );
    const env = {
      ATLASSIAN_OAUTH_CLIENT_ID: 'c',
      ATLASSIAN_OAUTH_CLIENT_SECRET: 's',
      ATLASSIAN_OAUTH_REDIRECT_URI: 'https://conf-stg-lite.zenuml.com/agent-link/oauth/callback',
      OAUTH_GRANT_KV: ctx.store,
      OAUTH_GRANT_SECRET: 'grant-key',
      DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) } as never,
      MIXPANEL_TOKEN: 'mp-token',
      ...gateEnv,
    };
    const request = new Request(`${ORIGIN}/agent-link/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token.token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: call,
      }),
    });
    const res = await handleHeadlessRpc(request, env, await request.clone().json(), { fetchImpl });
    return {
      res,
      events: events.filter((e) => String(e.event).startsWith('agent_link_diagram_')),
      toolCalls: events.filter((e) => e.event === 'agent_link_mcp_tool_called'),
    };
  }

  it('records which gate branch allowed the create', async () => {
    const { res, events } = await rpcCreate(emptyPage(), {
      confluence_plugin_features: { get: async () => ({ spaces: { DESIGN: { total: 3 } } }) },
    });
    expect(res.status).toBe(200);
    expect(events).toHaveLength(1);
    expect(events[0].event).toBe('agent_link_diagram_created');
    expect(events[0].properties.result).toBe('added');
    expect(events[0].properties.paywall_gate).toBe('under_limit');
    expect(events[0].properties.cloud_id).toBe(CLOUD);
  });

  it('types and locates a create on both the write event and the tool call', async () => {
    const { events, toolCalls } = await rpcCreate(emptyPage(), {
      confluence_plugin_features: { get: async () => ({ spaces: { DESIGN: { total: 3 } } }) },
    });
    for (const e of [events[0], toolCalls[0]]) {
      expect(e.properties).toMatchObject({ macro_type: 'sequence', client_domain: 'one' });
    }
  });

  it('types an update, whose result is the only place the stored type appears', async () => {
    const { events, toolCalls } = await rpcCreate(emptyPage(), {}, {
      name: 'update_diagram',
      arguments: { cloudId: CLOUD, contentId: 'cc-1', dsl: CURRENT_DSL },
    });
    expect(events[0].properties.macro_type).toBe('sequence');
    expect(toolCalls[0].properties.macro_type).toBe('sequence');
  }, GUARD_TIMEOUT_MS);

  // The pairs editing:external-agent and create-diagram:external-agent,
  // through the MCP endpoint an agent calls (IMPACT-MAP F02).
  describe('page edit permission through the MCP endpoint (#1604)', () => {
    const update = { name: 'update_diagram', arguments: { cloudId: CLOUD, contentId: 'cc-1', dsl: `${CURRENT_DSL}\nB.x()` } };
    const create = { name: 'create_diagram', arguments: { cloudId: CLOUD, pageId: 'page-1', type: 'Sequence', dsl: 'A.b()' } };
    const under = { confluence_plugin_features: { get: async () => ({ spaces: { DESIGN: { total: 3 } } }) } };

    it.each([['update_diagram', update], ['create_diagram', create]] as const)(
      '%s answers a reader with an error and writes nothing',
      async (_name, call) => {
        const site = emptyPage();
        site.pageOperations = ['read'];
        const { res } = await rpcCreate(site, under, call);
        const body = await res.json() as any;
        expect(body.error).toMatchObject({ code: -32003, data: { code: 'forbidden' } });
        expect(body.error.message).toMatch(/permission to edit the page/);
        expect(site.contentVersion.get('cc-1')).toBe(3);
        expect(site.content.has('new-1')).toBe(false);
      },
      GUARD_TIMEOUT_MS,
    );

    it.each([['update_diagram', update, 'updated'], ['create_diagram', create, 'added']] as const)(
      '%s writes for an editor',
      async (_name, call, result) => {
        const site = emptyPage();
        const { res } = await rpcCreate(site, under, call);
        const body = await res.json() as any;
        expect(body.error).toBeUndefined();
        expect(JSON.parse(body.result.content[0].text).result).toBe(result);
      },
      GUARD_TIMEOUT_MS,
    );
  });

  it('says a refusal was suspected data loss, on both events', async () => {
    const { events, toolCalls } = await rpcCreate(emptyPage(), {}, {
      name: 'update_diagram',
      arguments: { cloudId: CLOUD, contentId: 'cc-1', dsl: 'A.one()' },
    });
    for (const e of [events[0], toolCalls[0]]) {
      expect(e.properties).toMatchObject({
        reason: 'guardrail_rejected',
        guardrail_reason: 'data_loss',
        macro_type: 'sequence',
        client_domain: 'one',
        input_source_length: CURRENT_DSL.length,
        output_source_length: 'A.one()'.length,
      });
      expect(e.properties.guardrail_kept_pct).toBeLessThan(80);
      expect(e.properties.guardrail_error_kind).toBeUndefined();
      expect(e.properties.guardrail_dsl_kind).toBeUndefined();
    }
    expect(toolCalls[0].properties.mcp_tool_outcome).toBe('tool_error');
  }, GUARD_TIMEOUT_MS);

  it('records how an accepted update compares, and which diagram, without the id', async () => {
    const dsl = `${CURRENT_DSL}\nB.x()`;
    // Every event carries a random `$insert_id` UUID, which can contain a
    // hex-looking id such as `cc-1`. No UUID contains these letters.
    const contentId = 'diagram-zz';
    const site = emptyPage();
    site.content.set(contentId, { ...site.content.get('cc-1') });
    site.contentVersion.set(contentId, 3);
    const { events, toolCalls } = await rpcCreate(site, {}, {
      name: 'update_diagram',
      arguments: { cloudId: CLOUD, contentId, dsl },
    });
    expect(toolCalls[0].properties.mcp_tool_outcome).toBe('success');
    for (const e of [events[0], toolCalls[0]]) {
      expect(e.properties).toMatchObject({
        input_source_length: CURRENT_DSL.length,
        output_source_length: dsl.length,
        guardrail_kept_pct: expect.any(Number),
        custom_content_id_hash: expect.stringMatching(/^[0-9a-f]{16}$/),
      });
      expect(e.properties.guardrail_kept_pct).toBeGreaterThanOrEqual(100);
      expect(e.properties.guardrail_overridden).toBeUndefined();
    }
    expect(JSON.stringify([events, toolCalls])).not.toContain(contentId);
  }, GUARD_TIMEOUT_MS);

  it('records a confirmed large removal as overridden, with the same diagram hash as its refusal', async () => {
    const refused = await rpcCreate(emptyPage(), {}, {
      name: 'update_diagram',
      arguments: { cloudId: CLOUD, contentId: 'cc-1', dsl: 'A.one()' },
    });
    vi.unstubAllGlobals();
    const confirmed = await rpcCreate(emptyPage(), {}, {
      name: 'update_diagram',
      arguments: { cloudId: CLOUD, contentId: 'cc-1', dsl: 'A.one()', confirmLargeRemoval: true },
    });
    expect(confirmed.toolCalls[0].properties.mcp_tool_outcome).toBe('success');
    for (const e of [confirmed.events[0], confirmed.toolCalls[0]]) {
      expect(e.properties).toMatchObject({
        guardrail_overridden: true,
        output_source_length: 'A.one()'.length,
        custom_content_id_hash: refused.toolCalls[0].properties.custom_content_id_hash,
      });
      expect(e.properties.guardrail_kept_pct).toBeLessThan(80);
    }
    expect(refused.events[0].properties.custom_content_id_hash).toMatch(/^[0-9a-f]{16}$/);
  }, GUARD_TIMEOUT_MS);

  it('records the known Mermaid mistake a parse refusal matched, and tells the agent the fix', async () => {
    const site = emptyPage();
    site.content.set('md-1', { title: 'Flow', diagramType: 'mermaid', mermaidCode: 'sequenceDiagram\n  A->>B: hi' });
    const dsl = 'sequenceDiagram\n  A->>B: secret-text; more';
    const { res, events, toolCalls } = await rpcCreate(site, {}, {
      name: 'update_diagram',
      arguments: { cloudId: CLOUD, contentId: 'md-1', dsl },
    });
    const body = (await res.json()) as { error: { message: string; data: { detail: { hint?: string } } } };
    expect(body.error.message).toContain('Fix: Mermaid sequence diagrams end a statement at `;`');
    expect(body.error.data.detail.hint).toBe('semicolon_in_text');
    for (const e of [events[0], toolCalls[0]]) {
      expect(e.properties).toMatchObject({
        guardrail_reason: 'parse_error',
        guardrail_error_hint: 'semicolon_in_text',
        guardrail_dsl_kind: 'sequenceDiagram',
      });
    }
    expect(JSON.stringify([events, toolCalls])).not.toContain('secret-text');
  }, GUARD_TIMEOUT_MS);

  it('says a refusal was a parse error, and never sends the source', async () => {
    const dsl = `${CURRENT_DSL}\nsecret-text {{{{`;
    const { events, toolCalls } = await rpcCreate(emptyPage(), {}, {
      name: 'update_diagram',
      arguments: { cloudId: CLOUD, contentId: 'cc-1', dsl },
    });
    expect(toolCalls[0].properties.guardrail_reason).toBe('parse_error');
    expect(events[0].properties.guardrail_reason).toBe('parse_error');
    for (const e of [events[0], toolCalls[0]]) {
      expect(e.properties).toMatchObject({ guardrail_error_kind: expect.any(String), output_source_length: dsl.length });
      expect(e.properties.guardrail_kept_pct).toBeUndefined();
    }
    expect(JSON.stringify([events, toolCalls])).not.toContain('secret-text');
  }, GUARD_TIMEOUT_MS);

  it('sends no guardrail_reason on a refusal the guard did not make', async () => {
    const { toolCalls } = await rpcCreate(emptyPage(), {}, {
      name: 'update_diagram',
      arguments: { cloudId: CLOUD, contentId: '', dsl: 'A.one()' },
    });
    expect(toolCalls[0].properties.reason).toBe('bad_params');
    expect(toolCalls[0].properties.guardrail_reason).toBeUndefined();
  });

  it('records on update_diagram whether the call renamed the diagram (#789)', async () => {
    const update = (title?: string) => ({
      name: 'update_diagram',
      arguments: { cloudId: CLOUD, contentId: 'cc-1', dsl: CURRENT_DSL, ...(title ? { title } : {}) },
    });
    const renamed = await rpcCreate(emptyPage(), {}, update('New name'));
    expect(renamed.events[0].event).toBe('agent_link_diagram_updated');
    expect(renamed.events[0].properties.title_changed).toBe(true);
    const plain = await rpcCreate(emptyPage(), {}, update());
    expect(plain.events[0].properties.title_changed).toBe(false);
  }, GUARD_TIMEOUT_MS);

  it('records the fail-open path distinctly, so its volume is measurable', async () => {
    const { events } = await rpcCreate(emptyPage(), {
      confluence_plugin_features: { get: async () => null },
    });
    expect(events[0].properties.paywall_gate).toBe('count_unknown');
  });

  it('records a create past the limit as over_limit, not a refusal', async () => {
    const { res, events } = await rpcCreate(emptyPage(), {
      confluence_plugin_features: { get: async () => ({ spaces: { DESIGN: { total: MACROS_LIMIT } } }) },
    });
    expect(res.status).toBe(200);
    expect(events[0].event).toBe('agent_link_diagram_created');
    expect(events[0].properties.result).toBe('added');
    expect(events[0].properties.paywall_gate).toBe('over_limit');
    expect(events[0].properties.cloud_id).toBe(CLOUD);
  });

  describe('shadow write quota', () => {
    /** A Lite-only site 90 days past its first write, with `count` writes already this month. */
    function quotaSite(count: number) {
      const d1 = sqliteD1(['0006_add_forge_installation.sql', '0007_drop_unique_constraints.sql', '0009_add_forge_cloudid.sql', '0041_mcp_write_usage.sql']);
      const now = Date.now();
      const old = new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString();
      d1.sqlite.prepare(`INSERT INTO McpWriteUsage VALUES (?, ?, 1, ?, ?)`).run(CLOUD, old.slice(0, 7), old, old);
      d1.sqlite.prepare(`INSERT INTO McpWriteUsage VALUES (?, ?, ?, ?, ?)`)
        .run(CLOUD, new Date(now).toISOString().slice(0, 7), count, new Date(now).toISOString(), new Date(now).toISOString());
      return d1;
    }

    it('lets a write the quota would block through, and answers the agent exactly as without it', async () => {
      const without = await rpcCreate(emptyPage(), {});
      vi.unstubAllGlobals();
      const { db } = quotaSite(100);
      const over = await rpcCreate(emptyPage(), { DB: db } as never);
      expect(over.res.status).toBe(200);
      expect(over.events[0].properties).toMatchObject({
        result: 'added',
        quota_month_write_count: 101,
        quota_in_trial: false,
        quota_full_status: 'not_installed',
        quota_would_block: true,
      });
      const overText = await over.res.text();
      expect(overText).toBe(await without.res.text());
      expect(overText).not.toMatch(/quota/i);
    });

    it('counts an accepted update the same way', async () => {
      const { db, sqlite } = quotaSite(5);
      const { events } = await rpcCreate(emptyPage(), { DB: db } as never, {
        name: 'update_diagram',
        arguments: { cloudId: CLOUD, contentId: 'cc-1', dsl: CURRENT_DSL },
      });
      expect(events[0].properties).toMatchObject({ quota_month_write_count: 6, quota_would_block: false });
      expect(sqlite.prepare('SELECT SUM(writeCount) AS n FROM McpWriteUsage').get()).toEqual({ n: 7 });
    }, GUARD_TIMEOUT_MS);

    it('does not count a refused write', async () => {
      const { db, sqlite } = quotaSite(5);
      await rpcCreate(emptyPage(), { DB: db } as never, {
        name: 'update_diagram',
        arguments: { cloudId: CLOUD, contentId: 'cc-1', dsl: 'A.one()' },
      });
      expect(sqlite.prepare('SELECT SUM(writeCount) AS n FROM McpWriteUsage').get()).toEqual({ n: 6 });
    }, GUARD_TIMEOUT_MS);

    it('still writes, without quota properties, when the count cannot be stored', async () => {
      const { res, events } = await rpcCreate(emptyPage(), {});
      expect(res.status).toBe(200);
      expect(events[0].properties.result).toBe('added');
      expect(Object.keys(events[0].properties).filter((k) => k.startsWith('quota_'))).toEqual([]);
    });
  });
});

describe('the paywall gate itself', () => {
  const base = { variant: 'lite', cloudId: CLOUD, clientDomain: 'one.atlassian.net', spaceKey: 'DESIGN' };

  it('allows when the count is unknown, rather than blocking on a KV miss', async () => {
    const decision = await checkCreateAllowed({ confluence_plugin_features: { get: async () => null } }, base);
    expect(decision).toEqual({ allowed: true, reason: 'count_unknown' });
  });

  it('allows a non-Lite variant without consulting anything', async () => {
    let touched = false;
    const decision = await checkCreateAllowed(
      { confluence_plugin_features: { get: async () => { touched = true; return null; } } },
      { ...base, variant: 'full' },
    );
    expect(decision.allowed).toBe(true);
    expect(touched).toBe(false);
  });

  it('never refuses, and classifies exactly at the limit as over_limit', async () => {
    const at = await checkCreateAllowed(
      { confluence_plugin_features: { get: async () => ({ spaces: { DESIGN: { total: MACROS_LIMIT } } }) } },
      base,
    );
    const under = await checkCreateAllowed(
      { confluence_plugin_features: { get: async () => ({ spaces: { DESIGN: { total: MACROS_LIMIT - 1 } } }) } },
      base,
    );
    expect(at).toEqual({ allowed: true, reason: 'over_limit', macroCount: MACROS_LIMIT });
    expect(under).toEqual({ allowed: true, reason: 'under_limit', macroCount: MACROS_LIMIT - 1 });
  });

  it('honours a user-scoped license as well as a space one', async () => {
    const decision = await checkCreateAllowed(
      {
        SPACE_LICENSE_KV: {
          get: async (key: string) =>
            key === `license:${CLOUD}:DESIGN:${ACCOUNT}`
              ? JSON.stringify({ status: 'active', expiresAt: '2099-01-01T00:00:00Z' })
              : null,
        },
        confluence_plugin_features: { get: async () => ({ spaces: { DESIGN: { total: 999 } } }) },
      },
      { ...base, accountId: ACCOUNT },
    );
    expect(decision).toEqual({ allowed: true, reason: 'paid' });
  });

  it('ignores an expired license', async () => {
    const decision = await checkCreateAllowed(
      {
        SPACE_LICENSE_KV: {
          get: async () => JSON.stringify({ status: 'active', expiresAt: '2020-01-01T00:00:00Z' }),
        },
        confluence_plugin_features: { get: async () => ({ spaces: { DESIGN: { total: 999 } } }) },
      },
      base,
    );
    expect(decision).toEqual({ allowed: true, reason: 'over_limit', macroCount: 999 });
  });
});
