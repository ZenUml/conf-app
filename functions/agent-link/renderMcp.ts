// The public half of the MCP surface: POST /mcp (functions/mcp/index.ts), also
// served at its original path /mcp/render (functions/mcp/render.ts).
//
// /agent-link/mcp reads and writes diagrams in Confluence, so every call there
// needs a token tied to an Atlassian account (headless OAuth, or the relay's
// session token). This endpoint does not touch Confluence at all. It takes a
// diagram's source from the agent and hands it back for the MCP Apps view
// (mcpApps.ts) to draw, so anyone can add it as a connector without an
// Atlassian site, an account, or a sign-in.
//
// WHY A SEPARATE ENDPOINT AND NOT AN ANONYMOUS TOOL ON /agent-link/mcp. A
// token-less request to /agent-link/mcp has to be answered 401 with the
// RFC 9728 challenge: that is what starts the OAuth flow in a host that has
// never connected. Answering `initialize` without a token there would make
// every host skip sign-in and then fail on the first Confluence tool.
//
// No diagram is stored. The only writes are a per-address call counter in D1
// (renderRateLimit.ts) and a daily count of events sent without a session
// (countUntracked below), and the only outbound calls are fetching our own
// built view and Mixpanel. The diagram is drawn in the host's frame, by the
// same view the headless tools use, PlantUML included: no diagram source
// reaches a third party, and a diagram the engine cannot draw shows an error
// rather than falling back to plantuml.com as the Confluence macro does.
//
// What the server adds over a plain echo is the parse check (parseDsl.ts): the
// agent gets ZenUML and Mermaid errors with line and column, and a structural
// check for PlantUML and OpenAPI, instead of a picture that silently failed.
// For ZenUML it also names known mistakes (zenumlDslGuide.ts): `warnings` on a
// source that parsed but draws the wrong diagram, and `hints` that put a
// specific fix before the parser's errors on one that did not.

import {
  INSTRUCTIONS,
  RENDER_TOOL,
  chainSummaryFor,
  issueCodes,
  RenderParamsError,
  renderDiagram,
  withChain,
  type RenderResult,
} from './renderTool';
import { getGuideByUri, listGuideResources } from './dslGuides';
import {
  DIAGRAM_VIEW_URI,
  readUiResource,
  uiCapability,
  uiMeta,
  uiResourceList,
} from './oauth/mcpApps';
import { clientDeclaresUi, negotiateProtocolVersion, withTimeout } from './mcpProtocol';
import { checkRenderRate, RENDER_LIMIT, RENDER_WINDOW_SECONDS, type RateEnv } from './renderRateLimit';
import { mixpanelImportServiceEvents, type MixpanelPropertyValue } from '../service/mixpanelService';
// The same version /mcp/health reports: workers/render-mcp/build.mjs writes this
// package.json version into build-info.json.
import {
  MCP_SERVER_VERSION as RENDER_SERVER_VERSION,
  SESSION_HEADER,
  clientInfoFromMeta,
  clientInfoFromSessionId,
  clientInfoOf,
  countryOf,
  hashSessionId,
  internalProbeProps,
  isKnownBot,
  isTimeout,
  mintSessionId,
  sessionIdOf,
  type InternalProbeEnv,
  type McpToolOutcome,
} from './mcpAnalytics';
import uuidv4 from '../utils/uuid';
import { json } from '../OkResponse';

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': `Content-Type, Authorization, Mcp-Protocol-Version, ${SESSION_HEADER}`,
  'Access-Control-Expose-Headers': SESSION_HEADER,
};
export const JSON_HEADERS = { ...CORS, 'Content-Type': 'application/json' };

export {
  MAX_SOURCE_CHARS,
  RENDER_TOOL,
  RENDER_TYPES,
  renderDiagram,
  type RenderResult,
  type RenderType,
} from './renderTool';

const RPC_PARSE_ERROR = -32700;
const RPC_INVALID_REQUEST = -32600;
const RPC_METHOD_NOT_FOUND = -32601;
const RPC_INVALID_PARAMS = -32602;
const RPC_TOOL_ERROR = -32003;

type JsonRpcId = string | number | null;

export interface RenderEnv extends RateEnv, InternalProbeEnv {
  MIXPANEL_TOKEN?: string;
}

export interface RenderMcpDeps {
  /** Injected so tests need no network; used only to fetch our own view. */
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  nowMs?: () => number;
  /** The Pages context's waitUntil; without it (tests) analytics is awaited. */
  waitUntil?: (work: Promise<unknown>) => void;
}

function rpcResult(id: JsonRpcId, value: unknown, headers: Record<string, string> = {}): Response {
  return json({ jsonrpc: '2.0', id, result: value }, { status: 200, headers: { ...JSON_HEADERS, ...headers } });
}

export function rpcError(status: number, id: JsonRpcId, code: number, message: string, data?: unknown): Response {
  const body: Record<string, unknown> = { code, message };
  if (data !== undefined) body.data = data;
  return json({ jsonrpc: '2.0', id, error: body }, { status, headers: JSON_HEADERS });
}

/** render_issues / render_warnings_returned, for ZenUML sources only. */
function zenumlIssueProps(r: RenderResult): Record<string, MixpanelPropertyValue> {
  if (r.diagramType !== 'sequence') return {};
  const codes = issueCodes(r);
  return {
    render_warnings_returned: Boolean(r.warnings?.length),
    render_fix_suggested: Boolean(r.suggestedSource),
    ...(codes.length ? { render_issues: codes } : {}),
  };
}

type RenderEventName = 'agent_link_mcp_initialized' | 'agent_link_mcp_tool_called' | 'agent_link_app_view_requested' | 'agent_link_app_view_failed';

/**
 * Count an event that could not be sent because the request carried no
 * session id of ours (a client that skipped `initialize` or drops the header).
 * One row per UTC day and event in McpRenderUntracked, so the gap is
 * measurable instead of hidden under a shared constant distinct_id. Our own
 * calls are counted under `<event>:internal`, so a query on the event's name
 * reads everyone else's; the two rows together are the total.
 */
async function countUntracked(env: RenderEnv, event: RenderEventName, internal: boolean, nowMs: number): Promise<void> {
  if (!env.DB) return;
  try {
    await env.DB.prepare(
      `INSERT INTO McpRenderUntracked (day, event, count) VALUES (?1, ?2, 1)
       ON CONFLICT(day, event) DO UPDATE SET count = count + 1`,
    ).bind(new Date(nowMs).toISOString().slice(0, 10), internal ? `${event}:internal` : event).run();
  } catch (e) {
    console.warn('[render-mcp] untracked counter failed', { reason: e instanceof Error ? e.name : 'unknown_error' });
  }
}

/**
 * One event, filed under `render:<mcp_session_id>`. There is no user on this
 * path, so the session is the distinct id; without one the event is counted,
 * not sent. Import, not track: no Mixpanel profile per session.
 */
async function track(
  env: RenderEnv,
  sessionId: string | undefined,
  nowMs: number,
  event: RenderEventName,
  props: Record<string, MixpanelPropertyValue>,
): Promise<void> {
  if (!sessionId) return countUntracked(env, event, props.internal_probe === true, nowMs);
  if (!env.MIXPANEL_TOKEN) return;
  const session = await hashSessionId(sessionId);
  const client = clientInfoFromSessionId(sessionId);
  await withTimeout(
    mixpanelImportServiceEvents(
      [{
        event,
        distinctId: `render:${session}`,
        insertId: uuidv4(),
        time: Math.floor(nowMs / 1000),
        properties: {
          feature_area: 'agent_link',
          surface: 'mcp',
          mcp_mode: 'render',
          product_type: 'render-mcp',
          mcp_session_id: session,
          mcp_client_name: client?.name ?? 'unknown',
          mcp_client_version: client?.version ?? 'unknown',
          server_version: RENDER_SERVER_VERSION,
          ...props,
        },
      }],
      env.MIXPANEL_TOKEN,
      { runtime: env },
    ),
  );
}

/**
 * The channels that publish this endpoint, each with its own `?via=` tag
 * (AgentLinkMcpChannel in src/utils/analytics/catalog.ts). The raw value is
 * client-controlled text, so anything else is recorded as `other`, never as sent.
 */
const MCP_CHANNELS = new Set(['docs', 'plugin-claude', 'plugin-openai', 'claude-dir', 'chatgpt-dir', 'readme', 'internal']);

/** Which published URL this request came through: its `via` query parameter. */
export function mcpChannelOf(requestUrl: string): string {
  const via = new URL(requestUrl).searchParams.get('via');
  if (via === null || via === '') return 'none';
  return MCP_CHANNELS.has(via) ? via : 'other';
}

/** Handle one JSON-RPC request. No credential is read or required. */
export async function handleRenderRpc(
  request: Request,
  env: RenderEnv,
  body: { id?: JsonRpcId; method?: string; params?: unknown },
  deps: RenderMcpDeps = {},
): Promise<Response> {
  // Our own checks are known by the probe key or a client name only we send:
  // this path has no user or site that could say so. `?via=internal` stays a
  // channel. All of it labels events; nothing below may branch on it.
  const channel = mcpChannelOf(request.url);
  const now = deps.nowMs ?? Date.now;
  let sessionId = sessionIdOf(request);
  const trackEvent = (event: RenderEventName, props: Record<string, MixpanelPropertyValue>) =>
    track(env, sessionId, now(), event, {
      ...internalProbeProps(request, env, clientInfoFromSessionId(sessionId), clientInfoFromMeta(body.params)),
      mcp_channel: channel,
      country: countryOf(request),
      // A scanner's own initialize names it, so later calls in its session do too.
      is_bot: isKnownBot(request, clientInfoFromSessionId(sessionId)),
      ...props,
    });
  const id = body.id ?? null;
  const origin = new URL(request.url).origin;
  const fetchImpl = deps.fetchImpl ?? ((url: string, init?: RequestInit) => fetch(url, init));
  const defer = async (work: Promise<void>): Promise<void> => {
    const bounded = work.catch(() => undefined);
    if (deps.waitUntil) deps.waitUntil(bounded);
    else await bounded;
  };

  if (body.method?.startsWith('notifications/')) {
    return new Response(null, { status: 202, headers: CORS });
  }

  switch (body.method) {
    case 'initialize': {
      const negotiated = negotiateProtocolVersion(
        (body.params as { protocolVersion?: unknown } | undefined)?.protocolVersion,
      );
      // Every initialize starts a session, so this event is one per session.
      sessionId = mintSessionId(clientInfoOf(body.params));
      await defer(
        trackEvent('agent_link_mcp_initialized', {
          client_declares_ui: clientDeclaresUi(body.params),
          protocol_version: negotiated,
        }),
      );
      return rpcResult(id, {
        protocolVersion: negotiated,
        capabilities: { tools: {}, resources: {}, extensions: uiCapability() },
        serverInfo: { name: 'zenuml-render', version: RENDER_SERVER_VERSION },
        instructions: INSTRUCTIONS,
      }, { [SESSION_HEADER]: sessionId });
    }

    case 'ping':
      return rpcResult(id, {});

    case 'tools/list':
      return rpcResult(id, { tools: [{ ...RENDER_TOOL, _meta: uiMeta(origin) }] });

    case 'resources/list':
      return rpcResult(id, { resources: [...uiResourceList(origin), ...listGuideResources('render')] });

    case 'resources/read': {
      const uri = (body.params as { uri?: unknown } | undefined)?.uri;
      if (uri === DIAGRAM_VIEW_URI) {
        const read = await readUiResource(uri, origin, (u) => fetchImpl(u));
        await defer(
          trackEvent(read.ok ? 'agent_link_app_view_requested' : 'agent_link_app_view_failed', {
            ...(read.ok ? {} : { reason: read.reason, ...(read.detail ? { reason_detail: read.detail.slice(0, 120) } : {}) }),
          }),
        );
        // A JSON-RPC error inside a 200, as headlessMcp.ts explains: Cloudflare
        // replaces a 502 body from a Pages Function with its own page.
        if (!read.ok) return rpcError(200, id, RPC_TOOL_ERROR, read.reason, { reason: read.reason, detail: read.detail });
        return rpcResult(id, { contents: read.contents });
      }
      const guide = typeof uri === 'string' ? getGuideByUri(uri, 'render') : undefined;
      if (!guide) return rpcError(400, id, RPC_INVALID_PARAMS, `Unknown resource: ${typeof uri === 'string' ? uri.slice(0, 120) : '(none)'}`);
      return rpcResult(id, { contents: [{ uri: guide.uri, mimeType: 'text/markdown', text: guide.text }] });
    }

    case 'tools/call': {
      const params = (body.params ?? {}) as { name?: unknown; arguments?: unknown };
      if (typeof params.name !== 'string') return rpcError(400, id, RPC_INVALID_PARAMS, 'params.name is required');
      const startedMs = now();
      const trackCall = (outcome: McpToolOutcome, extra: Record<string, MixpanelPropertyValue> = {}) =>
        defer(
          trackEvent('agent_link_mcp_tool_called', {
            mcp_tool: outcome === 'unknown_tool' ? 'unknown' : params.name,
            mcp_tool_outcome: outcome,
            duration_ms: Math.max(0, now() - startedMs),
            ...extra,
          }),
        );
      if (params.name !== RENDER_TOOL.name) {
        await trackCall('unknown_tool', { error_code: 'unknown_tool' });
        return rpcError(200, id, RPC_METHOD_NOT_FOUND, `Unknown tool: ${params.name.slice(0, 64)}`);
      }
      // Counted before parsing, because parsing is the cost the limit exists
      // to bound. Only tools/call is counted: a handshake costs nothing to
      // speak of, and a host makes several per conversation.
      const rate = await checkRenderRate(env, request.headers.get('CF-Connecting-IP'), now());
      if (!rate.allowed) {
        await trackCall('rate_limited', { error_code: 'rate_limited' });
        // A tool result the model can read and relay, not an HTTP 429, which
        // MCP clients surface as a broken connection rather than a message.
        return rpcResult(id, {
          content: [{
            type: 'text',
            text: `Rate limit reached: at most ${RENDER_LIMIT} renders per ${RENDER_WINDOW_SECONDS} seconds from one address. Try again in ${rate.retryAfterSeconds} seconds.`,
          }],
          isError: true,
          _meta: { retryAfterSeconds: rate.retryAfterSeconds },
        });
      }
      const rateUnavailable = 'unavailable' in rate ? { reason: 'rate_limit_unavailable' } : {};
      try {
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        const { result: value, chain } = await withChain(await renderDiagram(args), args.revision);
        await trackCall('success', {
          macro_type: value.diagramType,
          render_validation: value.unvalidated ? 'unvalidated' : value.valid ? 'valid' : 'invalid',
          render_type_source: value.detected ? 'detected' : 'given',
          ...zenumlIssueProps(value),
          render_attempt: value.attempt,
          render_revision_state: chain.revisionState,
          ...(chain.fixApplied !== undefined ? { render_fix_applied: chain.fixApplied } : {}),
          // Import rejects an empty list.
          render_next_actions: value.nextActions?.length ? value.nextActions.map((a) => a.action) : undefined,
          ...rateUnavailable,
        });
        // The view reads structuredContent (extractDiagram in
        // src/mcp-app-view.ts matches `diagramType` + `source`); the model
        // reads the text, which is a summary rather than its own source back.
        return rpcResult(id, {
          content: [{ type: 'text', text: chainSummaryFor(value, chain) }],
          structuredContent: value,
        });
      } catch (e) {
        if (e instanceof RenderParamsError) {
          await trackCall('invalid_input', { error_code: e.code, reason: e.code });
          // A tool-level error the model sees and can correct, per the MCP
          // spec, rather than a protocol error a client may just print.
          return rpcResult(id, { content: [{ type: 'text', text: e.message }], isError: true });
        }
        await trackCall(isTimeout(e) ? 'timeout' : 'tool_error', { error_code: isTimeout(e) ? 'timeout' : 'internal_error' });
        throw e;
      }
    }

    default:
      return rpcError(400, id, RPC_INVALID_REQUEST, `Unknown method: ${body.method ?? '(none)'}`);
  }
}

/** Parse the body and dispatch; split from the route so tests can call it directly. */
export async function handleRenderRequest(
  request: Request,
  env: RenderEnv,
  deps: RenderMcpDeps = {},
): Promise<Response> {
  let body: { id?: JsonRpcId; method?: string; params?: unknown };
  try {
    body = await request.json();
  } catch {
    return rpcError(400, null, RPC_PARSE_ERROR, 'Parse error: invalid JSON body');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.method !== 'string') {
    return rpcError(400, (body as { id?: JsonRpcId } | null)?.id ?? null, RPC_INVALID_REQUEST, 'Invalid Request: missing "method"');
  }
  return handleRenderRpc(request, env, body, deps);
}
