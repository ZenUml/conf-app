import { captureWrite, type PilotEnv } from '../../service/analyticsPilot';
// The headless half of POST /agent-link/mcp: same endpoint, same JSON-RPC
// envelope, different credential and a different tool surface.
//
// MODE SELECTION (design §11 Phase 5). The relay's session tokens are minted
// in one shape — `CL-XXXX-XXXX` (sessionToken.ts `mintToken`) — and ours are
// 43-character random handles, so the two can be told apart without a lookup
// and without either path having to fail first. A token that is neither is
// treated as headless, because that is the mode whose 401 carries the
// discovery challenge: an unknown credential should teach the client how to
// get a real one, not just refuse it.
import { isUuid } from '../../utils/ids';

import {
  authenticateHeadless,
  challengeFor,
  hasScope,
  type HeadlessAuthFailure,
} from './headlessAuth';
import {
  callHeadlessTool,
  HEADLESS_TOOLS,
  HeadlessToolError,
  writeSizeOf,
  type HeadlessContext,
} from './headlessTools';
import { loadAppConfig, loadGrantStore, OAuthConfigError, type OAuthEnv } from './appConfig';
import { readUiResource, uiCapability, uiResourceList, withUiMeta } from './mcpApps';
import type { GateEnv } from './headlessGate';
import { recordWrite, writeQuotaProps, type WriteQuotaSnapshot } from './writeQuota';
import { loadGrant, type GrantEvent } from './tokenStore';
import { mixpanelTrack } from '../../service/mixpanelService';
import { contentIdHash, guardrailErrorKindOf, mermaidDslKindOf } from '../guardTelemetry';
import { loadClient, type McpTokenRecord } from './asStore';
import type { GrantStore } from './tokenStore';
import { createRefreshLedger } from './refreshLedger';
import { issuerFor } from './asMetadata';
import { json } from '../../OkResponse';
import { clientDeclaresUi, negotiateProtocolVersion, withTimeout } from '../mcpProtocol';
import {
  MCP_SERVER_VERSION,
  SESSION_HEADER,
  clientInfoFromMeta,
  clientInfoFromSessionId,
  clientInfoOf,
  countryOf,
  hashSessionId,
  internalProbeProps,
  isTimeout,
  sessionIdOf,
  type InternalProbeEnv,
  type InternalProbeProps,
  type McpClientInfo,
  type McpToolOutcome,
} from '../mcpAnalytics';
import { lastViewedSiteOf, siteFactsFor } from './siteFacts';
import { claimSiteReport, lastSiteOf, noteSite, openSession, sessionForCall } from './headlessSession';
import { isAccessTokenUsable, listAccessibleSites, type FetchLike } from './atlassianClient';
// Retain the existing module API for authenticated clients and tests.
export { clientDeclaresUi, negotiateProtocolVersion, withTimeout } from '../mcpProtocol';

/**
 * The tools that change something in Confluence, and so need diagram.write.
 *
 * Derived from each tool's own `readOnlyHint` rather than listed by name: the
 * first version was an || of two names and silently left new write tools on
 * the read scope when the page tools landed. Every descriptor must carry
 * annotations, so a new tool cannot reach this set by omission, and the scope
 * check can never disagree with what the tool tells the host about itself.
 */
const WRITE_TOOLS = new Set(HEADLESS_TOOLS.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name));

/** The relay's own token shape. Anything else is ours to answer. */
const RELAY_TOKEN_RE = /^CL-[A-Z0-9]{4}-[A-Z0-9]{4}$/i;

export function looksLikeRelayToken(token: string | null | undefined): boolean {
  return !!token && RELAY_TOKEN_RE.test(token.trim());
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': `Content-Type, Authorization, ${SESSION_HEADER}`,
  'Access-Control-Expose-Headers': SESSION_HEADER,
};
const JSON_HEADERS = { ...CORS, 'Content-Type': 'application/json' };

const RPC_METHOD_NOT_FOUND = -32601;
const RPC_INVALID_PARAMS = -32602;
const RPC_AUTH_ERROR = -32001;
const RPC_TOOL_ERROR = -32003;

type JsonRpcId = string | number | null;

function result(id: JsonRpcId, value: unknown, headers: Record<string, string> = {}): Response {
  return json({ jsonrpc: '2.0', id, result: value }, {
    status: 200,
    headers: { ...JSON_HEADERS, ...headers },
  });
}

function error(status: number, id: JsonRpcId, code: number, message: string, extra?: { headers?: Record<string, string>; data?: unknown }): Response {
  const body: Record<string, unknown> = { code, message };
  if (extra?.data !== undefined) body.data = extra.data;
  return json({ jsonrpc: '2.0', id, error: body }, {
    status,
    headers: { ...JSON_HEADERS, ...(extra?.headers ?? {}) },
  });
}

function authMessage(reason: HeadlessAuthFailure): string {
  switch (reason) {
    case 'missing':
      return 'Authorization required. Authorize this agent with ZenUML, then retry.';
    case 'wrong_audience':
      return 'This token was issued for a different ZenUML server.';
    default:
      return 'The access token is unknown or has expired. Authorize again.';
  }
}

export interface HeadlessEnv extends PilotEnv, OAuthEnv, GateEnv, InternalProbeEnv {
  MIXPANEL_TOKEN?: string;
  /**
   * PRODUCTION, STAGING or DEVELOPMENT (wrangler-*.toml). Staging sends to the
   * production Mixpanel project, and a headless event with no site has no
   * domain to filter it by: 30 of the 2026-12-07/08 initializes counted as
   * customers' were two people on conf-stg-lite. Rides `environment_type`.
   */
  EXPECTED_FORGE_ENVIRONMENT_TYPE?: string;
  /** The shadow write quota's config (writeQuota.ts). */
  KV_FEATURE_FLAGS?: { get(key: string): Promise<string | null> };
}

/**
 * Emit the write events (design §10).
 *
 * The one that matters is `paywall_gate` on a create: it says whether the
 * space was paid, under the Lite limit, over it ('over_limit' — allowed, since
 * the limit no longer blocks), or uncounted ('count_unknown'). Nothing else
 * answers that — the frontend's gate never runs on this path, so its own
 * paywall_gate_evaluated is silent here.
 *
 * Analytics never fails a write and never delays one: the tool has already
 * succeeded by the time this runs, so a slow or unreachable Mixpanel must not
 * hold the response — or, worse, time the request out and make an agent retry
 * a diagram it already created. The call is therefore bounded and its result
 * is not awaited by the caller.
 */
/** Which event each write tool reports under. Absent = not a write, so nothing is emitted. */
const WRITE_EVENT_BY_TOOL: Record<string, string | undefined> = {
  create_diagram: 'agent_link_diagram_created',
  update_diagram: 'agent_link_diagram_updated',
  create_page: 'agent_link_page_created',
  update_page: 'agent_link_page_updated',
};

async function trackWrite(
  env: HeadlessEnv,
  tool: string,
  userId: string,
  cloudId: string | undefined,
  value: unknown,
  clientDomain: string | undefined,
  macroType: string | undefined,
  probe: InternalProbeProps,
  guard: GuardrailDetail = {},
  quota?: WriteQuotaSnapshot,
): Promise<void> {
  if (!env.MIXPANEL_TOKEN) return;
  const out = (value ?? {}) as { result?: unknown; gate?: unknown; titleChanged?: unknown };
  const event = WRITE_EVENT_BY_TOOL[tool];
  if (!event) return;
  try {
    await withTimeout(mixpanelTrack(
      {
        event,
        user_account_id: userId,
        feature_area: 'agent_link',
        surface: 'backend',
        product_type: HEADLESS_PRODUCT_TYPE,
        ...probe,
        cloud_id: cloudId,
        client_domain: clientDomain,
        macro_type: macroType,
        result: typeof out.result === 'string' ? out.result : undefined,
        paywall_gate: typeof out.gate === 'string' ? out.gate : undefined,
        // update_diagram only: did the call rename the diagram (#789)?
        title_changed: typeof out.titleChanged === 'boolean' ? out.titleChanged : undefined,
        // Updates: how the saved source compares with the one it replaced.
        input_source_length: guard.inputLen,
        output_source_length: guard.outputLen,
        guardrail_kept_pct: guard.keptPct,
        guardrail_overridden: guard.overridden,
        custom_content_id_hash: guard.contentIdHash,
        // Shadow write quota (writeQuota.ts): measured, never enforced.
        ...writeQuotaProps(quota),
      },
      env.MIXPANEL_TOKEN,
      env,
    ));
  } catch {
    // analytics must never fail a write that already happened
  }
}

/**
 * `product_type` of every headless event. One endpoint serves all four
 * variants, so the variant is not the product here; the site's own variant
 * rides `app_variant` (siteFacts.ts).
 */
const HEADLESS_PRODUCT_TYPE = 'agent-link-mcp';

/**
 * Which site a new session is for, so `_initialized` carries `app_variant` and
 * `client_domain` like the tool calls (spec §4.2). An initialize names no site,
 * so in order: the site this user's latest call targeted; the grant's sites
 * when there is exactly one, read with the stored access token only if it is
 * still valid (Atlassian's lasts an hour, so after a night it never is); the
 * site the user last viewed one of our diagrams on. Never a token refresh: that
 * rotates the user's grant, and analytics must not. `source` rides
 * `mcp_site_source`.
 */
async function initializeSite(
  env: HeadlessEnv,
  store: GrantStore,
  secret: string,
  userId: string,
  fetchImpl: FetchLike,
  nowMs: number,
): Promise<InitializeSite> {
  const last = await lastSiteOf(env.DB as never, userId);
  if (last) return { cloudId: last, source: 'last_call' };
  try {
    const grant = await loadGrant(store, secret, userId);
    if (grant && isAccessTokenUsable(grant, nowMs)) {
      const sites = await listAccessibleSites(fetchImpl, grant.accessToken);
      if (sites.ok && sites.sites.length === 1) return { cloudId: sites.sites[0].cloudId, url: sites.sites[0].url, source: 'grant' };
    }
  } catch {
    // fall through to the viewer record
  }
  const viewed = await lastViewedSiteOf(env.DB as never, userId);
  return viewed ? { cloudId: viewed, source: 'diagram_viewer' } : { source: 'none' };
}

type McpSiteSource = 'last_call' | 'grant' | 'diagram_viewer' | 'none';

interface InitializeSite {
  cloudId?: string;
  url?: string;
  source: McpSiteSource;
}

/** `environment_type` of every headless MCP event. */
function environmentOf(env: HeadlessEnv): string {
  return env.EXPECTED_FORGE_ENVIRONMENT_TYPE || 'unknown';
}

/**
 * Record the handshake. This is a diagnostic, not a gate: we still attach
 * `_meta.ui` whether or not the client advertised the extension, because a host
 * that does not understand it ignores it.
 */
async function trackInitialize(
  env: HeadlessEnv,
  request: Request,
  userId: string,
  clientId: string,
  params: unknown,
  negotiated: string,
  sessionId: string,
  site: () => Promise<InitializeSite>,
): Promise<void> {
  if (!env.MIXPANEL_TOKEN) return;
  const info = clientInfoOf(params);
  try {
    const { cloudId, url, source } = await site();
    const facts = await siteFactsFor(env.DB as never, cloudId, url);
    // A session whose site is named here gets no _session_site_resolved later.
    if (cloudId) await claimSiteReport(env.DB as never, userId, sessionId);
    await withTimeout(mixpanelTrack(
      {
        event: 'agent_link_mcp_initialized',
        user_account_id: userId,
        feature_area: 'agent_link',
        surface: 'mcp',
        mcp_mode: 'headless',
        product_type: HEADLESS_PRODUCT_TYPE,
        app_variant: facts.appVariant,
        cloud_id: cloudId,
        client_domain: facts.clientDomain ?? 'unknown',
        mcp_site_source: source,
        environment_type: environmentOf(env),
        client_declares_ui: clientDeclaresUi(params),
        protocol_version: negotiated,
        mcp_client_name: info.name,
        mcp_client_version: info.version,
        mcp_session_id: await hashSessionId(sessionId),
        server_version: MCP_SERVER_VERSION,
        ...internalProbeProps(request, env, info),
        country: countryOf(request),
        // The key the view events carry too, so a handshake and the view fetch
        // it led to (or did not) can be joined per host.
        oauth_client_id: clientId,
      },
      env.MIXPANEL_TOKEN,
      env,
    ));
  } catch {
    // never fail a handshake for a metric
  }
}

/** Long enough to name the cause, short enough that an event never carries a page of text. */
const VIEW_DETAIL_MAX = 120;

/**
 * Which registered OAuth client — which host — this token was issued to.
 *
 * `resources/read` carries no `clientInfo`: the endpoint is stateless, and
 * only `initialize` names the client. The token does know, though: every host
 * registers its own client through DCR, and the registration keeps the
 * `client_name` it sent. One KV read, made only on a view fetch, which is rare.
 * A failed lookup costs the name, never the event.
 */
async function clientNameFor(store: GrantStore, clientId: string): Promise<string> {
  try {
    const client = await loadClient(store, clientId);
    return typeof client?.clientName === 'string' && client.clientName ? client.clientName.slice(0, 80) : 'unknown';
  } catch {
    return 'unknown';
  }
}

async function trackViewRead(
  env: HeadlessEnv,
  store: GrantStore,
  token: McpTokenRecord,
  outcome: { ok: true } | { ok: false; reason: string; detail?: string },
  probe: InternalProbeProps,
): Promise<void> {
  if (!env.MIXPANEL_TOKEN) return;
  try {
    await withTimeout(mixpanelTrack(
      {
        event: outcome.ok ? 'agent_link_app_view_requested' : 'agent_link_app_view_failed',
        user_account_id: token.userId,
        feature_area: 'agent_link',
        surface: 'backend',
        product_type: HEADLESS_PRODUCT_TYPE,
        ...probe,
        // Which host asked. Without it the 2026-09-29 failures could only be
        // attributed by lining their hour up against git history.
        oauth_client_id: token.clientId,
        oauth_client_name: await clientNameFor(store, token.clientId),
        // `reason_detail` names the cause: the URI asked for on unknown_uri, the
        // guard's message or upstream status on fetch_failed. `reason` alone
        // said only which of two buckets, which left the 09-29 burst a guess.
        ...(outcome.ok
          ? {}
          : {
              reason: outcome.reason,
              ...(outcome.detail ? { reason_detail: outcome.detail.slice(0, VIEW_DETAIL_MAX) } : {}),
            }),
      },
      env.MIXPANEL_TOKEN,
      env,
    ));
  } catch {
    // never fail a view for a metric
  }
}

/**
 * The upstream grant's end of life. Without these a user's Atlassian
 * authorization can die (90 days idle, revoked at Atlassian, a rejected
 * rotation) and the only trace is their agent failing.
 */
async function trackGrantEvent(env: HeadlessEnv, userId: string, event: GrantEvent, probe: InternalProbeProps): Promise<void> {
  if (!env.MIXPANEL_TOKEN) return;
  await withTimeout(mixpanelTrack(
    {
      event: event.type === 'revoked' ? 'agent_link_oauth_revoked' : 'agent_link_oauth_refresh_failed',
      user_account_id: userId,
      feature_area: 'agent_link',
      surface: 'backend',
      product_type: HEADLESS_PRODUCT_TYPE,
      ...probe,
      // Closed vocabularies only: the GrantFailure code, or the revoke reason.
      reason: event.type === 'revoked' ? event.reason : event.failure,
    },
    env.MIXPANEL_TOKEN,
    env,
  ));
}

/**
 * A refusal is as informative as a success here: `guardrail_rejected` is the
 * write guard refusing a truncation, invisible if only successes are counted.
 */
async function trackWriteRefusal(
  env: HeadlessEnv,
  tool: string,
  userId: string,
  cloudId: string | undefined,
  failure: HeadlessToolError,
  clientDomain: string | undefined,
  args: unknown,
  probe: InternalProbeProps,
): Promise<void> {
  if (!env.MIXPANEL_TOKEN) return;
  const event = WRITE_EVENT_BY_TOOL[tool];
  if (!event) return;
  const guard = { ...guardrailDetailOf(failure, args), contentIdHash: await updatedContentIdHash(tool, args) };
  try {
    await withTimeout(mixpanelTrack(
      {
        event,
        user_account_id: userId,
        feature_area: 'agent_link',
        surface: 'backend',
        product_type: HEADLESS_PRODUCT_TYPE,
        ...probe,
        cloud_id: cloudId,
        client_domain: clientDomain,
        // The closed-vocabulary refusal code only — never the message, which
        // can quote a Confluence error.
        reason: failure.code,
        guardrail_rejected: failure.code === 'guardrail_rejected' || undefined,
        guardrail_reason: guardrailReasonOf(failure),
        macro_type: refusedMacroType(failure),
        input_source_length: guard.inputLen,
        output_source_length: guard.outputLen,
        guardrail_kept_pct: guard.keptPct,
        guardrail_error_kind: guard.errorKind,
        guardrail_error_hint: guard.errorHint,
        guardrail_dsl_kind: guard.dslKind,
        custom_content_id_hash: guard.contentIdHash,
      },
      env.MIXPANEL_TOKEN,
      env,
    ));
  } catch {
    // never fail the response on analytics
  }
}

/**
 * Why the write guard refused — AgentLinkGuardrailRejectReason. Parse errors and
 * suspected truncations want different fixes, and only the error's detail says
 * which. Anything unexpected is 'other', never the raw value.
 */
function guardrailReasonOf(failure: HeadlessToolError): 'parse_error' | 'data_loss' | 'other' | undefined {
  if (failure.code !== 'guardrail_rejected') return undefined;
  const reason = (failure.detail as { reason?: unknown } | undefined)?.reason;
  return reason === 'parse_error' || reason === 'data_loss' ? reason : 'other';
}

export interface GuardrailDetail {
  inputLen?: number;
  outputLen?: number;
  keptPct?: number;
  errorKind?: string;
  /** The known Mermaid mistake the parse error matched (mermaidParseErrors.ts). */
  errorHint?: string;
  dslKind?: string;
  /** A suspected truncation saved because the agent sent confirmLargeRemoval. */
  overridden?: boolean;
  /** update_diagram only: contentIdHash of the target diagram. */
  contentIdHash?: string;
}

/** The diagram an update_diagram call targets, hashed (guardTelemetry.ts contentIdHash). */
export function updatedContentIdHash(tool: string, args: unknown): Promise<string | undefined> {
  if (tool !== 'update_diagram') return Promise.resolve(undefined);
  const { cloudId, contentId } = (args ?? {}) as { cloudId?: unknown; contentId?: unknown };
  return contentIdHash(cloudId, contentId);
}

/** How an accepted update compared with what it replaced (headlessTools.ts writeSizeOf). */
export function acceptedWriteDetailOf(value: unknown): GuardrailDetail {
  const size = writeSizeOf(value);
  if (!size) return {};
  return {
    inputLen: size.input_len,
    outputLen: size.output_len,
    keptPct: size.kept_pct,
    overridden: size.overridden,
  };
}

/**
 * How the write guard refused, in enough detail to tell a false alarm from a
 * caught accident: the sizes and the share kept (data_loss), the class of the
 * first parse error (parse_error), and the Mermaid keyword the refused source
 * starts with. Numbers and closed vocabularies only — the parser message and
 * the source can quote a customer's diagram and never leave here.
 */
export function guardrailDetailOf(failure: HeadlessToolError, args: unknown): GuardrailDetail {
  if (failure.code !== 'guardrail_rejected') return {};
  const detail = (failure.detail ?? {}) as {
    reason?: unknown;
    input_len?: unknown;
    output_len?: unknown;
    kept_pct?: unknown;
    errors?: unknown;
    hint?: unknown;
  };
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const firstError = Array.isArray(detail.errors) ? (detail.errors[0] as { message?: unknown } | undefined) : undefined;
  const dsl = ((args ?? {}) as { dsl?: unknown }).dsl;
  return {
    inputLen: num(detail.input_len),
    outputLen: num(detail.output_len),
    keptPct: num(detail.kept_pct),
    errorKind: detail.reason === 'parse_error' ? guardrailErrorKindOf(firstError?.message) : undefined,
    errorHint: detail.reason === 'parse_error' && typeof detail.hint === 'string' ? detail.hint : undefined,
    dslKind: refusedMacroType(failure) === 'mermaid' && typeof dsl === 'string' ? mermaidDslKindOf(dsl) : undefined,
  };
}

const IDENTITY_FAILURES = new Set(['no_macro_on_site', 'no_extension_node', 'app_id_mismatch', 'probe_failed']);

/**
 * Where an 'upstream' failure happened, the HTTP status it got, and — for the
 * identity resolve — the resolver's refusal. 'upstream' alone is every
 * Confluence and Atlassian failure at once; four create_diagram calls on one
 * site (2026-10-23) could not be traced past it. Only closed vocabularies and a
 * number leave here, never the detail text, which can quote a Confluence error.
 */
export function upstreamFailureOf(failure: HeadlessToolError): {
  failureStep?: string;
  upstreamStatus?: number;
  identityFailure?: string;
} {
  if (failure.code !== 'upstream') return {};
  const status = (failure.detail as { status?: unknown } | null | undefined)?.status;
  return {
    failureStep: failure.step,
    upstreamStatus: typeof status === 'number' && Number.isInteger(status) ? status : undefined,
    identityFailure:
      failure.step === 'identity' && typeof failure.detail === 'string' && IDENTITY_FAILURES.has(failure.detail)
        ? failure.detail
        : undefined,
  };
}

/**
 * agent_link_identity_unresolved — declared in the catalog as the record of a
 * user hitting the identity wall, and until now never sent: the headless create
 * is the only caller that resolves an identity, and it has no macro to report
 * from.
 */
async function trackIdentityUnresolved(
  env: HeadlessEnv,
  tool: string,
  userId: string,
  cloudId: string | undefined,
  clientDomain: string | undefined,
  identityFailure: string,
  probe: InternalProbeProps,
): Promise<void> {
  if (!env.MIXPANEL_TOKEN) return;
  try {
    await withTimeout(mixpanelTrack(
      {
        event: 'agent_link_identity_unresolved',
        user_account_id: userId,
        feature_area: 'agent_link',
        surface: 'backend',
        product_type: HEADLESS_PRODUCT_TYPE,
        mcp_mode: 'headless',
        ...probe,
        mcp_tool: tool,
        cloud_id: cloudId,
        client_domain: clientDomain,
        reason: identityFailure,
      },
      env.MIXPANEL_TOKEN,
      env,
    ));
  } catch {
    // never fail the response on analytics
  }
}

/** The type of the diagram a guard refusal protected, so false alarms can be split by type. */
function refusedMacroType(failure: HeadlessToolError): string | undefined {
  if (failure.code !== 'guardrail_rejected') return undefined;
  const from = (failure.detail as { diagramType?: unknown } | undefined)?.diagramType;
  return typeof from === 'string' ? MACRO_TYPE_BY_DIAGRAM_TYPE[from.toLowerCase()] : undefined;
}

/**
 * The site's bare subdomain, the form `is_internal_client_domain` matches. A call
 * that names a site is attributed to that site, and only if the grant reaches
 * it. list_sites and get_status name none, so they are attributed only when the
 * grant reaches exactly one site: with several, there is no one site to name.
 */
export function siteOf(
  sites: readonly { cloudId: string; url: string }[],
  args: unknown,
): { cloudId: string; url: string } | undefined {
  const wanted = (args as { cloudId?: unknown } | null | undefined)?.cloudId;
  return typeof wanted === 'string' && wanted
    ? sites.find((s) => s.cloudId === wanted)
    : sites.length === 1
      ? sites[0]
      : undefined;
}

export function clientDomainOf(sites: readonly { cloudId: string; url: string }[], args: unknown): string | undefined {
  const site = siteOf(sites, args);
  if (!site) return undefined;
  try {
    return new URL(site.url).hostname.replace(/\.atlassian\.net$/i, '').slice(0, 80) || undefined;
  } catch {
    return undefined;
  }
}

/** How a HeadlessToolError maps onto the six `mcp_tool_outcome` values. */
export function outcomeOfToolError(failure: HeadlessToolError): McpToolOutcome {
  if (failure.code === 'bad_params') return 'invalid_input';
  const status = (failure.detail as { status?: unknown } | null | undefined)?.status;
  if (failure.code === 'upstream' && (status === 408 || status === 504)) return 'timeout';
  return 'tool_error';
}

/** Atlassian cloudIds are UUIDs; anything else is client free text and is dropped. */
function cloudIdOf(args: unknown): string | undefined {
  const value = ((args ?? {}) as { cloudId?: unknown }).cloudId;
  return isUuid(value) ? value : undefined;
}

/**
 * One event per authenticated tools/call, for every tool. The write events
 * above only see the four writes; reads, scope refusals and unexpected throws
 * are otherwise invisible on the headless path. Arguments and results are
 * never sent — only the tool's name, the site it targeted, how it ended, and
 * how long it took. `cloud_id` is what makes usage readable per customer: the
 * token says who, but only the call says which site.
 *
 * The call carries no `clientInfo`, so the host comes from the token's OAuth
 * registration. That KV read runs here, after the response when `waitUntil` is
 * available, so it never delays the tool.
 */
async function trackToolCall(
  env: HeadlessEnv,
  request: Request,
  store: GrantStore,
  token: McpTokenRecord,
  call: {
    tool: string;
    outcome: McpToolOutcome;
    errorCode?: string;
    reason?: string;
    durationMs: number;
    cloudId?: string;
    clientDomain?: string;
    macroType?: string;
    embeddedDiagramCount?: number;
    guardrailReason?: string;
    guardrail?: GuardrailDetail;
    failureStep?: string;
    upstreamStatus?: number;
    identityFailure?: string;
    /** The client this request named itself, for a call whose session names none. */
    metaClient?: McpClientInfo;
    /** When the call arrived; the session clock. */
    atMs: number;
  },
): Promise<void> {
  if (!env.MIXPANEL_TOKEN) return;
  const nowMs = call.atMs;
  const [clientName, site] = await Promise.all([
    clientNameFor(store, token.clientId),
    siteFactsFor(env.DB as never, call.cloudId, call.clientDomain),
  ]);
  const { sessionId, source } = await sessionForCall(
    env.DB as never, token.userId, token.clientId, sessionIdOf(request), clientName, nowMs,
  );
  if (sessionId && call.cloudId) await noteSite(env.DB as never, token.userId, sessionId, call.cloudId, nowMs);
  const client = clientInfoFromSessionId(sessionId);
  const probe = internalProbeProps(request, env, client, call.metaClient);
  const hashedSession = sessionId ? await hashSessionId(sessionId) : undefined;
  const siteResolved = sessionId && call.cloudId ? claimSiteReport(env.DB as never, token.userId, sessionId) : Promise.resolve(false);
  await withTimeout(mixpanelTrack(
    {
      event: 'agent_link_mcp_tool_called',
      user_account_id: token.userId,
      feature_area: 'agent_link',
      surface: 'mcp',
      mcp_mode: 'headless',
      product_type: HEADLESS_PRODUCT_TYPE,
      app_variant: site.appVariant,
      mcp_tool: call.tool,
      cloud_id: call.cloudId,
      // The call's own site first; else what D1 knows of its cloudId.
      client_domain: call.clientDomain ?? site.clientDomain ?? 'unknown',
      oauth_client_id: token.clientId,
      // The DCR registration's name. Kept for continuity; the client is
      // `mcp_client_name`, the host's own clientInfo.
      oauth_client_name: clientName,
      mcp_client_name: client?.name ?? 'unknown',
      mcp_client_version: client?.version ?? 'unknown',
      mcp_session_id: hashedSession,
      mcp_session_source: source,
      environment_type: environmentOf(env),
      server_version: MCP_SERVER_VERSION,
      ...probe,
      country: countryOf(request),
      mcp_tool_outcome: call.outcome,
      error_code: call.errorCode,
      reason: call.reason,
      guardrail_reason: call.guardrailReason,
      input_source_length: call.guardrail?.inputLen,
      output_source_length: call.guardrail?.outputLen,
      guardrail_kept_pct: call.guardrail?.keptPct,
      guardrail_error_kind: call.guardrail?.errorKind,
      guardrail_error_hint: call.guardrail?.errorHint,
      guardrail_dsl_kind: call.guardrail?.dslKind,
      guardrail_overridden: call.guardrail?.overridden,
      custom_content_id_hash: call.guardrail?.contentIdHash,
      failure_step: call.failureStep,
      upstream_status: call.upstreamStatus,
      identity_failure: call.identityFailure,
      duration_ms: call.durationMs,
      macro_type: call.macroType,
      embedded_diagram_count: call.embeddedDiagramCount,
    },
    env.MIXPANEL_TOKEN,
    env,
  ));
  // The session's site, once, when its initialize could not name one: the
  // tenant of a session is its _initialized's, else this event's.
  if (await siteResolved) {
    await withTimeout(mixpanelTrack(
      {
        event: 'agent_link_mcp_session_site_resolved',
        user_account_id: token.userId,
        feature_area: 'agent_link',
        surface: 'mcp',
        mcp_mode: 'headless',
        product_type: HEADLESS_PRODUCT_TYPE,
        app_variant: site.appVariant,
        cloud_id: call.cloudId,
        client_domain: call.clientDomain ?? site.clientDomain ?? 'unknown',
        mcp_client_name: client?.name ?? 'unknown',
        mcp_client_version: client?.version ?? 'unknown',
        mcp_session_id: hashedSession,
        mcp_session_source: source,
        mcp_tool: call.tool,
        oauth_client_id: token.clientId,
        server_version: MCP_SERVER_VERSION,
        ...probe,
        environment_type: environmentOf(env),
        country: countryOf(request),
      },
      env.MIXPANEL_TOKEN,
      env,
    ));
  }
}

const DIAGRAM_RESULT_TOOLS = new Set(['read_diagram', 'create_diagram', 'update_diagram']);

/** The analytics macro_type vocabulary, keyed by the stored diagramType folded to lower case. */
const MACRO_TYPE_BY_DIAGRAM_TYPE: Record<string, string> = {
  sequence: 'sequence',
  mermaid: 'mermaid',
  plantuml: 'plantuml',
  graph: 'graph',
  openapi: 'openapi',
  asyncapi: 'asyncapi',
  markdown: 'markdown',
};

/**
 * Which diagram type a successful diagram tool call touched. All three tools
 * return it, because the MCP Apps view needs it: read from the result, it is the
 * type actually stored, not what the client asked for. Anything outside the
 * closed vocabulary is dropped — the stored field is free text.
 */
export function macroTypeOf(tool: string, value: unknown): string | undefined {
  if (!DIAGRAM_RESULT_TOOLS.has(tool)) return undefined;
  const from = (value as { diagramType?: unknown } | null)?.diagramType;
  return typeof from === 'string' ? MACRO_TYPE_BY_DIAGRAM_TYPE[from.toLowerCase()] : undefined;
}

/**
 * How many diagrams a page-scoped list_diagrams found embedded on the page
 * from elsewhere. Undefined for any other call, so the property only appears
 * where zero means something.
 */
export function embeddedDiagramCountOf(tool: string, args: unknown, value: unknown): number | undefined {
  if (tool !== 'list_diagrams' || typeof (args as { pageId?: unknown } | null)?.pageId !== 'string') return undefined;
  const diagrams = (value as { diagrams?: unknown } | null)?.diagrams;
  if (!Array.isArray(diagrams)) return undefined;
  return diagrams.filter((d) => (d as { embedded?: unknown } | null)?.embedded === true).length;
}

export interface HeadlessMcpDeps {
  /** Injected so tests need no network; production passes a wrapped global fetch. */
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  nowMs?: () => number;
  /**
   * The Pages context's waitUntil. When given, usage events run after the
   * response is sent instead of delaying it; without it (tests) they are
   * awaited, still bounded by the shared analytics timeout.
   */
  waitUntil?: (work: Promise<unknown>) => void;
}

/**
 * Handle one JSON-RPC request in headless mode.
 *
 * `body` is already parsed by the endpoint, which has to read `method` to pick
 * a mode; re-reading the stream here would fail.
 */
export async function handleHeadlessRpc(
  request: Request,
  env: HeadlessEnv,
  body: { id?: JsonRpcId; method?: string; params?: unknown },
  deps: HeadlessMcpDeps = {},
): Promise<Response> {
  const id = body.id ?? null;
  const fetchImpl = deps.fetchImpl ?? ((url: string, init?: RequestInit) => fetch(url, init));
  const now = deps.nowMs ?? Date.now;
  const defer = async (work: Promise<void>): Promise<void> => {
    const bounded = work.catch(() => undefined); // analytics never fails a response
    if (deps.waitUntil) deps.waitUntil(bounded);
    else await bounded;
  };

  let store;
  let app;
  try {
    ({ store } = loadGrantStore(env));
    app = loadAppConfig(env, request.url);
  } catch (e) {
    if (e instanceof OAuthConfigError) {
      // A half-configured environment must say so plainly rather than answer
      // 401, which would send a client round the authorization loop forever.
      return error(503, id, RPC_AUTH_ERROR, 'Headless mode is not configured on this server.', {
        data: { missing: e.missing },
      });
    }
    throw e;
  }

  if (!env.DB) return error(503, id, RPC_AUTH_ERROR, 'Headless authorization is temporarily unavailable.');

  let auth;
  try {
    auth = await authenticateHeadless(request, store, now(),
      env.DB && env.OAUTH_GRANT_SECRET ? createRefreshLedger(env.DB as never, env.OAUTH_GRANT_SECRET, issuerFor(request.url)) : undefined);
  } catch {
    return error(503, id, RPC_AUTH_ERROR, 'Headless authorization is temporarily unavailable.');
  }
  if (!auth.ok) {
    return error(401, id, RPC_AUTH_ERROR, authMessage(auth.reason), {
      headers: { 'WWW-Authenticate': challengeFor(request.url, auth.reason) },
      data: { code: auth.reason },
    });
  }

  // Notifications expect no response body (Streamable HTTP); a spec-compliant
  // client sends notifications/initialized right after initialize, and
  // answering it with an error aborts the handshake.
  if (body.method?.startsWith('notifications/')) {
    return new Response(null, { status: 202, headers: CORS });
  }

  // View and write events name the client from the request alone; a tool call
  // also has its stored session (trackToolCall). A label only, never a gate.
  const metaClient = clientInfoFromMeta(body.params);
  const probe = internalProbeProps(request, env, clientInfoFromSessionId(sessionIdOf(request)), metaClient);
  let reachableSites: readonly { cloudId: string; url: string }[] = [];
  const ctx: HeadlessContext = {
    store,
    secret: loadGrantStore(env).secret,
    app,
    fetchImpl,
    userId: auth.token.userId,
    nowMs: now,
    // The gate reads its own KV bindings off the same env; passing the env
    // through rather than the two namespaces keeps create_diagram's check in
    // one place (headlessGate.ts) instead of spread across the endpoint.
    gateEnv: env,
    onGrantEvent: (event) => trackGrantEvent(env, auth.token.userId, event, probe),
    onSitesListed: (sites) => {
      reachableSites = sites;
    },
  };

  switch (body.method) {
    case 'initialize': {
      const negotiated = negotiateProtocolVersion(
        (body.params as { protocolVersion?: unknown } | undefined)?.protocolVersion,
      );
      const session = await openSession(env.DB as never, auth.token.userId, auth.token.clientId, clientInfoOf(body.params), now());
      // A continued session is a reconnect, not a new session: no event.
      if (session.isNew) {
        const userId = auth.token.userId;
        await defer(trackInitialize(env, request, userId, auth.token.clientId, body.params, negotiated, session.sessionId,
          () => initializeSite(env, store, ctx.secret, userId, fetchImpl, now())));
      }
      return result(id, {
        protocolVersion: negotiated,
        // `resources` exists solely to serve the MCP Apps view, so the two are
        // declared together. See mcpApps.ts on why this is unconditional.
        capabilities: { tools: {}, resources: {}, extensions: uiCapability() },
        serverInfo: { name: 'conf-agent-link-headless', version: '0.1.0' },
        instructions:
          'Use these tools when the user mentions Confluence or a diagram stored there, or pastes a Confluence link. Call list_sites first for the cloudId every other tool needs; a link\'s site address matches a site\'s url there. They read and edit ZenUML diagrams in Confluence as you, with no browser tab open. Write only when the user asked for a change. To change a diagram, find its contentId with list_diagrams, read it with read_diagram, then send the complete edited source to update_diagram. A diagram list_diagrams marks embedded is shown on that page but stored on another; read_diagram and update_diagram work on it as on any other, and an edit changes it everywhere it appears. A page edit publishes one page version, which page history can revert. A diagram edit saves a new version of the diagram only, not of the page, so undo it by writing the previous source back with update_diagram. These tools need a Confluence site; to just draw a diagram for the user without saving it, use the render_diagram tool of the ZenUML Render MCP if it is connected.',
      }, { [SESSION_HEADER]: session.sessionId });
    }

    case 'tools/list':
      // Attached per request rather than baked into HEADLESS_TOOLS, because the
      // csp origin is this deploy's own and staging must not advertise prod's.
      return result(id, { tools: withUiMeta(HEADLESS_TOOLS, new URL(request.url).origin) });

    case 'resources/list':
      return result(id, { resources: uiResourceList(new URL(request.url).origin) });

    case 'resources/read': {
      const rparams = (body.params ?? {}) as { uri?: unknown };
      // The injected fetch, like every other outbound call here — otherwise
      // this branch is the one thing in the module a test cannot stub.
      const read = await readUiResource(rparams.uri, new URL(request.url).origin, (u) => fetchImpl(u));
      await trackViewRead(
        env,
        store,
        auth.token,
        read.ok ? { ok: true } : { ok: false, reason: read.reason, detail: read.detail },
        probe,
      );
      if (!read.ok) {
        // 'unknown_uri' is the client's mistake; 'fetch_failed' is ours, and
        // saying which saves an hour of looking in the wrong place.
        //
        // NOT 502 for the second one, however true it feels: Cloudflare
        // replaces a 502 from a Pages Function with its own plain-text error
        // page, so the JSON-RPC body — the only thing carrying `reason` and
        // `detail` — never reaches the client. Verified on staging
        // 2026-09-29: the client saw `error code: 502`, 16 bytes, and nothing
        // else. A resource the server cannot assemble is reported the way
        // every other server-side tool failure here is, as a JSON-RPC error
        // inside a 200.
        const code = read.reason === 'unknown_uri' ? RPC_INVALID_PARAMS : RPC_TOOL_ERROR;
        return error(read.reason === 'unknown_uri' ? 400 : 200, id, code, read.reason, {
          data: { reason: read.reason, detail: read.detail },
        });
      }
      return result(id, { contents: read.contents });
    }

    case 'tools/call': {
      const params = (body.params ?? {}) as { name?: unknown; arguments?: unknown };
      if (typeof params.name !== 'string') {
        return error(400, id, RPC_INVALID_PARAMS, 'params.name is required');
      }
      const tool = params.name;
      const cloudId = cloudIdOf(params.arguments);
      const startedMs = now();
      const trackCall = (
        outcome: McpToolOutcome,
        errorCode?: string,
        reason?: string,
        extra: {
          macroType?: string;
          embeddedDiagramCount?: number;
          guardrailReason?: string;
          guardrail?: GuardrailDetail;
          failureStep?: string;
          upstreamStatus?: number;
          identityFailure?: string;
        } = {},
      ) =>
        defer(trackToolCall(env, request, store, auth.token, {
          tool,
          outcome,
          errorCode,
          reason,
          // A call that names no site is attributed to the grant's only site.
          cloudId: cloudId ?? siteOf(reachableSites, params.arguments)?.cloudId,
          clientDomain: clientDomainOf(reachableSites, params.arguments),
          ...extra,
          durationMs: Math.max(0, now() - startedMs),
          metaClient,
          atMs: startedMs,
        }));
      if (!HEADLESS_TOOLS.some((t) => t.name === tool)) {
        // Never the client's string: an unknown name is free text.
        await defer(trackToolCall(env, request, store, auth.token, { tool: 'unknown', outcome: 'unknown_tool', errorCode: 'unknown_tool', durationMs: 0, metaClient, atMs: now() }));
        return error(200, id, RPC_METHOD_NOT_FOUND, `Unknown tool: ${tool}`);
      }
      // Reads need diagram.read; the two write tools need diagram.write. A
      // client that asked for only one scope gets only that half of the
      // surface, which is the point of having two.
      const needsWrite = WRITE_TOOLS.has(params.name);
      const required = needsWrite ? 'diagram.write' : 'diagram.read';
      if (!hasScope(auth.token, required)) {
        await trackCall('tool_error', 'scope_denied', required);
        return error(403, id, RPC_AUTH_ERROR, `This token was not granted ${required} access.`);
      }

      // A write quota, if one is ever enforced, refuses here, before the
      // Confluence write (see writeQuota.ts). Today it only measures, after.
      try {
        const value = await callHeadlessTool(
          params.name,
          (params.arguments ?? {}) as Record<string, unknown>,
          ctx,
        );
        const macroType = macroTypeOf(params.name, value);
        if (needsWrite && env.PILOT_DB) void defer(captureWrite(env, cloudId, auth.token.userId, tool, value, macroType));
        const guardrail = {
          ...acceptedWriteDetailOf(value),
          contentIdHash: await updatedContentIdHash(params.name, params.arguments),
        };
        // The shadow quota counts the write, then the write event reports
        // where it fell. Both run after the response when they can: neither
        // may hold, fail or alter a write that already happened.
        const clientDomain = clientDomainOf(reachableSites, params.arguments);
        if (needsWrite) await defer(
          recordWrite(env, tool, cloudId, value, now())
            .catch(() => undefined)
            .then((quota) => trackWrite(env, tool, auth.token.userId, cloudId, value, clientDomain, macroType, probe, guardrail, quota)),
        );
        await trackCall('success', undefined, undefined, {
          macroType,
          embeddedDiagramCount: embeddedDiagramCountOf(params.name, params.arguments, value),
          guardrail,
        });
        // MCP's content envelope: clients render `content`, and a structured
        // copy keeps the data usable without re-parsing the text.
        return result(id, {
          content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
          structuredContent: value,
        });
      } catch (e) {
        if (e instanceof HeadlessToolError) {
          await trackWriteRefusal(
            env,
            params.name,
            auth.token.userId,
            cloudId,
            e,
            clientDomainOf(reachableSites, params.arguments),
            params.arguments,
            probe,
          );
          const upstream = upstreamFailureOf(e);
          if (upstream.identityFailure) {
            await defer(trackIdentityUnresolved(
              env,
              tool,
              auth.token.userId,
              cloudId,
              clientDomainOf(reachableSites, params.arguments),
              upstream.identityFailure,
              probe,
            ));
          }
          await trackCall(outcomeOfToolError(e), e.code, e.code, {
            macroType: refusedMacroType(e),
            guardrailReason: guardrailReasonOf(e),
            guardrail: {
              ...guardrailDetailOf(e, params.arguments),
              contentIdHash: await updatedContentIdHash(params.name, params.arguments),
            },
            ...upstream,
          });
          // A dead grant is the one failure the user can act on, so it is a
          // 401 with the challenge rather than a tool-level error buried in a
          // 200 that a client will just print.
          if (e.code === 'no_grant') {
            return error(401, id, RPC_AUTH_ERROR, e.message, {
              headers: { 'WWW-Authenticate': challengeFor(request.url, 'invalid') },
              data: { code: e.code, detail: e.detail },
            });
          }
          return error(200, id, RPC_TOOL_ERROR, e.message, { data: { code: e.code, detail: e.detail } });
        }
        await trackCall(isTimeout(e) ? 'timeout' : 'tool_error', isTimeout(e) ? 'timeout' : 'internal_error');
        throw e;
      }
    }

    // MCP's keepalive. Receivers must answer it; GitHub Copilot CLI sends one
    // every 30s and, on an error, backs off as if the connection were broken.
    case 'ping':
      return result(id, {});

    // A method we do not implement (newer protocol revisions add some, e.g.
    // `server/discover`) is an ordinary JSON-RPC error, not a bad HTTP request:
    // clients probe with these and fall back on -32601.
    default:
      return error(200, id, RPC_METHOD_NOT_FOUND, `Method not found: ${body.method ?? '(none)'}`);
  }
}
