// The shadow MCP write quota (pricing plan B, owner-approved 2026-12-06):
// count headless writes per Confluence site and say, on each write event,
// whether a quota WOULD have refused it. It never refuses anything and never
// changes what the agent gets back; the numbers decide whether to turn it on.
//
// THE RULE BEING MEASURED. Reads stay free. A site writes without limit for
// `trialDays` after its first counted write, then gets `monthlyWriteLimit`
// writes per UTC calendar month; past that a write would be refused unless the
// site has ZenUML Full. Both numbers live in KV_FEATURE_FLAGS under
// WRITE_QUOTA_CONFIG_KEY, so they can change without a deploy.
//
// WHAT COUNTS. The four headless write tools (create/update diagram and page),
// and only when the call changed Confluence (`result` 'added' or 'updated').
// A 'conflict' placed nothing and 'already_present' is a retry of a create
// that already counted. The relay's update_diagram (mcpTools.ts) is not
// counted: it needs a person with the page open in the macro's own fullscreen
// editor, which applies and saves the edit through Forge, so it is live
// collaboration on one bound diagram rather than unattended agent writing. If
// it ever needs a limit, that editor already has the Forge license context and
// can gate there; this counter is for the path that has none.
//
// STORAGE. D1 McpWriteUsage, one row per (cloudId, month), incremented by a
// single UPSERT, so concurrent writes are not lost. A failed read or write
// costs the properties, never the call.
//
// FULL IS APPROXIMATED. The headless path runs on a 3LO grant, so no Forge
// license reaches it. "Has Full" here means a ForgeInstallation row with the
// Full appId exists for the site. That row survives uninstall and says nothing
// about the license state, so it overstates who has Full; when the read fails
// the status is 'unknown' and `quota_would_block` is left out rather than
// guessed.
//
// WHERE A BLOCK WOULD GO. Not built. A real gate would run in headlessMcp.ts
// tools/call before callHeadlessTool for a WRITE_TOOLS name, read this month's
// count without incrementing, and throw a HeadlessToolError; it would need a
// trusted Full entitlement (pricing report §5.3) first, not the approximation.

/** Our own Full app id (macroIdentity.ts VARIANTS), not tenant data. */
const FULL_APP_ID = 'd9e4002b-120b-426b-834b-402a4a5adce7';
const DAY_MS = 24 * 60 * 60 * 1000;

export const WRITE_QUOTA_CONFIG_KEY = 'mcp-write-quota:config';

export interface WriteQuotaConfig {
  monthlyWriteLimit: number;
  trialDays: number;
}

export const DEFAULT_WRITE_QUOTA: WriteQuotaConfig = { monthlyWriteLimit: 30, trialDays: 30 };

export type FullInstallStatus = 'installed' | 'not_installed' | 'unknown';

export interface WriteQuotaSnapshot {
  /** This write's position in the site's month, counting itself. */
  monthWriteCount: number;
  inTrial: boolean;
  fullStatus: FullInstallStatus;
  /** Undefined when only the Full status could decide it and that is unknown. */
  wouldBlock?: boolean;
}

interface QuotaStatement {
  bind(...values: unknown[]): QuotaStatement;
  first<T = unknown>(): Promise<T | null>;
}

export interface WriteQuotaEnv {
  DB?: {
    prepare(sql: string): QuotaStatement;
    batch?<T = unknown>(statements: QuotaStatement[]): Promise<{ results?: T[] }[]>;
  };
  KV_FEATURE_FLAGS?: { get(key: string): Promise<string | null> };
}

const COUNTED_TOOLS = new Set(['create_diagram', 'update_diagram', 'create_page', 'update_page']);
const COUNTED_RESULTS = new Set(['added', 'updated']);

export function countsAsWrite(tool: string, value: unknown): boolean {
  const result = (value as { result?: unknown } | null)?.result;
  return COUNTED_TOOLS.has(tool) && typeof result === 'string' && COUNTED_RESULTS.has(result);
}

/** `YYYY-MM` in UTC. */
export function monthOf(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 7);
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback;
}

/** `{ "monthlyWriteLimit"?: n, "trialDays"?: n }`; a missing or invalid field keeps its default. */
export function parseWriteQuotaConfig(raw: string | null): WriteQuotaConfig {
  let value: Record<string, unknown> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = parsed as Record<string, unknown>;
  } catch {
    // an unreadable config measures against the defaults
  }
  return {
    monthlyWriteLimit: positiveInt(value.monthlyWriteLimit, DEFAULT_WRITE_QUOTA.monthlyWriteLimit),
    trialDays: positiveInt(value.trialDays, DEFAULT_WRITE_QUOTA.trialDays),
  };
}

export function isInTrial(firstWriteAtMs: number, nowMs: number, trialDays: number): boolean {
  return nowMs - firstWriteAtMs < trialDays * DAY_MS;
}

export function wouldBlock(
  monthWriteCount: number,
  inTrial: boolean,
  fullStatus: FullInstallStatus,
  limit: number,
): boolean | undefined {
  if (inTrial || monthWriteCount <= limit) return false;
  if (fullStatus === 'unknown') return undefined;
  return fullStatus === 'not_installed';
}

async function readConfig(env: WriteQuotaEnv): Promise<WriteQuotaConfig> {
  try {
    return parseWriteQuotaConfig((await env.KV_FEATURE_FLAGS?.get(WRITE_QUOTA_CONFIG_KEY)) ?? null);
  } catch {
    return DEFAULT_WRITE_QUOTA;
  }
}

async function readFullStatus(db: NonNullable<WriteQuotaEnv['DB']>, cloudId: string): Promise<FullInstallStatus> {
  try {
    // Both appId spellings: the bare id, and the ARI an install event may carry.
    const row = await db
      .prepare('SELECT 1 AS hit FROM ForgeInstallation WHERE cloudId = ?1 AND appId IN (?2, ?3) LIMIT 1')
      .bind(cloudId, FULL_APP_ID, `ari:cloud:ecosystem::app/${FULL_APP_ID}`)
      .first();
    return row ? 'installed' : 'not_installed';
  } catch {
    return 'unknown';
  }
}

/** Count one write and return its quota position; undefined when it does not count or the count failed. */
export async function recordWrite(
  env: WriteQuotaEnv,
  tool: string,
  cloudId: string | undefined,
  value: unknown,
  nowMs: number,
): Promise<WriteQuotaSnapshot | undefined> {
  const db = env.DB;
  if (!db?.batch || !cloudId || !countsAsWrite(tool, value)) return undefined;
  const now = new Date(nowMs).toISOString();
  const [counted, fullStatus, config] = await Promise.all([
    db.batch<{ writeCount?: unknown; firstWriteAt?: unknown }>([
      db.prepare(
        `INSERT INTO McpWriteUsage (cloudId, month, writeCount, firstWriteAt, lastWriteAt)
         VALUES (?1, ?2, 1, ?3, ?3)
         ON CONFLICT(cloudId, month) DO UPDATE SET writeCount = writeCount + 1, lastWriteAt = excluded.lastWriteAt
         RETURNING writeCount`,
      ).bind(cloudId, monthOf(nowMs), now),
      db.prepare('SELECT MIN(firstWriteAt) AS firstWriteAt FROM McpWriteUsage WHERE cloudId = ?1').bind(cloudId),
    ]).catch(() => undefined),
    readFullStatus(db, cloudId),
    readConfig(env),
  ]);
  const monthWriteCount = counted?.[0]?.results?.[0]?.writeCount;
  const firstWriteAtMs = Date.parse(String(counted?.[1]?.results?.[0]?.firstWriteAt));
  if (typeof monthWriteCount !== 'number' || !Number.isFinite(firstWriteAtMs)) return undefined;
  const inTrial = isInTrial(firstWriteAtMs, nowMs, config.trialDays);
  return {
    monthWriteCount,
    inTrial,
    fullStatus,
    wouldBlock: wouldBlock(monthWriteCount, inTrial, fullStatus, config.monthlyWriteLimit),
  };
}

/** The write-event properties; every key absent when there is no snapshot. */
export function writeQuotaProps(quota: WriteQuotaSnapshot | undefined): Record<string, unknown> {
  if (!quota) return {};
  return {
    quota_month_write_count: quota.monthWriteCount,
    quota_in_trial: quota.inTrial,
    quota_full_status: quota.fullStatus,
    quota_would_block: quota.wouldBlock,
  };
}
