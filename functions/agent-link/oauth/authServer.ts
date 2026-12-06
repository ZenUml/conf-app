// Our OAuth 2.1 authorization server: registration, authorization, consent and
// token issuance for MCP clients (ADR 0008).
//
// THE SHAPE OF THE FLOW. There are two authorizations stacked on each other,
// and keeping them distinct is the whole point of this file:
//
//   MCP client -> [our AS] -> Atlassian
//
//   1. POST /register            the agent registers itself (DCR), gets a client_id
//   2. GET  /authorize           we validate it, park the request, send the
//                                browser to Atlassian's consent
//   3. GET  /callback            Atlassian returns; atlassianLeg.ts seals the
//                                grant, then `resumeAuthorization` picks the
//                                parked request back up
//   4. GET/POST /consent         OUR consent screen: "<agent> wants to edit
//                                your diagrams as you". Per (user, client).
//   5. -> client redirect_uri    with OUR authorization code
//   6. POST /token               code + PKCE verifier -> OUR access token
//
// The MCP client never sees an Atlassian token and Atlassian never sees ours.
// That separation is not a nicety: the MCP spec's "MUST NOT pass through the
// token it received" and "MUST only accept tokens specifically intended for
// themselves" are both violated the moment the two are allowed to touch.
//
// WHEN THE USER IS KNOWN. On a first visit we have no session of our own
// before Atlassian tells us who consented (/me, atlassianLeg.ts), so the
// consent check happens on the way back, at step 3. A returning user carries
// a signed cookie from that earlier callback (returningUser.ts); when it
// verifies and their grant is still live, /authorize skips steps 2-3 and goes
// straight to step 4 (or 5, if this client is already approved). Either way
// the point that matters holds: an unconsented (user, client) pair never
// receives a code, even when a live Atlassian grant for that user exists.

import {
  AUTHORIZE_PATH,
  CONSENT_PATH,
  DEFAULT_MCP_SCOPE,
  issuerFor,
  MCP_SCOPES,
  resourceFor,
} from './asMetadata';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  bumpRegisterCount,
  consumeCode,
  deletePending,
  issueAccessToken,
  issueCode,
  issueRefreshToken,
  isChainRevoked,
  loadLegacyRefreshToken,
  publishAccessToken,
  loadClient,
  loadConsent,
  loadPending,
  newChainId,
  randomToken,
  redeemRefreshToken,
  revokeChain,
  REGISTER_LIMIT,
  REGISTER_WINDOW_SECONDS,
  saveClient,
  saveConsent,
  savePending,
  type GrantStoreLike,
  type PendingAuthorization,
  type RegisteredClient,
} from './asStore';
import { canonicalizeResource } from './protectedResource';
import { isValidChallenge, verifyPkce } from './pkce';
import type { RefreshLedger } from './refreshLedger';
import { json } from '../../OkResponse';

/** Why the token endpoint revoked a refresh chain (agent_link_oauth_chain_revoked's `reason`). */
export type ChainRevokeReason = 'refresh_reused' | 'client_mismatch';

export interface AsDeps {
  store: GrantStoreLike;
  refreshLedger?: RefreshLedger;
  nowMs?: () => number;
  /** Told when a refresh chain is revoked, for analytics. Must not throw into the response. */
  onChainRevoked?: (event: { reason: ChainRevokeReason; userId: string; clientId: string }) => void | Promise<void>;
  onRefreshCompleted?: (event: { outcome: 'rotated' | 'retried' | 'rejected' | 'unavailable'; reason?: string; userId?: string; reuseAgeMs?: number }) => void | Promise<void>;
  /**
   * Whether the user's Atlassian grant is still stored and usable. A refresh
   * for a user without one is refused, or the client loops: every tool call
   * answers 401 'no_grant', the client refreshes, the refresh succeeds, and
   * the next call answers 401 again, so the client never reaches sign-in.
   * Omitted in tests that do not exercise the upstream grant.
   */
  hasUpstreamGrant?: (userId: string) => Promise<boolean>;
}

const JSON_HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' };

function oauthError(status: number, error: string, description?: string): Response {
  return json(description ? { error, error_description: description } : { error }, { status, headers: JSON_HEADERS });
}

function escapeHtml(raw: string): string {
  return raw.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );
}

export function htmlPage(status: number, title: string, body: string): Response {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font:16px/1.5 system-ui;max-width:34rem;margin:4rem auto;padding:0 1rem;color:#172b4d}
h1{font-size:1.4rem}code{background:#f4f5f7;padding:.1em .3em;border-radius:3px}
button{font:inherit;padding:.5rem 1rem;border-radius:3px;border:0;cursor:pointer}
.primary{background:#0052cc;color:#fff}.secondary{background:#f4f5f7;color:#172b4d;margin-left:.5rem}
ul{padding-left:1.2rem}</style>
<h1>${escapeHtml(title)}</h1>${body}`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
  );
}

// ------------------------------------------------------- dynamic registration

/**
 * POST /agent-link/oauth/register — RFC 7591 Dynamic Client Registration.
 *
 * Open registration, no software statement, no client secret: the MCP spec
 * expects a client the user just installed to be able to register itself, and
 * a public client cannot keep a secret anyway. What stops that being a hole is
 * everything downstream — PKCE, exact redirect_uri matching, and above all our
 * per-(user, client) consent screen, without which a registration is an
 * identity and nothing more.
 */
export async function handleRegister(request: Request, deps: AsDeps): Promise<Response> {
  // Open registration with no ceiling is an unauthenticated write into the
  // namespace that also holds every user's encrypted Atlassian grant, one
  // durable record per call. The cap is per source per hour and generous
  // enough that no real client notices it.
  const source = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const count = await bumpRegisterCount(deps.store, source, (deps.nowMs ?? Date.now)());
  if (count > REGISTER_LIMIT) {
    return new Response(
      JSON.stringify({ error: 'too_many_requests', error_description: 'too many registrations; try again later' }),
      { status: 429, headers: { ...JSON_HEADERS, 'retry-after': String(REGISTER_WINDOW_SECONDS) } },
    );
  }

  let body: { redirect_uris?: unknown; client_name?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return oauthError(400, 'invalid_client_metadata', 'body must be JSON');
  }

  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  const redirectUris: string[] = [];
  for (const raw of uris) {
    if (typeof raw !== 'string') continue;
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return oauthError(400, 'invalid_redirect_uri', `not a valid URI: ${raw.slice(0, 80)}`);
    }
    // A loopback http:// redirect is what every CLI agent uses and RFC 8252
    // blesses; anything else on the public internet must be https, or a code
    // could be intercepted in transit.
    const loopback = url.hostname === '127.0.0.1' || url.hostname === '::1' || url.hostname === 'localhost';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
      return oauthError(400, 'invalid_redirect_uri', 'redirect_uri must be https, or http on loopback');
    }
    if (url.hash) return oauthError(400, 'invalid_redirect_uri', 'redirect_uri must not contain a fragment');
    redirectUris.push(url.toString());
  }
  if (redirectUris.length === 0) {
    return oauthError(400, 'invalid_redirect_uri', 'at least one redirect_uri is required');
  }

  const now = (deps.nowMs ?? Date.now)();
  const client: RegisteredClient = {
    clientId: randomToken(16),
    redirectUris,
    clientName: typeof body.client_name === 'string' ? body.client_name.slice(0, 120) : undefined,
    createdAtMs: now,
  };
  await saveClient(deps.store, client);

  return json({
    client_id: client.clientId,
    client_id_issued_at: Math.floor(now / 1000),
    redirect_uris: client.redirectUris,
    client_name: client.clientName,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: DEFAULT_MCP_SCOPE,
  }, { status: 201, headers: JSON_HEADERS });
}

// ------------------------------------------------------------- authorization

export type AuthorizeResult =
  | { ok: true; pendingId: string; pending: PendingAuthorization }
  | { ok: false; response: Response };

/**
 * A redirect to the client's (validated) redirect_uri carrying an
 * authorization response, success or error.
 *
 * RFC 9207 §2: our metadata advertises
 * `authorization_response_iss_parameter_supported`, so EVERY authorization
 * response must carry `iss`, the issuer identifier. It is what tells a client
 * talking to several authorization servers which one answered (the mix-up
 * attack). Clients that check it reject a response without it: Claude Code's
 * sign-in failed with "Issuer mismatch in authorization response (RFC 9207):
 * expected "<issuer>", received undefined".
 */
function authorizationResponse(redirectUri: string, issuer: string, params: Record<string, string | undefined>): Response {
  const target = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) target.searchParams.set(k, v);
  target.searchParams.set('iss', issuer);
  return Response.redirect(target.toString(), 302);
}

/** The issuer a parked authorization belongs to. Its resource is always ours (validateAuthorize), so its origin is the issuer. */
function issuerOf(pending: PendingAuthorization): string {
  return issuerFor(pending.resource);
}

function requestedScope(raw: string | null): string | null {
  if (!raw) return DEFAULT_MCP_SCOPE;
  const asked = raw.split(/\s+/).filter(Boolean);
  return asked.every((s) => (MCP_SCOPES as readonly string[]).includes(s)) ? asked.join(' ') : null;
}

/**
 * Validate an /authorize request and park it.
 *
 * Errors split in two, exactly as RFC 6749 §4.1.2.1 requires: anything wrong
 * with `client_id` or `redirect_uri` is rendered here, because redirecting to
 * an unvalidated URI is how an open redirector is built. Everything else is
 * reported to the client at its (now validated) redirect_uri.
 */
export async function validateAuthorize(request: Request, deps: AsDeps): Promise<AuthorizeResult> {
  const url = new URL(request.url);
  const q = url.searchParams;
  const clientId = q.get('client_id') ?? '';
  const redirectUri = q.get('redirect_uri') ?? '';

  const client = clientId ? await loadClient(deps.store, clientId) : null;
  if (!client) {
    return {
      ok: false,
      response: htmlPage(400, 'This app is not registered', '<p>The agent that sent you here is not registered with ZenUML, or its registration has expired. Ask it to register again.</p>'),
    };
  }
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    return {
      ok: false,
      response: htmlPage(400, 'This link cannot be used', '<p>The address the agent asked us to return to is not one it registered. Nothing was shared.</p>'),
    };
  }

  const state = q.get('state') ?? undefined;
  const fail = (error: string, description: string): AuthorizeResult => ({
    ok: false,
    response: authorizationResponse(redirectUri, issuerFor(url), { error, error_description: description, state }),
  });

  if (q.get('response_type') !== 'code') return fail('unsupported_response_type', 'only response_type=code is supported');
  if (q.get('code_challenge_method') !== 'S256') return fail('invalid_request', 'code_challenge_method must be S256');
  const codeChallenge = q.get('code_challenge') ?? '';
  if (!isValidChallenge(codeChallenge)) return fail('invalid_request', 'code_challenge is missing or malformed');

  const scope = requestedScope(q.get('scope'));
  if (!scope) return fail('invalid_scope', `supported scopes are ${DEFAULT_MCP_SCOPE}`);

  // RFC 8707. The MCP spec requires clients to say which resource the token is
  // for; binding it here is what makes the audience check at the MCP endpoint
  // mean something. A client that omits it gets this server's own resource
  // rather than a rejection, since one server serves one resource.
  const ours = resourceFor(url);
  const rawResource = q.get('resource');
  let resource = ours;
  if (rawResource) {
    try {
      resource = canonicalizeResource(rawResource);
    } catch {
      return fail('invalid_target', 'resource is not a valid URI');
    }
    if (resource !== ours) return fail('invalid_target', `this server only issues tokens for ${ours}`);
  }

  const now = (deps.nowMs ?? Date.now)();
  const pending: PendingAuthorization = {
    clientId: client.clientId,
    redirectUri,
    state,
    codeChallenge,
    scope,
    resource,
    createdAtMs: now,
  };
  const pendingId = randomToken();
  await savePending(deps.store, pendingId, pending);
  return { ok: true, pendingId, pending };
}

// ------------------------------------------------------------------ consent

/** Where /callback sends the browser once Atlassian has named the user. */
export function consentUrl(origin: string, pendingId: string): string {
  const url = new URL(CONSENT_PATH, origin);
  url.searchParams.set('auth', pendingId);
  return url.toString();
}

export const CONSENT_COOKIE = 'agent_link_consent';
/** The consent screen is one hop away; it does not need the parking window. */
export const CONSENT_COOKIE_TTL_SECONDS = 10 * 60;

/**
 * Bind the pending authorization to THIS browser for the consent hop.
 *
 * Without it the `auth` id in the consent URL is a bearer credential on its
 * own: anyone who obtains it — from the address bar, history, a Referer, or a
 * log — can POST decision=allow and complete an authorization the user never
 * approved. The Atlassian state cookie cannot serve here because the callback
 * clears it, by design, before redirecting.
 */
export function consentCookie(pendingId: string, requestUrl: URL, maxAge = CONSENT_COOKIE_TTL_SECONDS): string {
  const secure = requestUrl.protocol === 'https:' ? '; Secure' : '';
  // Lax, not Strict — the same reason atlassianLeg's state cookie is Lax. The
  // request that must carry this cookie is the redirect into /consent, and
  // that redirect is part of a navigation that STARTED cross-site, at
  // Atlassian. Strict withholds the cookie there, so the consent screen saw
  // no cookie and refused every real user (observed on staging 2026-09-26).
  //
  // Lax still does the job it was added for: it is withheld from a
  // cross-site POST, which is the shape a CSRF against the consent form
  // takes. The GET it now allows only renders the page.
  return `${CONSENT_COOKIE}=${pendingId}; Path=${CONSENT_PATH}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

/**
 * Park who is consenting and send the browser to our consent screen.
 *
 * Shared by the two ways a user can be known: /callback after Atlassian's /me,
 * and /authorize from a verified returning-user cookie. Parking `userId` is
 * what lets the consent screen — a separate request — complete against the
 * same user rather than trusting anything the browser sends back. The consent
 * cookie binds the parked authorization to THIS browser; the id also travels
 * in the URL because the form has to name it, but the URL alone is not enough
 * to complete a consent.
 */
export async function redirectToConsent(
  deps: AsDeps,
  requestUrl: URL,
  pendingId: string,
  pending: PendingAuthorization,
  userId: string,
  options: { recognised?: boolean; extraCookies?: string[] } = {},
): Promise<Response> {
  await savePending(deps.store, pendingId, {
    ...pending,
    userId,
    ...(options.recognised ? { recognised: true } : {}),
  });
  const headers = new Headers({
    location: consentUrl(requestUrl.origin, pendingId),
    'cache-control': 'no-store',
  });
  for (const c of options.extraCookies ?? []) headers.append('set-cookie', c);
  headers.append('set-cookie', consentCookie(pendingId, requestUrl));
  return new Response(null, { status: 302, headers });
}

/**
 * The same authorization request again, but forced through Atlassian.
 *
 * Rebuilt from the parked request rather than echoed from a Referer, so it can
 * only ever name the client and redirect_uri this server already validated.
 * Following it parks a fresh request; the old one simply expires.
 */
export function switchAccountUrl(origin: string, pending: PendingAuthorization): string {
  const url = new URL(AUTHORIZE_PATH, origin);
  const q = url.searchParams;
  q.set('response_type', 'code');
  q.set('client_id', pending.clientId);
  q.set('redirect_uri', pending.redirectUri);
  q.set('code_challenge', pending.codeChallenge);
  q.set('code_challenge_method', 'S256');
  q.set('scope', pending.scope);
  q.set('resource', pending.resource);
  if (pending.state) q.set('state', pending.state);
  q.set('prompt', 'login');
  return url.toString();
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return rest.join('=');
  }
  return null;
}

/** Does this request carry the consent cookie for `pendingId`? */
export function consentCookieMatches(request: Request, pendingId: string): boolean {
  const cookie = readCookie(request.headers.get('cookie'), CONSENT_COOKIE);
  return !!cookie && !!pendingId && cookie === pendingId;
}

export function renderConsent(
  client: RegisteredClient,
  pendingId: string,
  scope: string,
  siteUrls: string[],
  switchUrl?: string,
): Response {
  const name = client.clientName?.trim() || 'An application';
  // Only offered to a recognised user: they skipped Atlassian's screen, which
  // is the only place an account or a site can be chosen.
  const switchLink = switchUrl
    ? `\n<p><small>Not the Atlassian account you meant, or need another site? <a href="${escapeHtml(switchUrl)}">Sign in with Atlassian again</a>.</small></p>`
    : '';
  const sites = siteUrls.length
    ? `<p>It will act on your behalf on:</p><ul>${siteUrls.map((s) => `<li><code>${escapeHtml(s)}</code></li>`).join('')}</ul>`
    : '';
  const writes = scope.includes('diagram.write');
  return htmlPage(
    200,
    'Allow this app to use your diagrams?',
    `<p><strong>${escapeHtml(name)}</strong> is asking to ${writes ? 'read and update' : 'read'} ZenUML diagrams in Confluence <em>as you</em>.</p>
${sites}
<p>It can do this while you are away, until you disconnect it. It cannot do anything in Confluence that you could not do yourself.</p>
<form method="POST" action="${escapeHtml(CONSENT_PATH)}">
  <input type="hidden" name="auth" value="${escapeHtml(pendingId)}">
  <button class="primary" name="decision" value="allow" type="submit">Allow</button>
  <button class="secondary" name="decision" value="deny" type="submit">Cancel</button>
</form>${switchLink}`,
  );
}

/**
 * Finish an authorization: record consent if given, then hand the client its code.
 *
 * `userId` comes from the Atlassian /me call, never from the request — the
 * same rule the grant store keys on.
 */
export async function completeAuthorization(
  deps: AsDeps,
  pendingId: string,
  pending: PendingAuthorization,
  userId: string,
): Promise<Response> {
  const now = (deps.nowMs ?? Date.now)();
  await deletePending(deps.store, pendingId);
  const code = await issueCode(deps.store, {
    clientId: pending.clientId,
    redirectUri: pending.redirectUri,
    codeChallenge: pending.codeChallenge,
    scope: pending.scope,
    resource: pending.resource,
    userId,
    createdAtMs: now,
  });
  return authorizationResponse(pending.redirectUri, issuerOf(pending), { code, state: pending.state });
}

export async function denyAuthorization(
  deps: AsDeps,
  pendingId: string,
  pending: PendingAuthorization,
): Promise<Response> {
  await deletePending(deps.store, pendingId);
  return authorizationResponse(pending.redirectUri, issuerOf(pending), {
    error: 'access_denied',
    error_description: 'the user declined',
    state: pending.state,
  });
}

/** Has this user already allowed this client, for at least this much? */
export async function hasConsent(
  deps: AsDeps,
  userId: string,
  clientId: string,
  scope: string,
): Promise<boolean> {
  const record = await loadConsent(deps.store, userId, clientId);
  if (!record) return false;
  const granted = new Set(record.scope.split(/\s+/).filter(Boolean));
  return scope.split(/\s+/).filter(Boolean).every((s) => granted.has(s));
}

export async function recordConsent(
  deps: AsDeps,
  userId: string,
  clientId: string,
  scope: string,
): Promise<void> {
  await saveConsent(deps.store, {
    userId,
    clientId,
    scope,
    grantedAtMs: (deps.nowMs ?? Date.now)(),
  });
}

// -------------------------------------------------------------------- token

const UPSTREAM_GRANT_MISSING = 'the Atlassian authorization has ended; sign in again';

interface TokenBody {
  grant_type?: string;
  code?: string;
  code_verifier?: string;
  redirect_uri?: string;
  client_id?: string;
  refresh_token?: string;
  resource?: string;
}

async function readForm(request: Request): Promise<TokenBody> {
  const type = request.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    try {
      return (await request.json()) as TokenBody;
    } catch {
      return {};
    }
  }
  const form = await request.formData();
  const out: TokenBody = {};
  for (const [k, v] of form.entries()) if (typeof v === 'string') (out as Record<string, string>)[k] = v;
  return out;
}

/**
 * POST /agent-link/oauth/token.
 *
 * Public clients, so there is no client authentication to check — the
 * credentials that matter are the single-use code and the PKCE verifier. The
 * `client_id` presented here must still match the one the code was issued to,
 * or one registered client could redeem another's code.
 */
export async function handleToken(request: Request, deps: AsDeps): Promise<Response> {
  const body = await readForm(request);
  const now = (deps.nowMs ?? Date.now)();
  const completeRefresh = async (event: Parameters<NonNullable<AsDeps['onRefreshCompleted']>>[0]) => {
    try { await deps.onRefreshCompleted?.(event); } catch { /* telemetry never changes token response */ }
  };

  if (body.grant_type === 'authorization_code') {
    if (!body.code) return oauthError(400, 'invalid_request', 'code is required');
    if (!body.code_verifier) return oauthError(400, 'invalid_request', 'code_verifier is required');

    // Required, not optional: RFC 6749 §3.2.1 obliges a public client to
    // identify itself here, and treating it as optional meant a client that
    // simply omitted it skipped the binding check below entirely.
    if (!body.client_id) return oauthError(400, 'invalid_request', 'client_id is required');

    const record = await consumeCode(deps.store, body.code);
    if (!record) return oauthError(400, 'invalid_grant', 'the code is unknown, used, or expired');
    if (body.client_id !== record.clientId) {
      return oauthError(400, 'invalid_grant', 'the code was issued to a different client');
    }
    if (body.redirect_uri && body.redirect_uri !== record.redirectUri) {
      return oauthError(400, 'invalid_grant', 'redirect_uri does not match the authorization request');
    }
    if (!(await verifyPkce(body.code_verifier, record.codeChallenge))) {
      return oauthError(400, 'invalid_grant', 'code_verifier does not match the code_challenge');
    }

    // A new sign-in starts a new refresh chain; see asStore.ts "refresh chains".
    const chainId = newChainId();
    const refreshRecord = {
      userId: record.userId,
      clientId: record.clientId,
      scope: record.scope,
      resource: record.resource,
      chainId,
    };
    // The D1 chain must exist before this access token can be accepted by the
    // headless endpoint. Production always supplies a ledger.
    let refresh: string;
    try {
      refresh = deps.refreshLedger
        ? await deps.refreshLedger.issue(refreshRecord, now)
        : await issueRefreshToken(deps.store, refreshRecord);
    } catch {
      return oauthError(503, 'temporarily_unavailable', 'token service is temporarily unavailable');
    }
    const { token, expiresInSeconds } = await issueAccessToken(
      deps.store,
      { userId: record.userId, clientId: record.clientId, scope: record.scope, resource: record.resource, chainId, ledger: !!deps.refreshLedger },
      now,
    );
    return json({
      access_token: token,
      token_type: 'Bearer',
      expires_in: expiresInSeconds,
      refresh_token: refresh,
      scope: record.scope,
    }, { status: 200, headers: JSON_HEADERS });
  }

  if (body.grant_type === 'refresh_token') {
    if (!body.refresh_token) {
      await completeRefresh({ outcome: 'rejected', reason: 'missing_refresh_token' });
      return oauthError(400, 'invalid_request', 'refresh_token is required');
    }
    if (!body.client_id) {
      await completeRefresh({ outcome: 'rejected', reason: 'missing_client_id' });
      return oauthError(400, 'invalid_request', 'client_id is required');
    }

    if (deps.refreshLedger) {
      try {
        // Old KV credentials may still be live at cutover. Import only when
        // D1 has no row; a used or revoked legacy credential never rotates.
        const known = await deps.refreshLedger.inspect(body.refresh_token);
        const legacy = !known || known.legacy ? await loadLegacyRefreshToken(deps.store, body.refresh_token) : null;
        if (known?.legacyLineage && known.chainId && await isChainRevoked(deps.store, known.chainId)) {
          await deps.refreshLedger.revoke(known.chainId, now);
          await completeRefresh({ outcome: 'rejected', reason: 'revoked' });
          return oauthError(400, 'invalid_grant', 'this sign-in was revoked; sign in again');
        }
        if (known?.legacy && legacy?.usedAtMs !== undefined) {
          await deps.refreshLedger.revoke(known.chainId, now);
          await completeRefresh({ outcome: 'rejected', reason: 'reused' });
          return oauthError(400, 'invalid_grant', 'this sign-in was revoked; sign in again');
        }
        if (known?.legacy && !legacy && known.usedAtMs === null) {
          await completeRefresh({ outcome: 'rejected', reason: 'expired' });
          return oauthError(400, 'invalid_grant', 'the refresh token is expired');
        }
        if (!known && legacy && legacy.resource === resourceFor(request.url)) {
          if (legacy.chainId && await isChainRevoked(deps.store, legacy.chainId)) {
            await completeRefresh({ outcome: 'rejected', reason: 'revoked', userId: legacy.userId });
            return oauthError(400, 'invalid_grant', 'this sign-in was revoked; sign in again');
          }
          await deps.refreshLedger.importLegacy(body.refresh_token, legacy, now);
        }
        const result = await deps.refreshLedger.rotate(body.refresh_token, body.client_id, resourceFor(request.url), now);
        if (result.status === 'rotated' || result.status === 'retried') {
          const pair = result.pair;
          if (deps.hasUpstreamGrant && !(await deps.hasUpstreamGrant(pair.record.userId))) {
            await completeRefresh({ outcome: 'rejected', reason: 'upstream_grant_missing', userId: pair.record.userId });
            return oauthError(400, 'invalid_grant', UPSTREAM_GRANT_MISSING);
          }
          await publishAccessToken(deps.store, pair.accessToken, {
            userId: pair.record.userId, clientId: pair.record.clientId, scope: pair.record.scope,
            resource: pair.record.resource, chainId: pair.record.chainId, ledger: true,
            expiresAtMs: pair.accessExpiresAtMs,
          }, now);
          await completeRefresh({ outcome: result.status, userId: pair.record.userId, reuseAgeMs: result.reuseAgeMs });
          return json({
            access_token: pair.accessToken,
            token_type: 'Bearer',
            expires_in: Math.max(1, Math.ceil((pair.accessExpiresAtMs - now) / 1000)),
            refresh_token: pair.refreshToken,
            scope: pair.scope,
          }, { status: 200, headers: JSON_HEADERS });
        }
        if (result.status === 'client_mismatch' || result.status === 'reused') {
          try {
            await deps.onChainRevoked?.({ reason: result.status === 'client_mismatch' ? 'client_mismatch' : 'refresh_reused',
              userId: result.record!.userId, clientId: result.record!.clientId });
          } catch { /* telemetry never changes token response */ }
        }
        await completeRefresh({ outcome: 'rejected', reason: result.status,
          userId: 'record' in result ? result.record?.userId : undefined, reuseAgeMs: result.reuseAgeMs });
        return oauthError(400, 'invalid_grant', 'the refresh token is invalid or this sign-in was revoked; sign in again');
      } catch {
        await completeRefresh({ outcome: 'unavailable', reason: 'storage_unavailable' });
        return oauthError(503, 'temporarily_unavailable', 'refresh service is temporarily unavailable');
      }
    }

    const redeemed = await redeemRefreshToken(deps.store, body.refresh_token, now);
    if (redeemed.status === 'unknown') {
      return oauthError(400, 'invalid_grant', 'the refresh token is unknown, used, or expired');
    }
    if (redeemed.status === 'revoked') {
      return oauthError(400, 'invalid_grant', 'this sign-in was revoked; sign in again');
    }
    // A used token presented again, or a live one under another client: either
    // way it is in two hands, so the whole chain goes (asStore.ts "refresh
    // chains"), the legitimate client included. It signs in again.
    const reason: ChainRevokeReason | null =
      redeemed.status === 'reused' ? 'refresh_reused' : body.client_id !== redeemed.record.clientId ? 'client_mismatch' : null;
    if (reason) {
      await revokeChain(deps.store, redeemed.record.chainId, now);
      try {
        await deps.onChainRevoked?.({ reason, userId: redeemed.record.userId, clientId: redeemed.record.clientId });
      } catch {
        // analytics must never change the token response
      }
      return oauthError(
        400,
        'invalid_grant',
        reason === 'refresh_reused'
          ? 'the refresh token was already used; this sign-in has been revoked, sign in again'
          : 'the refresh token was issued to a different client; this sign-in has been revoked',
      );
    }
    if (deps.hasUpstreamGrant && !(await deps.hasUpstreamGrant(redeemed.record.userId))) {
      return oauthError(400, 'invalid_grant', UPSTREAM_GRANT_MISSING);
    }
    // The rotated token starts unused; JSON drops the undefined marker.
    const record = { ...redeemed.record, usedAtMs: undefined };

    // The upstream Atlassian grant is NOT refreshed here. It has its own
    // lifecycle in tokenStore.getAccessToken, driven by actual Confluence
    // calls; tying the two together would refresh Atlassian on a schedule set
    // by an idle agent. Only its presence is checked (hasUpstreamGrant).
    const { token, expiresInSeconds } = await issueAccessToken(
      deps.store,
      { userId: record.userId, clientId: record.clientId, scope: record.scope, resource: record.resource, chainId: record.chainId },
      now,
    );
    const refresh = await issueRefreshToken(deps.store, record);
    return json({
      access_token: token,
      token_type: 'Bearer',
      expires_in: expiresInSeconds,
      refresh_token: refresh,
      scope: record.scope,
    }, { status: 200, headers: JSON_HEADERS });
  }

  return oauthError(400, 'unsupported_grant_type', 'supported: authorization_code, refresh_token');
}

export { ACCESS_TOKEN_TTL_SECONDS, loadPending };
