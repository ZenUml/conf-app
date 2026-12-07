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
 * A re-initialize this soon after the last one, from the same OAuth client
 * reporting the same clientInfo, continues that session: same id, no second
 * `agent_link_mcp_initialized`. Hosts re-run the handshake on every reconnect
 * (8,661 initializes from 57 users in 30 days to 2026-12-04), which made the
 * event a reconnect counter rather than a session counter. Two parallel
 * sessions of one client share an id within the window; that undercount is
 * the price of not keeping per-connection state.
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

/**
 * The session a tools/call belongs to: the header a compliant client echoes;
 * else this OAuth client's latest session on record; else, when `inferred`
 * names the client, a session the call starts, so a client that never
 * initialized since we began recording (a connection opened before the
 * deploy) still has its calls grouped and named.
 */
export async function sessionForCall(
  db: SessionDb | undefined,
  userId: string,
  oauthClientId: string,
  headerSessionId: string | undefined,
  inferred: McpClientInfo | undefined,
  nowMs: number,
): Promise<{ sessionId?: string; source: SessionSource }> {
  if (headerSessionId) return { sessionId: headerSessionId, source: 'header' };
  if (!db) return { source: 'none' };
  try {
    const last = await db.prepare(
      `SELECT sessionId FROM McpHeadlessSession WHERE userKey = ?1 AND oauthClientId = ?2
       ORDER BY lastInitAt DESC LIMIT 1`,
    ).bind(await userKeyOf(userId), oauthClientId).first<{ sessionId: string }>();
    if (last?.sessionId) return { sessionId: last.sessionId, source: 'last_session' };
  } catch {
    return { source: 'none' };
  }
  if (!inferred) return { source: 'none' };
  const started = await openSession(db, userId, oauthClientId, inferred, nowMs);
  return { sessionId: started.sessionId, source: 'started_by_call' };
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
];

export function clientFromRegistration(registrationName: string | undefined): McpClientInfo | undefined {
  if (!registrationName) return undefined;
  const hit = CLIENT_BY_REGISTRATION.find(([re]) => re.test(registrationName));
  return hit ? { name: hit[1], version: 'unknown' } : undefined;
}
