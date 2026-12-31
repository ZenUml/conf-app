// The shared vocabulary of both MCP servers' Mixpanel events (MCP tracking
// spec v1 §2.2): which client, which session, how a call ended.
//
// SESSIONS ON A STATELESS SERVER. Neither server keeps per-connection state:
// the render Worker has no storage worth a round trip, and the headless
// endpoint is a Pages Function. So the session id carries what a later request
// needs to know. `initialize` mints `<random>.<base64url(JSON [name, version])>`
// and returns it as the Streamable HTTP `Mcp-Session-Id` header; a compliant
// client sends it back on every later request, and the server reads the
// client's name and version out of it without a lookup. The header is
// client-controlled, so a forged one only mislabels the sender's own events.
// Mixpanel never receives the id itself, only `mcp_session_id`, the first 16
// hex digits of its SHA-256.

import { version as MCP_SERVER_VERSION } from '../../package.json';

export { MCP_SERVER_VERSION };

export const SESSION_HEADER = 'Mcp-Session-Id';

/** How one tools/call ended. The only values `mcp_tool_outcome` may carry. */
export const MCP_TOOL_OUTCOMES = ['success', 'tool_error', 'invalid_input', 'unknown_tool', 'rate_limited', 'timeout'] as const;
export type McpToolOutcome = typeof MCP_TOOL_OUTCOMES[number];

/**
 * Sent by our own checks (CI smoke, release verification, E2E). Its value must
 * equal the server's MCP_INTERNAL_PROBE_KEY secret, so a match is the server's
 * judgement, never the client's. A `?via=` tag or a header without the key
 * proves nothing.
 */
export const INTERNAL_PROBE_HEADER = 'x-zenuml-internal-probe';

export interface InternalProbeEnv {
  MCP_INTERNAL_PROBE_KEY?: string;
}

/** True only when the probe header carries this server's probe key. */
export function hasProbeKey(request: Request, env: InternalProbeEnv): boolean {
  const key = env.MCP_INTERNAL_PROBE_KEY;
  const sent = request.headers.get(INTERNAL_PROBE_HEADER);
  if (!key || !sent || sent.length !== key.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ sent.charCodeAt(i);
  return diff === 0;
}

export interface McpClientInfo {
  name: string;
  version: string;
}

/**
 * clientInfo names only our own checks send, so a call made without the probe
 * key (a hand-written release check, say) still leaves customer usage. Exact
 * and case-sensitive. A name goes here only when it is ours alone: never one a
 * customer's client could send (claude-code, cursor, mcp-inspector, `test`).
 *
 * REPORTING ONLY. The name is self-reported and anyone can send it, so it must
 * never decide access, rate limits or billing.
 */
export const INTERNAL_CLIENT_NAMES: ReadonlySet<string> = new Set([
  'release-verify', // scripts/ci/mcp-verify.mjs, mcp-release-verify.mjs
  'render-mcp-ci-smoke', // scripts/ci/check-render-mcp.mjs
  // Release checks run by hand, seen at render `initialize` in Nov-Dec 2026.
  'release-verify-lite',
  'release-verify-nokey',
  'release-spot-check',
  'via-tag-probe',
]);

/** How a call was recognised as ours: the secret key, or only a self-reported name. */
export type InternalProbeSource = 'key' | 'client_name';

export type InternalProbeProps = { internal_probe: boolean; internal_probe_source?: InternalProbeSource };

/**
 * `internal_probe` and, when true, `internal_probe_source`, for every MCP
 * event. `clients` are the names the call is known by (its session's, the
 * request's own). Analytics only: see INTERNAL_CLIENT_NAMES.
 */
export function internalProbeProps(
  request: Request,
  env: InternalProbeEnv,
  ...clients: Array<McpClientInfo | undefined>
): InternalProbeProps {
  if (hasProbeKey(request, env)) return { internal_probe: true, internal_probe_source: 'key' };
  if (clients.some((c) => c && INTERNAL_CLIENT_NAMES.has(c.name))) return { internal_probe: true, internal_probe_source: 'client_name' };
  return { internal_probe: false };
}

const ENC = new TextEncoder();
const SESSION_RE = /^[A-Za-z0-9_-]{22}\.([A-Za-z0-9_-]{1,400})$/;

/** Client-supplied text, bounded before it reaches Mixpanel. */
export function clip(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value.slice(0, 64) : undefined;
}

/** `initialize` params' clientInfo, verbatim but bounded; `unknown` when absent. */
export function clientInfoOf(params: unknown): McpClientInfo {
  const info = (params as { clientInfo?: { name?: unknown; version?: unknown } } | undefined)?.clientInfo;
  return { name: clip(info?.name) ?? 'unknown', version: clip(info?.version) ?? 'unknown' };
}

const META_CLIENT_INFO = 'io.modelcontextprotocol/clientInfo';

/**
 * The client a single request names in `params._meta`, which the MCP draft
 * asks clients to send on every request. The only name a request without a
 * session of ours can carry; undefined when it carries none.
 */
export function clientInfoFromMeta(params: unknown): McpClientInfo | undefined {
  const info = (params as { _meta?: Record<string, unknown> | null } | null | undefined)?._meta?.[META_CLIENT_INFO];
  const client = clientInfoOf({ clientInfo: info ?? undefined });
  return client.name === 'unknown' ? undefined : client;
}

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(text: string): Uint8Array {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/** A new session id for this client. Visible ASCII only, as the transport requires. */
export function mintSessionId(info: McpClientInfo): string {
  const random = base64url(crypto.getRandomValues(new Uint8Array(16)));
  return `${random}.${base64url(ENC.encode(JSON.stringify([info.name, info.version])))}`;
}

/** The client a session id was minted for, or undefined for an id we did not mint. */
export function clientInfoFromSessionId(sessionId: string | null | undefined): McpClientInfo | undefined {
  const match = typeof sessionId === 'string' ? SESSION_RE.exec(sessionId) : null;
  if (!match) return undefined;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(fromBase64url(match[1])));
    if (!Array.isArray(value)) return undefined;
    const name = clip(value[0]);
    const version = clip(value[1]);
    return name && version ? { name, version } : undefined;
  } catch {
    return undefined;
  }
}

/** The session id this request carries, if it is one we minted. */
export function sessionIdOf(request: Request): string | undefined {
  const value = request.headers.get(SESSION_HEADER);
  return value && clientInfoFromSessionId(value) ? value : undefined;
}

/** `mcp_session_id`: the first 16 hex digits of the id's SHA-256. */
export async function hashSessionId(sessionId: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', ENC.encode(sessionId)));
  return [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** `country`: Cloudflare's two-letter CF-IPCountry. XX (unknown) and T1 (Tor) are dropped. */
export function countryOf(request: Request): string | undefined {
  const value = request.headers.get('CF-IPCountry')?.trim().toUpperCase();
  return value && /^[A-Z]{2}$/.test(value) && value !== 'XX' ? value : undefined;
}

/**
 * Known internet scanners that probe the public MCP endpoint, by the
 * clientInfo name they send at initialize or their User-Agent. Seen on the
 * render endpoint after v1 shipped: clientInfo `internet-census-mcp-scanner`,
 * and User-Agent `CensysInspect/…`. Server-side and best effort: a scanner
 * that names itself like a real client is not caught. Separate from
 * `internal_probe`, which says a call is ours.
 *
 * Also MCP directory crawlers and readiness checkers: automated, not people
 * using the tools. Each name below was seen at render `initialize` in
 * December 2026; they are matched by name only, exactly as sent.
 */
const BOT_CLIENT_NAMES: readonly RegExp[] = [
  /^internet-census-mcp-scanner$/i,
  /^agent-index$/i,
  /^agentready-probe$/i,
  /^nagent-readiness$/i,
  /^openapps-schema-probe$/i,
  /^pluginfast-mcp-directory$/i,
  /^Kitporter catalog research$/i,
];
const BOT_USER_AGENTS: readonly RegExp[] = [/CensysInspect/i];

/** `is_bot`: the request comes from a known scanner. */
export function isKnownBot(request: Request, client: McpClientInfo | undefined): boolean {
  const ua = request.headers.get('User-Agent') ?? '';
  return BOT_USER_AGENTS.some((re) => re.test(ua)) || (!!client && BOT_CLIENT_NAMES.some((re) => re.test(client.name)));
}

/** True when an error is a timeout rather than a failure: the `timeout` outcome. */
export function isTimeout(e: unknown): boolean {
  const name = (e as { name?: unknown } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}
