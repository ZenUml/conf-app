// Headless MCP sessions for analytics (MCP tracking v1 §2.2), kept in D1
// McpHeadlessSession (migration 0042).
//
// WHY D1 AND NOT KV. v1 kept a client's last session in KV and decided
// "continue or mint" with a read, then a write. Two things broke that in
// production (2026-12-06/07): a host that opens several connections at once
// sent five initializes in the same second, and each read saw no session and
// minted its own; and one OAuth client used by several clientInfo versions
// kept one slot, so alternating versions overwrote each other and every
// reconnect looked new. Here one UPSERT per initialize decides atomically, and
// a session is kept per (user, OAuth client, clientInfo).
//
// The account id is stored as a hash. The session id itself is stored: it is
// no credential, and a tool call that drops the header is filed under it.

import { hashSessionId, mintSessionId, type McpClientInfo } from '../mcpAnalytics';

/**
 * A re-initialize this soon after the session's last activity (its initialize
 * or, since migration 0043, its latest tool call), from the same OAuth client
 * reporting the same clientInfo, continues that session: same id, no second
 * `agent_link_mcp_initialized`. Hosts re-run the handshake on every reconnect
 * (8,661 initializes from 57 users in 30 days to 2026-12-04), which made the
 * event a reconnect counter rather than a session counter. Two parallel
 * sessions of one client share an id within the window; that undercount is
 * the price of not keeping per-connection state.
 *
 * A different clientInfo version or a different OAuth client is a different
 * session even seconds apart, and that is right: on 2026-12-07/08 such pairs
 * were separate installs running side by side (claude-code 2.1.339-ccs,
 * 2.1.339 and 2.1.340-ccs alternating hour by hour on one OAuth client; two
 * DCR registrations of claude-code 2.1.337 initializing 8 s apart), not one
 * process reconnecting.
 */
export const SESSION_IDLE_MS = 30 * 60 * 1000;
/** Rows older than this are deleted when the same user opens a session. */
const SESSION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

interface SessionStatement {
  bind(...values: unknown[]): SessionStatement;
  first<T = unknown>(): Promise<T | null>;
  run(): Promise<unknown>;
}

export interface SessionDb {
  prepare(sql: string): SessionStatement;
}

/** How a tool call's session was found: `mcp_session_source`. */
export type SessionSource = 'header' | 'last_session' | 'started_by_call' | 'none';

async function userKeyOf(userId: string): Promise<string> {
  return hashSessionId(`mcp-user\n${userId}`);
}

/**
 * Open or continue this client's session, atomically: of any number of
 * concurrent initializes inside the window, one mints and the rest get its id.
 * Without D1, or when it fails, every initialize is a new session.
 */
export async function openSession(
  db: SessionDb | undefined,
  userId: string,
  oauthClientId: string,
  info: McpClientInfo,
  nowMs: number,
): Promise<{ sessionId: string; isNew: boolean }> {
  const candidate = mintSessionId(info);
  if (!db) return { sessionId: candidate, isNew: true };
  try {
    const userKey = await userKeyOf(userId);
    // SET expressions read the row as it was before this statement, so
    // `sessionId` and `lastInitAt` below are the stored values. ABS: two
    // isolates' clocks can disagree by a few milliseconds.
    const row = await db.prepare(
      `INSERT INTO McpHeadlessSession (userKey, oauthClientId, clientName, clientVersion, sessionId, lastInitAt)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT (userKey, oauthClientId, clientName, clientVersion) DO UPDATE SET
         sessionId = CASE WHEN ABS(?6 - lastInitAt) < ?7 THEN sessionId ELSE excluded.sessionId END,
         lastInitAt = MAX(lastInitAt, ?6)
       RETURNING sessionId`,
    ).bind(userKey, oauthClientId, info.name, info.version, candidate, nowMs, SESSION_IDLE_MS).first<{ sessionId: string }>();
    await db.prepare('DELETE FROM McpHeadlessSession WHERE userKey = ?1 AND lastInitAt < ?2')
      .bind(userKey, nowMs - SESSION_RETENTION_MS).run();
    const sessionId = row?.sessionId ?? candidate;
    return { sessionId, isNew: sessionId === candidate };
  } catch {
    return { sessionId: candidate, isNew: true };
  }
}

/** A call is activity: it keeps its session inside the idle window. */
async function touchSession(db: SessionDb, userKey: string, sessionId: string, nowMs: number): Promise<void> {
  await db.prepare('UPDATE McpHeadlessSession SET lastInitAt = MAX(lastInitAt, ?3) WHERE userKey = ?1 AND sessionId = ?2')
    .bind(userKey, sessionId, nowMs).run();
}

/**
 * The client behind an OAuth client with no session on record: the name its
 * registration maps to, else the client this user last ran under a matching
 * name from another registration (a host that registered again, as kiro did on
 * 2026-12-07), else unknown. Any of them still opens a session.
 */
async function clientForRegistration(db: SessionDb, userKey: string, registrationName: string | undefined): Promise<McpClientInfo> {
  const known = clientFromRegistration(registrationName);
  if (known) return known;
  if (registrationName) {
    const seen = await db.prepare(
      `SELECT clientName, clientVersion FROM McpHeadlessSession WHERE userKey = ?1 AND LOWER(clientName) = LOWER(?2)
       ORDER BY lastInitAt DESC LIMIT 1`,
    ).bind(userKey, registrationName).first<{ clientName: string; clientVersion: string }>();
    if (seen) return { name: seen.clientName, version: seen.clientVersion };
  }
  return { name: 'unknown', version: 'unknown' };
}

/**
 * The session a tools/call belongs to: the header a compliant client echoes;
 * else this OAuth client's latest session while it is inside the idle window;
 * else a session the call starts, named after the client of that stale session
 * or after the token's registration. Only a D1 failure leaves a call with
 * none. Every call moves its session's activity time.
 */
export async function sessionForCall(
  db: SessionDb | undefined,
  userId: string,
  oauthClientId: string,
  headerSessionId: string | undefined,
  registrationName: string | undefined,
  nowMs: number,
): Promise<{ sessionId?: string; source: SessionSource }> {
  if (!db) return headerSessionId ? { sessionId: headerSessionId, source: 'header' } : { source: 'none' };
  try {
    const userKey = await userKeyOf(userId);
    if (headerSessionId) {
      await touchSession(db, userKey, headerSessionId, nowMs).catch(() => undefined);
      return { sessionId: headerSessionId, source: 'header' };
    }
    const last = await db.prepare(
      `SELECT sessionId, clientName, clientVersion, lastInitAt FROM McpHeadlessSession WHERE userKey = ?1 AND oauthClientId = ?2
       ORDER BY lastInitAt DESC LIMIT 1`,
    ).bind(userKey, oauthClientId).first<{ sessionId: string; clientName: string; clientVersion: string; lastInitAt: number }>();
    if (last && Math.abs(nowMs - last.lastInitAt) < SESSION_IDLE_MS) {
      await touchSession(db, userKey, last.sessionId, nowMs);
      return { sessionId: last.sessionId, source: 'last_session' };
    }
    // 2026-12-07 21:44: a kiro read_diagram 3.5 h after its initialize came on
    // a token from a new DCR registration, found no session, and went unnamed.
    const info = last
      ? { name: last.clientName, version: last.clientVersion }
      : await clientForRegistration(db, userKey, registrationName);
    const started = await openSession(db, userId, oauthClientId, info, nowMs);
    return { sessionId: started.sessionId, source: 'started_by_call' };
  } catch {
    return headerSessionId ? { sessionId: headerSessionId, source: 'header' } : { source: 'none' };
  }
}

/** Remember the site a call targeted, so this user's next initialize can name it. */
export async function noteSite(db: SessionDb | undefined, userId: string, sessionId: string, cloudId: string, nowMs: number): Promise<void> {
  if (!db) return;
  try {
    await db.prepare(
      'UPDATE McpHeadlessSession SET cloudId = ?3, cloudIdAt = ?4 WHERE userKey = ?1 AND sessionId = ?2',
    ).bind(await userKeyOf(userId), sessionId, cloudId, nowMs).run();
  } catch {
    // analytics only
  }
}

/**
 * Claim the one report of this session's site. True for the first caller
 * only: the initialize that names a site, or else the session's first call
 * that does. False when the session is not on record (another install's
 * initialize replaced it) or D1 fails, so a site is never reported twice.
 */
export async function claimSiteReport(db: SessionDb | undefined, userId: string, sessionId: string): Promise<boolean> {
  if (!db) return false;
  try {
    const row = await db.prepare(
      `UPDATE McpHeadlessSession SET siteSessionId = ?2
       WHERE userKey = ?1 AND sessionId = ?2 AND siteSessionId IS NOT ?2 RETURNING sessionId`,
    ).bind(await userKeyOf(userId), sessionId).first<{ sessionId: string }>();
    return row !== null;
  } catch {
    return false;
  }
}

/** The site this user's most recent tool call targeted, from any client. */
export async function lastSiteOf(db: SessionDb | undefined, userId: string): Promise<string | undefined> {
  if (!db) return undefined;
  try {
    const row = await db.prepare(
      `SELECT cloudId FROM McpHeadlessSession WHERE userKey = ?1 AND cloudId IS NOT NULL
       ORDER BY cloudIdAt DESC LIMIT 1`,
    ).bind(await userKeyOf(userId)).first<{ cloudId: string }>();
    return row?.cloudId ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * The MCP client a DCR registration name stands for, for a call with no
 * session to read clientInfo from. Only names seen in production, matched to
 * the clientInfo name the same host sends at initialize; anything else stays
 * unknown rather than mixing registration names into `mcp_client_name`.
 */
const CLIENT_BY_REGISTRATION: ReadonlyArray<[RegExp, string]> = [
  [/^Claude Code\b/, 'claude-code'],
  [/^Cursor$/, 'cursor-vscode'],
  [/^kiro$/, 'kiro'],
];

export function clientFromRegistration(registrationName: string | undefined): McpClientInfo | undefined {
  if (!registrationName) return undefined;
  const hit = CLIENT_BY_REGISTRATION.find(([re]) => re.test(registrationName));
  return hit ? { name: hit[1], version: 'unknown' } : undefined;
}
