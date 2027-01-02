import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { handleHeadlessRpc, looksLikeRelayToken, clientDeclaresUi, macroTypeOf, clientDomainOf, embeddedDiagramCountOf, outcomeOfToolError } from './headlessMcp';
import { HeadlessToolError } from './headlessTools';
import { clearSiteFactsCache } from './siteFacts';
import { MCP_TOOL_OUTCOMES, hashSessionId, mintSessionId } from '../mcpAnalytics';
import { authenticateHeadless, challengeFor } from './headlessAuth';
import { issueAccessToken, saveClient, type GrantStoreLike } from './asStore';
import { loadGrant, saveGrant } from './tokenStore';
import { resourceFor } from './asMetadata';
import type { FetchLike } from './atlassianClient';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

/**
 * D1 for the headless MCP: McpHeadlessSession and DiagramAudience are real
 * SQLite (migrations 0042, 0043), so the session UPSERT and the viewer lookup
 * run as they do in production; siteFacts.ts's lookup answers with the given
 * row. `sqlite` seeds and inspects the real tables.
 */
function sessionDb(site: { clientDomain?: string | null; appIds?: string | null } | null = null) {
  const db = new DatabaseSync(':memory:');
  const migration = (name: string) => readFileSync(resolve(process.cwd(), 'functions/migrations', name), 'utf8');
  db.exec(migration('0042_mcp_headless_session.sql'));
  db.exec(`CREATE TABLE DiagramAudience (cloudId TEXT NOT NULL, forgeAppId TEXT NOT NULL, customContentId TEXT NOT NULL,
    accountId TEXT NOT NULL, firstViewedAt TEXT NOT NULL, lastViewedAt TEXT NOT NULL, viewDays INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (cloudId, forgeAppId, customContentId, accountId)) WITHOUT ROWID`);
  db.exec(migration('0043_mcp_session_site.sql'));
  return {
    sqlite: db,
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          const real = sql.includes('McpHeadlessSession') || sql.includes('DiagramAudience');
          const stmt = {
            bind: () => stmt,
            first: async () => (real ? ((db.prepare(sql).get(...(values as never[])) as unknown) ?? null) : site),
            run: async () => (real ? db.prepare(sql).run(...(values as never[])) : undefined),
          };
          return stmt;
        },
      };
    },
  };
}

const ORIGIN = 'https://conf-stg-lite.zenuml.com';
const MCP = `${ORIGIN}/agent-link/mcp`;
const ACCOUNT = '712020:abc';

function makeEnv() {
  const kv = new Map<string, string>();
  const store: GrantStoreLike = {
    get: async (k) => kv.get(k) ?? null,
    put: async (k, v) => { kv.set(k, v); },
    delete: async (k) => { kv.delete(k); },
  };
  return {
    kv,
    store,
    env: {
      ATLASSIAN_OAUTH_CLIENT_ID: 'client-id',
      ATLASSIAN_OAUTH_CLIENT_SECRET: 'client-secret',
      ATLASSIAN_OAUTH_REDIRECT_URI: 'https://conf-stg-lite.zenuml.com/agent-link/oauth/callback',
      OAUTH_GRANT_KV: store,
      OAUTH_GRANT_SECRET: 'grant-key',
      DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) } as never,
    },
  };
}

/** Atlassian as the headless tools see it: a live grant, one site, one diagram. */
function atlassianFetch(overrides: Partial<Record<'sites' | 'customContent' | 'content', () => Response>> = {}) {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    if (url === 'https://api.atlassian.com/oauth/token/accessible-resources') {
      return (overrides.sites ??
        (() => json(200, [{ id: 'cloud-1', name: 'One', url: 'https://one.atlassian.net', scopes: [] }])))();
    }
    if (url.includes('/custom-content?type=')) {
      // macroIdentity's variant probe: one Lite row with a real extensionKey.
      return json(200, {
        results: [
          {
            id: 'cc-1',
            type: 'ac:com-zenuml-confluence-plugin:zenuml-content',
            title: 'Diagram',
            pageId: 'page-1',
          },
        ],
      });
    }
    if (url.includes('/pages/page-1/custom-content') || url.endsWith('/custom-content?limit=25')) {
      return (overrides.customContent ??
        (() => json(200, { results: [{ id: 'cc-1', title: 'Checkout', type: 'ac:x:zenuml', version: { createdAt: '2026-09-01T00:00:00Z' }, pageId: 'page-1' }] })))();
    }
    if (url.includes('/custom-content/cc-1')) {
      return (overrides.content ??
        (() => json(200, { id: 'cc-1', title: 'Checkout', type: 'ac:x:zenuml', version: { number: 7 }, body: { raw: { value: 'A.method()' } } })))();
    }
    return new Response(`unexpected ${url}`, { status: 500 });
  };
  return { fetchImpl, calls };
}

async function tokenFor(store: GrantStoreLike, scope = 'diagram.read diagram.write', resource = resourceFor(ORIGIN), clientId = 'client-A') {
  const { token } = await issueAccessToken(
    store,
    { userId: ACCOUNT, clientId, scope, resource },
    Date.now(),
  );
  return token;
}

function rpc(token: string | null, method: string, params?: unknown) {
  return new Request(MCP, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
}

async function call(env: ReturnType<typeof makeEnv>, token: string | null, method: string, params?: unknown, fetchImpl?: FetchLike) {
  const request = rpc(token, method, params);
  const body = await request.clone().json();
  return handleHeadlessRpc(request, env.env, body, { fetchImpl: fetchImpl ?? atlassianFetch().fetchImpl });
}

describe('mode selection', () => {
  it('recognises the relay token shape and nothing else', () => {
    expect(looksLikeRelayToken('CL-7F3K-Q9M2')).toBe(true);
    expect(looksLikeRelayToken('1OVj1UU5sJb0pQ')).toBe(false);
    expect(looksLikeRelayToken(null)).toBe(false);
  });
});

describe('headless authentication', () => {
  it('challenges an unauthenticated call with the resource metadata URL', async () => {
    const env = makeEnv();
    const res = await call(env, null, 'tools/list');
    expect(res.status).toBe(401);
    const challenge = res.headers.get('WWW-Authenticate')!;
    expect(challenge).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/agent-link/mcp"`);
    // "you need a token" is not an error about a token
    expect(challenge).not.toContain('error=');
  });

  it('rejects a token it never issued, with error=invalid_token', async () => {
    const env = makeEnv();
    const res = await call(env, 'not-a-real-token', 'tools/list');
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toContain('error="invalid_token"');
  });

  it('refuses a token minted for a different resource', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store, 'diagram.read', 'https://other.zenuml.com/agent-link/mcp');
    const res = await call(env, token, 'tools/list');
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { data: { code: string } } };
    expect(body.error.data.code).toBe('wrong_audience');
  });

  it('accepts a token we issued for this resource', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await authenticateHeadless(new Request(MCP, { headers: { authorization: `Bearer ${token}` } }), env.store);
    expect(res.ok).toBe(true);
  });

  it('reads the token from the header only, never the query string', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await authenticateHeadless(new Request(`${MCP}?token=${token}`), env.store);
    expect(res.ok).toBe(false);
  });

  it('says so plainly when headless mode is not configured', async () => {
    const env = makeEnv();
    const res = await handleHeadlessRpc(rpc(null, 'tools/list'), { ...env.env, OAUTH_GRANT_KV: undefined }, { id: 1, method: 'tools/list' });
    expect(res.status).toBe(503);
  });
});

describe('headless RPC', () => {
  it('advertises the read tools and every write tool', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'tools/list');
    const body = (await res.json()) as { result: { tools: Array<{ name: string }> } };
    const names = body.result.tools.map((t) => t.name).sort();
    expect(names).toEqual([
      'create_diagram',
      'create_page',
      'get_status',
      'list_diagrams',
      'list_sites',
      'read_diagram',
      'read_page',
      'update_diagram',
      'update_page',
    ]);
  });

  it('annotates every tool the way the connector directories require', async () => {
    // Claude's and ChatGPT's directories both reject a tool without a title
    // and its read-only or destructive hint, and Claude prompts before every
    // destructive call — so each write tool must say it is one.
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'tools/list');
    const body = (await res.json()) as {
      result: { tools: Array<{ name: string; title?: string; annotations?: Record<string, unknown> }> };
    };
    for (const tool of body.result.tools) {
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.annotations?.title, tool.name).toBe(tool.title);
      expect(typeof tool.annotations?.readOnlyHint, tool.name).toBe('boolean');
      expect(tool.annotations?.destructiveHint, tool.name).toBe(!tool.annotations?.readOnlyHint);
      expect(tool.annotations?.openWorldHint, tool.name).toBe(true);
    }
    const writes = body.result.tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name).sort();
    expect(writes).toEqual(['create_diagram', 'create_page', 'update_diagram', 'update_page']);
  });

  it('keeps every tool and parameter description about that tool alone', async () => {
    // Claude's directory asks submitters to confirm that tool descriptions
    // carry no instructions about other tools; the cross-tool workflow lives
    // in the server instructions instead.
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'tools/list');
    const body = (await res.json()) as { result: { tools: Array<{ name: string; description: string; inputSchema: unknown }> } };
    const names = body.result.tools.map((t) => t.name);
    for (const tool of body.result.tools) {
      const text = `${tool.description} ${JSON.stringify(tool.inputSchema)}`;
      for (const other of names.filter((n) => n !== tool.name)) {
        expect(text, `${tool.name} mentions ${other}`).not.toContain(other);
      }
    }
  });

  it('answers ping with an empty result', async () => {
    // Copilot CLI pings every 30s and backs off when a ping fails.
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'ping');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
  });

  it('answers an unimplemented method with HTTP 200 and method-not-found', async () => {
    // Clients probe newer methods (Copilot CLI opens with `server/discover`)
    // and fall back on -32601; a 400 reads as a broken request.
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'server/discover');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.error.code).toBe(-32601);
    expect(body.error.message).toBe('Method not found: server/discover');
  });

  it('still requires a token for ping', async () => {
    const env = makeEnv();
    const res = await call(env, null, 'ping');
    expect(res.status).toBe(401);
  });

  it('answers initialize without an Atlassian round trip', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const { fetchImpl, calls } = atlassianFetch();
    const res = await call(env, token, 'initialize', undefined, fetchImpl);
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(0);
  });

  it('tells an agent without a Confluence site where to go to just draw a diagram', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'initialize');
    const text: string = (await res.json()).result.instructions;
    expect(text).toMatch(/need a Confluence site/);
    expect(text).toMatch(/render_diagram/);
    expect(text).toMatch(/without saving/);
    // The list_sites sentence stays early.
    expect(text.indexOf('list_sites')).toBeLessThan(text.indexOf('render_diagram'));
    expect(text.indexOf('list_sites')).toBeLessThan(200);
  });

  it('opens its instructions with when to use these tools, before how', async () => {
    // Agents connected and never called a tool: of 47 external users who
    // connected from 2026-12-06 to 2026-12-17, 20 made a call. The render
    // server's instructions open with when to reach for it; these said only how.
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'initialize');
    const text: string = (await res.json()).result.instructions;
    const first = text.slice(0, text.indexOf('.') + 1);
    expect(first).toMatch(/^Use these tools when the user/);
    expect(first).toMatch(/Confluence link/);
    // A pasted link names a site by address; list_sites maps it to a cloudId.
    expect(text).toMatch(/site address matches a site's url/);
    // More reach must not mean more unasked-for writes.
    expect(text).toMatch(/Write only when the user asked for a change/);
  });

  it('declares the MCP Apps extension so a host knows a view exists', async () => {
    // Bilateral: if we never declare it, the host still gets a good text result
    // and the missing view looks like a broken render with no error anywhere.
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'initialize');
    const body = await res.json();
    expect(body.result.capabilities.extensions).toEqual({
      'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] },
    });
    // resources exists only to serve that view, so the two travel together.
    expect(body.result.capabilities.resources).toEqual({});
  });

  it('carries _meta.ui on the diagram tools, pinned to this deploy origin', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'tools/list');
    const body = await res.json();
    const byName = Object.fromEntries(body.result.tools.map((t: { name: string }) => [t.name, t]));
    expect(byName.read_diagram._meta.ui.resourceUri).toBe('ui://zenuml/diagram');
    // The csp lives on the RESOURCE, not the tool — asserting it here is what
    // let the real misplacement pass. resources/list and resources/read carry it.
    expect(byName.read_diagram._meta.ui.csp).toBeUndefined();
    expect(byName.list_diagrams).not.toHaveProperty('_meta');
  });

  it('carries the csp on the listed resource, pinned to this deploy origin', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'resources/list');
    const body = await res.json();
    expect(body.result.resources[0]._meta.ui.csp.resourceDomains).toEqual([new URL(MCP).origin]);
  });

  it('lists the view as a resource', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'resources/list');
    const body = await res.json();
    expect(body.result.resources).toHaveLength(1);
    expect(body.result.resources[0].uri).toBe('ui://zenuml/diagram');
  });

  it('serves the built view for resources/read', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    // The marker is what tells readUiResource this is the view and not the
    // SPA shell Pages serves for an unknown path.
    const html =
      '<!doctype html><html><head><meta name="mcp-app" content="zenuml-diagram"></head>' +
      '<body><div id="app"></div><script src="./assets/v.js"></script></body></html>';
    const res = await call(env, token, 'resources/read', { uri: 'ui://zenuml/diagram' }, async () =>
      new Response(html, { status: 200 }));
    const body = await res.json();
    const served = body.result.contents[0];
    expect(served.uri).toBe('ui://zenuml/diagram');
    expect(served.mimeType).toBe('text/html;profile=mcp-app');
    // The asset URL is made absolute on our origin. A <base> would do it in
    // principle, but claude.ai's sandbox refuses one (mcpApps.ts).
    expect(served.text).toContain(`src="${new URL(MCP).origin}/mcp-app/assets/v.js"`);
    expect(served.text).not.toMatch(/<base\s/i);
  });

  it('rejects a resources/read for a URI it does not publish', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'resources/read', { uri: 'ui://elsewhere/x' });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.data.reason).toBe('unknown_uri');
  });

  it('reports a missing view asset in a 200 the client can actually read', async () => {
    // Ours to fix, not the host's — a deploy that shipped without the entry.
    // The status is deliberately NOT 502: Cloudflare replaces a 502 from a
    // Pages Function with its own plain-text error page, and the client then
    // sees "error code: 502" instead of the reason (staging, 2026-09-29).
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'resources/read', { uri: 'ui://zenuml/diagram' }, async () =>
      new Response('', { status: 404 }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.error.data.reason).toBe('fetch_failed');
    expect(body.error.code).toBe(-32003);
  });

  it('still requires a token for the view', async () => {
    const env = makeEnv();
    const res = await call(env, null, 'resources/read', { uri: 'ui://zenuml/diagram' });
    expect(res.status).toBe(401);
  });

  it('acknowledges notifications with 202 and no body', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'notifications/initialized');
    expect(res.status).toBe(202);
  });

  it('lists the sites the grant reaches', async () => {
    const env = makeEnv();
    await saveGrant(env.store, 'grant-key', ACCOUNT, {
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      accessTokenExpiresAtMs: Date.now() + 3_600_000,
      scope: 'read:page:confluence',
    });
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    const body = (await res.json()) as { result: { structuredContent: { sites: Array<{ cloudId: string }> } } };
    expect(body.result.structuredContent.sites[0].cloudId).toBe('cloud-1');
  });

  it('reads a diagram and surfaces the version an update would need', async () => {
    const env = makeEnv();
    await saveGrant(env.store, 'grant-key', ACCOUNT, {
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      accessTokenExpiresAtMs: Date.now() + 3_600_000,
      scope: 'read:page:confluence',
    });
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'tools/call', { name: 'read_diagram', arguments: { cloudId: 'cloud-1', contentId: 'cc-1' } });
    const body = (await res.json()) as { result: { structuredContent: { source: string; version: number } } };
    expect(body.result.structuredContent.source).toBe('A.method()');
    expect(body.result.structuredContent.version).toBe(7);
  });

  it('unwraps the stored envelope so the source round-trips into update_diagram', async () => {
    const env = makeEnv();
    await saveGrant(env.store, 'grant-key', ACCOUNT, {
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      accessTokenExpiresAtMs: Date.now() + 3_600_000,
      scope: 'read:page:confluence',
    });
    const token = await tokenFor(env.store);
    const envelope = JSON.stringify({ title: 'Checkout', diagramType: 'sequence', code: 'A->B: hello' });
    const { fetchImpl } = atlassianFetch({
      content: () => new Response(
        JSON.stringify({ id: 'cc-1', title: 'Checkout', type: 'ac:x:zenuml', version: { number: 7 }, body: { raw: { value: envelope } } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    });
    const res = await call(env, token, 'tools/call', { name: 'read_diagram', arguments: { cloudId: 'cloud-1', contentId: 'cc-1' } }, fetchImpl);
    const body = (await res.json()) as { result: { structuredContent: { source: string; diagramType: string; version: number } } };
    expect(body.result.structuredContent.source).toBe('A->B: hello');
    expect(body.result.structuredContent.diagramType).toBe('sequence');
    expect(body.result.structuredContent.version).toBe(7);
  });

  it('refuses a cloudId the user cannot reach, before calling Confluence', async () => {
    const env = makeEnv();
    await saveGrant(env.store, 'grant-key', ACCOUNT, {
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      accessTokenExpiresAtMs: Date.now() + 3_600_000,
      scope: 'read:page:confluence',
    });
    const token = await tokenFor(env.store);
    const { fetchImpl, calls } = atlassianFetch();
    const res = await call(env, token, 'tools/call', { name: 'read_diagram', arguments: { cloudId: 'someone-elses-cloud', contentId: 'cc-1' } }, fetchImpl);
    const body = (await res.json()) as { error: { data: { code: string } } };
    expect(body.error.data.code).toBe('unknown_site');
    expect(calls.some((c) => c.includes('/ex/confluence/someone-elses-cloud'))).toBe(false);
    // The retry needs no list_sites call: the refusal names what the grant reaches.
    const message = (body as unknown as { error: { message: string } }).error.message;
    expect(message).toContain('cloudId "someone-elses-cloud" is not a site your authorization can reach');
    expect(message).toMatch(/Sites it can reach: .+: cloudId \S+/);
  });

  it('tells the user to authorize again when the grant is gone', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store); // no grant saved for ACCOUNT
    const res = await call(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toContain('resource_metadata');
    // An agent reading this must stop retrying and hand it to the user.
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain('retrying will fail until the user authorizes ZenUML again');
  });

  it('rejects an unknown tool without touching Atlassian', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const { fetchImpl, calls } = atlassianFetch();
    const res = await call(env, token, 'tools/call', { name: 'delete_everything', arguments: {} }, fetchImpl);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { error: { code: number } };
    expect(body.error.code).toBe(-32601);
    expect(calls).toHaveLength(0);
  });

  it('refuses a token that was not granted read scope', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store, 'diagram.write');
    const res = await call(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    expect(res.status).toBe(403);
  });
});

describe('tool usage analytics', () => {
  // mixpanelService posts with the GLOBAL fetch, not the injected one.
  function captureEvents() {
    const events: Array<{ event: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal('fetch', async (url: unknown, init?: RequestInit) => {
      if (String(url).includes('mixpanel.com/import')) {
        for (const e of JSON.parse(String(init?.body ?? '[]'))) events.push(e);
      }
      return new Response('1', { status: 200 });
    });
    return events;
  }

  async function trackedEnv() {
    const env = makeEnv();
    await saveGrant(env.store, 'grant-key', ACCOUNT, {
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      accessTokenExpiresAtMs: Date.now() + 3_600_000,
      scope: 'read:page:confluence',
    });
    return { ...env, env: { ...env.env, MIXPANEL_TOKEN: 'mp-token' } };
  }

  // A test that does not capture still emits: keep it off the real network,
  // where a late Mixpanel reply lands in a later test's capture.
  beforeEach(() => vi.stubGlobal('fetch', async () => new Response('1', { status: 200 })));
  afterEach(() => vi.unstubAllGlobals());

  it('records a successful read, which the write events never see', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    expect(res.status).toBe(200);
    expect(events).toHaveLength(1);
    expect(events[0].event).toBe('agent_link_mcp_tool_called');
    expect(events[0].properties).toMatchObject({
      user_account_id: ACCOUNT,
      mcp_mode: 'headless',
      mcp_tool: 'list_sites',
      mcp_tool_outcome: 'success',
    });
    expect(typeof events[0].properties.duration_ms).toBe('number');
  });

  it('names the host from the OAuth registration, since tools/call carries no clientInfo', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    await saveClient(env.store, {
      clientId: 'client-A',
      redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
      clientName: 'Claude',
      createdAtMs: Date.now(),
    });
    const token = await tokenFor(env.store);
    await call(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    expect(events[0].properties).toMatchObject({ oauth_client_id: 'client-A', oauth_client_name: 'Claude' });
  });

  it('still records the call when the client registration cannot be read', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    await call(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    expect(events[0].properties).toMatchObject({ oauth_client_id: 'client-A', oauth_client_name: 'unknown' });
  });

  it('sends the site as a bare subdomain, the form is_internal_client_domain matches', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    await call(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    expect(events[0].properties.client_domain).toBe('one');
  });

  it('sends no site for a call that named one the grant cannot reach', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    await call(env, token, 'tools/call', { name: 'read_diagram', arguments: { cloudId: 'not-mine', contentId: 'cc-1' } });
    const called = events.find((e) => e.event === 'agent_link_mcp_tool_called');
    expect(called?.properties.client_domain).toBe('unknown');
  });

  it('records a tool refusal with its closed-vocabulary code', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    await call(env, token, 'tools/call', { name: 'read_diagram', arguments: { cloudId: 'not-mine', contentId: 'cc-1' } });
    const called = events.find((e) => e.event === 'agent_link_mcp_tool_called');
    expect(called?.properties).toMatchObject({ mcp_tool_outcome: 'tool_error', reason: 'unknown_site' });
    // 'not-mine' is not a UUID, so it is client free text and never sent.
    expect(called?.properties.cloud_id).toBeUndefined();
  });

  it('names the failed step and its HTTP status on an upstream refusal', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    const { fetchImpl } = atlassianFetch({ content: () => new Response('down', { status: 503 }) });
    await call(env, token, 'tools/call', { name: 'read_diagram', arguments: { cloudId: 'cloud-1', contentId: 'cc-1' } }, fetchImpl);
    const called = events.find((e) => e.event === 'agent_link_mcp_tool_called');
    expect(called?.properties).toMatchObject({
      mcp_tool_outcome: 'tool_error',
      reason: 'upstream',
      failure_step: 'diagram_read',
      upstream_status: 503,
    });
    expect(called?.properties.identity_failure).toBeUndefined();
  });

  it('records why a create could not resolve the macro identity, on the call and as identity_unresolved', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    const base = atlassianFetch().fetchImpl;
    // No ZenUML custom content of any type: the resolver refuses with no_macro_on_site.
    const fetchImpl: FetchLike = async (url, init) =>
      url.includes('/custom-content?type=')
        ? new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'content-type': 'application/json' } })
        : base(url, init);
    const res = await call(
      env,
      token,
      'tools/call',
      { name: 'create_diagram', arguments: { cloudId: 'cloud-1', pageId: 'page-1', type: 'mermaid', dsl: 'graph TD; A-->B' } },
      fetchImpl,
    );
    expect(res.status).toBe(200);
    const called = events.find((e) => e.event === 'agent_link_mcp_tool_called');
    expect(called?.properties).toMatchObject({
      mcp_tool: 'create_diagram',
      reason: 'upstream',
      failure_step: 'identity',
      identity_failure: 'no_macro_on_site',
    });
    expect(called?.properties.upstream_status).toBeUndefined();
    const unresolved = events.find((e) => e.event === 'agent_link_identity_unresolved');
    expect(unresolved?.properties).toMatchObject({
      user_account_id: ACCOUNT,
      mcp_mode: 'headless',
      mcp_tool: 'create_diagram',
      reason: 'no_macro_on_site',
      client_domain: 'one',
    });
  });

  it('reports a site listing Atlassian answered 401 as a dead grant, with the OAuth challenge', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    const { fetchImpl } = atlassianFetch({ sites: () => new Response('nope', { status: 401 }) });
    const res = await call(env, token, 'tools/call', { name: 'list_sites', arguments: {} }, fetchImpl);
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toContain('Bearer');
    const called = events.find((e) => e.event === 'agent_link_mcp_tool_called');
    expect(called?.properties).toMatchObject({ mcp_tool_outcome: 'tool_error', reason: 'no_grant' });
    expect(called?.properties.failure_step).toBeUndefined();
  });

  it('spends the refused Atlassian access token so the next call refreshes the grant', async () => {
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    const before = await loadGrant(env.store, 'grant-key', ACCOUNT);
    const { fetchImpl } = atlassianFetch({ sites: () => new Response('nope', { status: 401 }) });
    await call(env, token, 'tools/call', { name: 'list_sites', arguments: {} }, fetchImpl);
    const after = await loadGrant(env.store, 'grant-key', ACCOUNT);
    expect(after).toEqual({ ...before, accessTokenExpiresAtMs: 0 });
  });

  it('keeps any other site-listing failure upstream, naming the step and status', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    const { fetchImpl } = atlassianFetch({ sites: () => new Response('busy', { status: 503 }) });
    const res = await call(env, token, 'tools/call', { name: 'list_sites', arguments: {} }, fetchImpl);
    expect(res.status).toBe(200);
    const called = events.find((e) => e.event === 'agent_link_mcp_tool_called');
    expect(called?.properties).toMatchObject({ reason: 'upstream', failure_step: 'list_sites', upstream_status: 503 });
  });

  it('records the site a call targeted', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    const cloudId = '11111111-2222-4333-8444-555555555555';
    await call(env, token, 'tools/call', { name: 'list_diagrams', arguments: { cloudId } });
    expect(events[0].properties).toMatchObject({ mcp_tool: 'list_diagrams', cloud_id: cloudId });
  });

  it('records a scope refusal', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store, 'diagram.write');
    await call(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    expect(events[0].properties).toMatchObject({ mcp_tool_outcome: 'tool_error', error_code: 'scope_denied', reason: 'diagram.read' });
  });

  it('never sends an unknown tool name, which is client free text', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    await call(env, token, 'tools/call', { name: 'delete_everything', arguments: {} });
    expect(events[0].properties).toMatchObject({ mcp_tool: 'unknown', mcp_tool_outcome: 'unknown_tool' });
  });

  it('records which client connected, trimmed', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    await call(env, token, 'initialize', { clientInfo: { name: 'claude-code', version: 'x'.repeat(100) } });
    expect(events[0].event).toBe('agent_link_mcp_initialized');
    expect(events[0].properties.mcp_client_name).toBe('claude-code');
    expect(events[0].properties.mcp_client_version).toHaveLength(64);
  });

  it('hands the event to waitUntil instead of delaying the response', async () => {
    captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    const deferred: Promise<unknown>[] = [];
    const request = rpc(token, 'tools/call', { name: 'list_sites', arguments: {} });
    const res = await handleHeadlessRpc(request, env.env, await request.clone().json(), {
      fetchImpl: atlassianFetch().fetchImpl,
      waitUntil: (p) => deferred.push(p),
    });
    expect(res.status).toBe(200);
    expect(deferred).toHaveLength(1);
    // Settle it here, or its event lands in whichever test runs next.
    await Promise.all(deferred);
  });

  it('emits nothing without a Mixpanel token', async () => {
    const events = captureEvents();
    const env = makeEnv();
    await saveGrant(env.store, 'grant-key', ACCOUNT, {
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      accessTokenExpiresAtMs: Date.now() + 3_600_000,
      scope: 'read:page:confluence',
    });
    const token = await tokenFor(env.store);
    await call(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    expect(events).toHaveLength(0);
  });
});

describe('challenge construction', () => {
  it('names the metadata document for this origin', () => {
    expect(challengeFor(MCP, 'missing')).toBe(
      `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/agent-link/mcp"`,
    );
  });
});

/**
 * The handshake itself. Before this, initialize answered a hardcoded
 * '2024-11-05' however new the client was, which is the wrong end of a
 * negotiation for a server whose whole point here is an extension defined in a
 * much later revision.
 */
describe('initialize', () => {
  it('echoes a protocol version it supports rather than pinning 2024-11-05', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } },
      clientInfo: { name: 'probe', version: '1' },
    });
    const body = await res.json();
    expect(body.result.protocolVersion).toBe('2025-06-18');
  });

  it('falls back to its newest when the client asks for one it does not know', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    const res = await call(env, token, 'initialize', { protocolVersion: '1999-01-01' });
    const body = await res.json();
    expect(body.result.protocolVersion).toBe('2025-06-18');
  });

  // The regression that broke every connection: '2026-01-26' is the MCP Apps
  // EXTENSION spec date, not a protocol revision. Answering it told clients to
  // speak something that does not exist.
  it('never answers an extension-spec date as a protocol version', async () => {
    const env = makeEnv();
    const token = await tokenFor(env.store);
    for (const asked of ['2026-01-26', undefined, '1999-01-01']) {
      const res = await call(env, token, 'initialize', asked ? { protocolVersion: asked } : {});
      const body = await res.json();
      expect(body.result.protocolVersion).not.toBe('2026-01-26');
      expect(['2025-06-18', '2025-03-26', '2024-11-05']).toContain(body.result.protocolVersion);
    }
  });
});

describe('clientDeclaresUi', () => {
  // The diagnostic that tells "host never offered MCP Apps" apart from "offered
  // and did not render". It must not be used to gate _meta.ui.
  it('is true when the client advertises the ui extension', () => {
    expect(clientDeclaresUi({ capabilities: { extensions: { 'io.modelcontextprotocol/ui': {} } } })).toBe(true);
  });

  it('is false for a client that advertises nothing', () => {
    expect(clientDeclaresUi({ capabilities: {} })).toBe(false);
    expect(clientDeclaresUi(undefined)).toBe(false);
  });
});

describe('macroTypeOf', () => {
  it('takes read_diagram\'s type from the result, folded into the macro_type vocabulary', () => {
    expect(macroTypeOf('read_diagram', { diagramType: 'OpenAPI' })).toBe('openapi');
    expect(macroTypeOf('read_diagram', { diagramType: 'graph' })).toBe('graph');
  });

  it('takes create_diagram\'s and update_diagram\'s type from the result, which is what was stored', () => {
    expect(macroTypeOf('create_diagram', { diagramType: 'Mermaid' })).toBe('mermaid');
    expect(macroTypeOf('update_diagram', { diagramType: 'sequence' })).toBe('sequence');
  });

  it('leaves other tools untyped', () => {
    expect(macroTypeOf('list_sites', { diagramType: 'mermaid' })).toBeUndefined();
  });

  it('drops a stored type outside the closed vocabulary', () => {
    expect(macroTypeOf('read_diagram', { diagramType: 'something-else' })).toBeUndefined();
    expect(macroTypeOf('read_diagram', null)).toBeUndefined();
  });
});

describe('clientDomainOf', () => {
  const one = { cloudId: 'cloud-1', url: 'https://one.atlassian.net' };
  const two = { cloudId: 'cloud-2', url: 'https://two.atlassian.net' };

  it('uses the site the call named', () => {
    expect(clientDomainOf([one, two], { cloudId: 'cloud-2' })).toBe('two');
  });

  it('names no site when the call named one the grant cannot reach, even with one site', () => {
    expect(clientDomainOf([one], { cloudId: 'not-mine' })).toBeUndefined();
  });

  it('falls back to the only site for a call that names none', () => {
    expect(clientDomainOf([one], {})).toBe('one');
  });

  it('names no site for a call that names none when the grant reaches several', () => {
    expect(clientDomainOf([one, two], {})).toBeUndefined();
  });

  it('survives an unparseable site URL and a site list that never loaded', () => {
    expect(clientDomainOf([{ cloudId: 'x', url: 'not a url' }], { cloudId: 'x' })).toBeUndefined();
    expect(clientDomainOf([], undefined)).toBeUndefined();
  });
});

describe('embeddedDiagramCountOf', () => {
  it('counts the embedded rows of a page-scoped list_diagrams, zero included', () => {
    const value = { diagrams: [{ contentId: '1' }, { contentId: '2', embedded: true }, { contentId: '3', embedded: true }] };
    expect(embeddedDiagramCountOf('list_diagrams', { pageId: '9' }, value)).toBe(2);
    expect(embeddedDiagramCountOf('list_diagrams', { pageId: '9' }, { diagrams: [] })).toBe(0);
  });

  it('is absent where embeds are not looked up', () => {
    expect(embeddedDiagramCountOf('list_diagrams', {}, { diagrams: [{ embedded: true }] })).toBeUndefined();
    expect(embeddedDiagramCountOf('read_diagram', { pageId: '9' }, {})).toBeUndefined();
  });
});

// MCP tracking spec v1 §2.2 / §4.2.
describe('MCP tracking v1 (headless)', () => {
  const SITE = '11111111-2222-4333-8444-555555555555';
  const LITE_APP = '8ad26115-211f-4216-971b-0540f606303d';
  const FULL_APP = 'd9e4002b-120b-426b-834b-402a4a5adce7';

  function captureEvents() {
    const events: Array<{ event: string; properties: Record<string, any> }> = [];
    vi.stubGlobal('fetch', async (url: unknown, init?: RequestInit) => {
      if (String(url).includes('mixpanel.com/import')) {
        for (const e of JSON.parse(String(init?.body ?? '[]'))) events.push(e);
      }
      return new Response('1', { status: 200 });
    });
    return events;
  }

  /** D1 as siteFacts.ts reads it: one row of domain and installed app ids. */
  async function trackedEnv(site: { clientDomain?: string | null; appIds?: string | null } | null = null) {
    const env = makeEnv();
    await saveGrant(env.store, 'grant-key', ACCOUNT, {
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      accessTokenExpiresAtMs: Date.now() + 3_600_000,
      scope: 'read:page:confluence',
    });
    const DB = sessionDb(site);
    return { ...env, sqlite: DB.sqlite, env: { ...env.env, DB: DB as never, MIXPANEL_TOKEN: 'mp-token', EXPECTED_FORGE_ENVIRONMENT_TYPE: 'PRODUCTION' } };
  }

  async function send(
    env: Awaited<ReturnType<typeof trackedEnv>>,
    token: string,
    method: string,
    params: unknown,
    headers: Record<string, string> = {},
    nowMs = Date.now(),
  ) {
    const request = rpc(token, method, params);
    for (const [k, v] of Object.entries(headers)) request.headers.set(k, v);
    return handleHeadlessRpc(request, env.env, await request.clone().json(), { fetchImpl: atlassianFetch().fetchImpl, nowMs: () => nowMs });
  }

  beforeEach(() => clearSiteFactsCache());
  afterEach(() => vi.unstubAllGlobals());

  it('sends nothing to Mixpanel from a test backend with MIXPANEL_DISABLED', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    Object.assign(env.env, { MIXPANEL_DISABLED: 'true', EXPECTED_FORGE_ENVIRONMENT_TYPE: 'STAGING' });
    const token = await tokenFor(env.store);
    // Covers every headless emit: initialized, view read, tool call and, because
    // this initialize cannot name a site, the later session_site_resolved.
    await send(env, token, 'initialize', { clientInfo: { name: 'claude-code', version: '2.1.3' } });
    await send(env, token, 'resources/read', { uri: 'ui://zenuml/diagram' });
    await send(env, token, 'tools/call', { name: 'read_diagram', arguments: { cloudId: 'cloud-1', contentId: 'cc-1' } });
    expect(events).toEqual([]);
  });

  it('opens a session on initialize and sends agent_link_mcp_initialized once for it', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    const t0 = Date.UTC(2026, 11, 5, 9);
    const info = { clientInfo: { name: 'claude-code', version: '2.1.3' } };
    const first = await send(env, token, 'initialize', info, {}, t0);
    const again = await send(env, token, 'initialize', info, {}, t0 + 5 * 60_000);
    const session = first.headers.get('Mcp-Session-Id');
    expect(session).toBeTruthy();
    expect(again.headers.get('Mcp-Session-Id')).toBe(session);
    expect(events.filter((e) => e.event === 'agent_link_mcp_initialized')).toHaveLength(1);
    expect(events[0].properties).toEqual(expect.objectContaining({
      product_type: 'agent-link-mcp',
      surface: 'mcp',
      mcp_mode: 'headless',
      mcp_client_name: 'claude-code',
      mcp_client_version: '2.1.3',
      mcp_session_id: await hashSessionId(session!),
      server_version: expect.any(String),
      internal_probe: false,
    }));
    expect(JSON.stringify(events)).not.toContain(session!);

    // A new version, or the same client after the idle window, is a new session.
    await send(env, token, 'initialize', { clientInfo: { name: 'claude-code', version: '2.1.4' } }, {}, t0 + 6 * 60_000);
    await send(env, token, 'initialize', { clientInfo: { name: 'claude-code', version: '2.1.4' } }, {}, t0 + 60 * 60_000);
    const ids = events.filter((e) => e.event === 'agent_link_mcp_initialized').map((e) => e.properties.mcp_session_id);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
  });

  it('names the client and session on a tool call, from the header or the last session on record', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    const init = await send(env, token, 'initialize', { clientInfo: { name: 'cursor', version: '1.0' } });
    const session = init.headers.get('Mcp-Session-Id')!;
    await send(env, token, 'tools/call', { name: 'list_sites', arguments: {} }, { 'Mcp-Session-Id': session, 'CF-IPCountry': 'jp' });
    await send(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    const calls = events.filter((e) => e.event === 'agent_link_mcp_tool_called');
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.properties).toEqual(expect.objectContaining({
        distinct_id: ACCOUNT,
        product_type: 'agent-link-mcp',
        surface: 'mcp',
        mcp_client_name: 'cursor',
        mcp_client_version: '1.0',
        mcp_session_id: await hashSessionId(session),
        oauth_client_name: 'unknown',
      }));
    }
    expect(calls.map((c) => c.properties.mcp_session_source)).toEqual(['header', 'last_session']);
    expect(calls[0].properties.country).toBe('JP');
  });

  it('sends one agent_link_mcp_initialized for concurrent initializes of one client', async () => {
    // 2026-12-07 02:42:36: five initializes in the same second, five sessions.
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    const t0 = Date.UTC(2026, 11, 7, 2, 42, 36);
    const info = { clientInfo: { name: 'claude-code', version: '2.1.302' } };
    const responses = await Promise.all([0, 1, 2, 3, 4].map((i) => send(env, token, 'initialize', info, {}, t0 + i)));
    const ids = new Set(responses.map((r) => r.headers.get('Mcp-Session-Id')));
    expect(ids.size).toBe(1);
    expect(events.filter((e) => e.event === 'agent_link_mcp_initialized')).toHaveLength(1);
  });

  it('keeps one session per clientInfo when several share an OAuth client', async () => {
    // 2026-12-07 00:10-00:18: claude-code 2.1.337 and 2.1.339 alternating on one
    // OAuth client overwrote each other's only slot, so each reconnect was new.
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    const t0 = Date.UTC(2026, 11, 7, 0, 10);
    const a = { clientInfo: { name: 'claude-code', version: '2.1.337' } };
    const b = { clientInfo: { name: 'claude-code', version: '2.1.339' } };
    const ids: Array<string | null> = [];
    for (const [i, info] of [a, b, a, b].entries()) {
      ids.push((await send(env, token, 'initialize', info, {}, t0 + i * 2 * 60_000)).headers.get('Mcp-Session-Id'));
    }
    expect(ids[2]).toBe(ids[0]);
    expect(ids[3]).toBe(ids[1]);
    expect(events.filter((e) => e.event === 'agent_link_mcp_initialized')).toHaveLength(2);
  });

  it('puts app_variant and client_domain on agent_link_mcp_initialized', async () => {
    const events = captureEvents();
    // No call on record yet: the grant's only site (cloud-1 → one.atlassian.net).
    const env = await trackedEnv({ clientDomain: 'one.atlassian.net', appIds: LITE_APP });
    const token = await tokenFor(env.store);
    await send(env, token, 'initialize', { clientInfo: { name: 'claude-code', version: '1' } });
    expect(events[0].properties).toEqual(expect.objectContaining({
      cloud_id: 'cloud-1',
      client_domain: 'one',
      app_variant: 'lite',
    }));

    // After a call, the site that call targeted, for any client of the user.
    await send(env, token, 'tools/call', { name: 'read_diagram', arguments: { cloudId: SITE, contentId: 'cc-1' } });
    await send(env, token, 'initialize', { clientInfo: { name: 'cursor-vscode', version: '1.0.0' } });
    const inits = events.filter((e) => e.event === 'agent_link_mcp_initialized');
    expect(inits[1].properties).toEqual(expect.objectContaining({ cloud_id: SITE, app_variant: 'lite' }));
  });

  async function expireStoredToken(env: Awaited<ReturnType<typeof trackedEnv>>) {
    await saveGrant(env.store, 'grant-key', ACCOUNT, {
      accessToken: 'at-old',
      refreshToken: 'rt-1',
      accessTokenExpiresAtMs: 1,
      scope: 'read:page:confluence',
    });
  }

  it('sends unknown site facts on initialize, never a token refresh, when the stored token has expired', async () => {
    const events = captureEvents();
    const env = await trackedEnv({ clientDomain: 'one', appIds: LITE_APP });
    await expireStoredToken(env);
    const { fetchImpl, calls } = atlassianFetch();
    const request = rpc(await tokenFor(env.store), 'initialize', { clientInfo: { name: 'c', version: '1' } });
    await handleHeadlessRpc(request, env.env, await request.clone().json(), { fetchImpl });
    expect(calls).toEqual([]);
    expect(events[0].properties).toEqual(expect.objectContaining({ client_domain: 'unknown', app_variant: 'unknown', mcp_site_source: 'none' }));
  });

  it('names the site of an initialize from the diagrams the user viewed when nothing else can', async () => {
    // 2026-12-07 07:11: an omp-coding-agent initialize said unknown/unknown; the
    // user's first call came 15 h later. The user had viewed diagrams on that site.
    const events = captureEvents();
    const env = await trackedEnv({ clientDomain: 'beta.atlassian.net', appIds: LITE_APP });
    await expireStoredToken(env);
    const insert = env.sqlite.prepare('INSERT INTO DiagramAudience VALUES (?, ?, ?, ?, ?, ?, 1)');
    insert.run('old-site', LITE_APP, 'cc-0', ACCOUNT, '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z');
    insert.run(SITE, LITE_APP, 'cc-1', ACCOUNT, '2026-11-20T00:00:00Z', '2026-11-27T00:17:58Z');
    insert.run('other-site', LITE_APP, 'cc-2', '712020:someone-else', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
    const { fetchImpl, calls } = atlassianFetch();
    const request = rpc(await tokenFor(env.store), 'initialize', { clientInfo: { name: 'omp-coding-agent', version: '1.0.0' } });
    await handleHeadlessRpc(request, env.env, await request.clone().json(), { fetchImpl });
    expect(calls).toEqual([]);
    expect(events[0].properties).toEqual(expect.objectContaining({
      cloud_id: SITE,
      client_domain: 'beta',
      app_variant: 'lite',
      mcp_site_source: 'diagram_viewer',
      environment_type: 'PRODUCTION',
    }));
  });

  it('sends the site once, with the first call that names one, when the initialize could not', async () => {
    const events = captureEvents();
    const env = await trackedEnv({ clientDomain: 'acme.atlassian.net', appIds: LITE_APP });
    await expireStoredToken(env);
    const token = await tokenFor(env.store);
    const t0 = Date.UTC(2026, 11, 7, 7, 11);
    const init = await send(env, token, 'initialize', { clientInfo: { name: 'omp-coding-agent', version: '1.0.0' } }, {}, t0);
    const session = { 'Mcp-Session-Id': init.headers.get('Mcp-Session-Id')! };
    await send(env, token, 'tools/call', { name: 'list_sites', arguments: {} }, session, t0 + 60_000);
    await send(env, token, 'tools/call', { name: 'read_diagram', arguments: { cloudId: SITE, contentId: 'cc-1' } }, session, t0 + 120_000);
    await send(env, token, 'tools/call', { name: 'read_diagram', arguments: { cloudId: SITE, contentId: 'cc-1' } }, session, t0 + 180_000);
    const resolved = events.filter((e) => e.event === 'agent_link_mcp_session_site_resolved');
    expect(resolved).toHaveLength(1);
    expect(resolved[0].properties).toEqual(expect.objectContaining({
      mcp_session_id: events.find((e) => e.event === 'agent_link_mcp_initialized')!.properties.mcp_session_id,
      mcp_client_name: 'omp-coding-agent',
      cloud_id: SITE,
      client_domain: 'acme',
      app_variant: 'lite',
      mcp_tool: 'read_diagram',
      environment_type: 'PRODUCTION',
    }));

    // A session whose initialize named its site gets no second report.
    await send(env, token, 'initialize', { clientInfo: { name: 'cursor-vscode', version: '1.0.0' } }, {}, t0 + 240_000);
    expect(events.filter((e) => e.event === 'agent_link_mcp_initialized').at(-1)!.properties.mcp_site_source).toBe('last_call');
    await send(env, token, 'tools/call', { name: 'read_diagram', arguments: { cloudId: SITE, contentId: 'cc-1' } }, {}, t0 + 300_000);
    expect(events.filter((e) => e.event === 'agent_link_mcp_session_site_resolved')).toHaveLength(1);
  });

  it('counts a tool call as activity, so a reconnect within 30 minutes of it continues the session', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    const t0 = Date.UTC(2026, 11, 7, 9);
    const info = { clientInfo: { name: 'claude-code', version: '2.1.337' } };
    const first = await send(env, token, 'initialize', info, {}, t0);
    const session = first.headers.get('Mcp-Session-Id')!;
    await send(env, token, 'tools/call', { name: 'list_sites', arguments: {} }, { 'Mcp-Session-Id': session }, t0 + 25 * 60_000);
    await send(env, token, 'tools/call', { name: 'list_sites', arguments: {} }, {}, t0 + 50 * 60_000);
    const again = await send(env, token, 'initialize', info, {}, t0 + 75 * 60_000);
    expect(again.headers.get('Mcp-Session-Id')).toBe(session);
    expect(events.filter((e) => e.event === 'agent_link_mcp_initialized')).toHaveLength(1);
    expect(events.filter((e) => e.event === 'agent_link_mcp_tool_called').map((e) => e.properties.mcp_session_source))
      .toEqual(['header', 'last_session']);
  });

  it('names a client that never initialized from its registration, and groups its calls', async () => {
    // A Claude Code connection opened before the v1 deploy never re-ran
    // initialize, sent no Mcp-Session-Id, and had no session on record.
    const events = captureEvents();
    const env = await trackedEnv();
    await saveClient(env.store, { clientId: 'client-A', redirectUris: ['http://localhost/cb'], clientName: 'Claude Code (zenuml)', createdAtMs: 1 });
    const token = await tokenFor(env.store);
    await send(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    await send(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    const calls = events.filter((e) => e.event === 'agent_link_mcp_tool_called').map((e) => e.properties);
    expect(calls[0]).toEqual(expect.objectContaining({ mcp_client_name: 'claude-code', mcp_session_source: 'started_by_call' }));
    expect(calls[1]).toEqual(expect.objectContaining({ mcp_client_name: 'claude-code', mcp_session_source: 'last_session' }));
    expect(calls[0].mcp_session_id).toBeTruthy();
    expect(calls[1].mcp_session_id).toBe(calls[0].mcp_session_id);
    expect(events.filter((e) => e.event === 'agent_link_mcp_initialized')).toHaveLength(0);
  });

  it('starts a session for a client it cannot name, and sends none only when D1 fails', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    await send(env, token, 'tools/call', { name: 'list_sites', arguments: {} }, { 'Mcp-Session-Id': 'forged' });
    await send(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    const calls = events.filter((e) => e.event === 'agent_link_mcp_tool_called').map((e) => e.properties);
    expect(calls[0]).toEqual(expect.objectContaining({ mcp_client_name: 'unknown', mcp_client_version: 'unknown', mcp_session_source: 'started_by_call' }));
    expect(calls[0].mcp_session_id).toBeTruthy();
    expect(calls[1].mcp_session_id).toBe(calls[0].mcp_session_id);

    const broken = { ...env, env: { ...env.env, DB: { prepare: () => { throw new Error('D1 down'); } } as never } };
    await send(broken, token, 'tools/call', { name: 'list_sites', arguments: {} });
    const last = events.filter((e) => e.event === 'agent_link_mcp_tool_called').at(-1)!.properties;
    expect(last.mcp_session_source).toBe('none');
    expect(last.mcp_session_id).toBeUndefined();
  });

  it('starts a named session when the last one has gone idle, or the host registered again', async () => {
    // 2026-12-07: kiro initialized at 18:16 and called read_diagram at 21:44
    // with no Mcp-Session-Id, on a token from a new DCR registration named
    // "kiro". The call found no session and went out as unknown / none.
    const events = captureEvents();
    const env = await trackedEnv();
    await saveClient(env.store, { clientId: 'client-A', redirectUris: ['http://localhost/cb'], clientName: 'kiro', createdAtMs: 1 });
    await saveClient(env.store, { clientId: 'client-B', redirectUris: ['http://localhost/cb'], clientName: 'Kiro IDE', createdAtMs: 2 });
    const first = await tokenFor(env.store);
    const t0 = Date.UTC(2026, 11, 7, 18, 16, 26);
    const init = await send(env, first, 'initialize', { clientInfo: { name: 'kiro', version: '0.0.0' } }, {}, t0);
    const initSession = await hashSessionId(init.headers.get('Mcp-Session-Id')!);

    // Same registration, 3.5 h later, no header: a new session of the same client.
    await send(env, first, 'tools/call', { name: 'list_sites', arguments: {} }, {}, t0 + 208 * 60_000);
    // A new registration whose name matches the client the user ran: that client.
    const second = await tokenFor(env.store, undefined, undefined, 'client-B');
    await send(env, second, 'tools/call', { name: 'list_sites', arguments: {} }, {}, t0 + 209 * 60_000);
    const calls = events.filter((e) => e.event === 'agent_link_mcp_tool_called').map((e) => e.properties);
    expect(calls.map((c) => [c.mcp_session_source, c.mcp_client_name, c.mcp_client_version])).toEqual([
      ['started_by_call', 'kiro', '0.0.0'],
      ['started_by_call', 'unknown', 'unknown'],
    ]);
    expect(calls[0].mcp_session_id).not.toBe(initSession);
    expect(calls[1].mcp_session_id).not.toBe(calls[0].mcp_session_id);

    // The registration name exactly as kiro sends it.
    const third = await tokenFor(env.store, undefined, undefined, 'client-C');
    await saveClient(env.store, { clientId: 'client-C', redirectUris: ['http://localhost/cb'], clientName: 'kiro', createdAtMs: 3 });
    await send(env, third, 'tools/call', { name: 'list_sites', arguments: {} }, {}, t0 + 210 * 60_000);
    expect(events.filter((e) => e.event === 'agent_link_mcp_tool_called').at(-1)!.properties).toEqual(
      expect.objectContaining({ mcp_session_source: 'started_by_call', mcp_client_name: 'kiro' }),
    );
  });

  it('falls back to the domain D1 holds for the cloud id, then to unknown', async () => {
    const events = captureEvents();
    const known = await trackedEnv({ clientDomain: 'acme.atlassian.net', appIds: LITE_APP });
    await send(known, await tokenFor(known.store), 'tools/call', { name: 'read_diagram', arguments: { cloudId: SITE, contentId: 'cc-1' } });
    expect(events[0].properties).toEqual(expect.objectContaining({ cloud_id: SITE, client_domain: 'acme', app_variant: 'lite' }));

    clearSiteFactsCache();
    const unknown = await trackedEnv(null);
    await send(unknown, await tokenFor(unknown.store), 'tools/call', { name: 'read_diagram', arguments: { cloudId: SITE, contentId: 'cc-1' } });
    expect(events.filter((e) => e.event === 'agent_link_mcp_tool_called')[1].properties).toEqual(expect.objectContaining({ client_domain: 'unknown', app_variant: 'unknown' }));
  });

  it('attributes a call that names no site to the grant’s only site', async () => {
    const events = captureEvents();
    const env = await trackedEnv({ clientDomain: 'one', appIds: `${LITE_APP},ari:cloud:ecosystem::app/${FULL_APP}` });
    await send(env, await tokenFor(env.store), 'tools/call', { name: 'list_sites', arguments: {} });
    expect(events[0].properties).toEqual(expect.objectContaining({ cloud_id: 'cloud-1', client_domain: 'one', app_variant: 'multiple' }));
  });

  it('reports only the six outcome values, with an error code on every failure', async () => {
    const events = captureEvents();
    const env = await trackedEnv();
    const token = await tokenFor(env.store);
    await send(env, token, 'tools/call', { name: 'list_sites', arguments: {} });
    await send(env, token, 'tools/call', { name: 'read_diagram', arguments: { cloudId: 'cloud-1' } });
    await send(env, token, 'tools/call', { name: 'read_diagram', arguments: { cloudId: 'not-mine', contentId: 'cc-1' } });
    await send(env, token, 'tools/call', { name: 'delete_everything', arguments: {} });
    const readOnly = await tokenFor(env.store, 'diagram.read');
    await send(env, readOnly, 'tools/call', { name: 'update_diagram', arguments: { cloudId: 'cloud-1', contentId: 'cc-1', dsl: 'x' } });
    const calls = events.filter((e) => e.event === 'agent_link_mcp_tool_called').map((e) => e.properties);
    expect(calls.map((p) => [p.mcp_tool_outcome, p.error_code])).toEqual([
      ['success', undefined],
      ['invalid_input', 'bad_params'],
      ['tool_error', 'unknown_site'],
      ['unknown_tool', 'unknown_tool'],
      ['tool_error', 'scope_denied'],
    ]);
    for (const p of calls) expect(MCP_TOOL_OUTCOMES).toContain(p.mcp_tool_outcome);
  });

  it('maps a gateway timeout upstream to the timeout outcome', () => {
    expect(outcomeOfToolError(new HeadlessToolError('slow', 'upstream', { status: 504 }))).toBe('timeout');
    expect(outcomeOfToolError(new HeadlessToolError('down', 'upstream', { status: 503 }))).toBe('tool_error');
    expect(outcomeOfToolError(new HeadlessToolError('bad', 'bad_params'))).toBe('invalid_input');
  });

  describe('internal_probe', () => {
    const KEY = 'k'.repeat(40);
    // initialize then tools/call, as a release-verify client would send them.
    async function probe(serverKey: string | undefined, headers: Record<string, string> = {}, name = 'claude-code') {
      const events = captureEvents();
      const env = await trackedEnv();
      if (serverKey) (env.env as Record<string, unknown>).MCP_INTERNAL_PROBE_KEY = serverKey;
      const token = await tokenFor(env.store);
      const init = await send(env, token, 'initialize', { clientInfo: { name, version: '1' } }, headers);
      const session = init.headers.get('Mcp-Session-Id') ?? '';
      await send(env, token, 'tools/call', { name: 'list_sites', arguments: {} }, { ...headers, 'Mcp-Session-Id': session });
      expect(events.map((e) => e.event)).toEqual(['agent_link_mcp_initialized', 'agent_link_mcp_tool_called']);
      return events.map((e) => e.properties.internal_probe_source ?? e.properties.internal_probe);
    }

    it('is true, by key, when the probe header carries the server key', async () => {
      expect(await probe(KEY, { 'x-zenuml-internal-probe': KEY })).toEqual(['key', 'key']);
    });

    it('is true, by name, for our own client without the key', async () => {
      expect(await probe(KEY, {}, 'release-verify')).toEqual(['client_name', 'client_name']);
    });

    it('is false for any other client', async () => {
      expect(await probe(KEY)).toEqual([false, false]);
      expect(await probe(KEY, {}, 'release-verify-2')).toEqual([false, false]);
    });

    it('marks the write event and the call of our own client, from the session or _meta', async () => {
      const args = { cloudId: SITE, contentId: 'cc-1', dsl: 'A->B: hi' };
      const _meta = { 'io.modelcontextprotocol/clientInfo': { name: 'release-verify', version: '1' } };
      const session = mintSessionId({ name: 'release-verify', version: '1' });
      for (const [params, headers, expected] of [
        [{}, {}, false],
        [{ _meta }, {}, 'client_name'],
        [{}, { 'Mcp-Session-Id': session }, 'client_name'],
      ] as const) {
        const events = captureEvents();
        const env = await trackedEnv({ clientDomain: 'acme', appIds: LITE_APP });
        await send(env, await tokenFor(env.store), 'tools/call', { name: 'update_diagram', arguments: args, ...params }, headers);
        const seen = events.filter((e) => ['agent_link_diagram_updated', 'agent_link_mcp_tool_called'].includes(e.event));
        expect(seen).toHaveLength(2);
        expect(seen.map((e) => e.properties.internal_probe_source ?? e.properties.internal_probe)).toEqual([expected, expected]);
      }
    });

    it('is false for a wrong key', async () => {
      expect(await probe(KEY, { 'x-zenuml-internal-probe': 'smoke' })).toEqual([false, false]);
    });

    it('is false when the server has no key, whatever is sent', async () => {
      expect(await probe(undefined, { 'x-zenuml-internal-probe': KEY })).toEqual([false, false]);
    });
  });

  it('never sends diagram source, tokens, emails or addresses', async () => {
    const events = captureEvents();
    const env = await trackedEnv({ clientDomain: 'acme', appIds: LITE_APP });
    const token = await tokenFor(env.store);
    const dsl = 'Alice->Bob: secret-diagram-text';
    await send(env, token, 'initialize', { clientInfo: { name: 'c', version: '1' } }, { 'CF-Connecting-IP': '203.0.113.9' });
    await send(env, token, 'tools/call', { name: 'update_diagram', arguments: { cloudId: SITE, contentId: 'cc-1', dsl, title: 'me@example.com' } }, { 'CF-Connecting-IP': '203.0.113.9' });
    const sent = JSON.stringify(events);
    expect(events.length).toBeGreaterThan(1);
    for (const secret of ['secret-diagram-text', token, 'at-1', 'rt-1', 'me@example.com', '203.0.113.9']) {
      expect(sent).not.toContain(secret);
    }
  });
});
