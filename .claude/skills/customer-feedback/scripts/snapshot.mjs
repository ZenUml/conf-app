#!/usr/bin/env node
// Reads the conf-followup-collector feedback snapshot (D1 conf-followup-ops) and decides, per source, whether the
// snapshot may replace a live query for a date window, and which records to read in the original system.
// No dependencies; node >= 20. Tests: snapshot.node-test.mjs (node --test).
//
//   node snapshot.mjs plan [--from YYYY-MM-DD --to YYYY-MM-DD] [--tz Australia/Melbourne] [--now ISO] [--rows FILE]
//   node snapshot.mjs sql  [--from ... --to ... --tz ...]
//
// plan without --rows reads D1 with the long-lived D1 Read token the conf-app skill's d1_query.sh uses
// (~/.config/zenuml/d1-readonly.json, or CONF_APP_D1_API_TOKEN + CONF_APP_D1_ACCOUNT_ID; database id fixed below).
// Without that token it tries `wrangler d1 execute --remote` (CLOUDFLARE_API_TOKEN or `wrangler login`).
// plan --rows FILE reads {"status":[...],"items":[...]}: the results of the two statements `sql` prints, run any other
// read-only way (for example the Cloudflare MCP d1_database_query tool). Output: one JSON object on stdout.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DB_NAME = "conf-followup-ops";
export const DB_ID = "15e098ca-03a6-4ef7-9f25-cca30da81ac6";
export const SOURCES = ["marketplace_feedback", "jsm_zen", "gmail_support"];
export const MAX_AGE_HOURS = 26;
// Gmail occurred_at moves when a thread's historyId changes only from the first collector run after the upsert fix
// (PR "customer-feedback reads the collector snapshot"). Before this instant a reply on an older thread left no trace,
// and the first backfill stamped every thread with the backfill time, so earlier windows go live.
export const GMAIL_TRACKED_SINCE = "2026-12-08T00:00:00Z";
const HOUR = 3600e3;

// --- time -------------------------------------------------------------------------------------------------------

function tzOffsetMs(utcMs, tz) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** UTC instant (ms) of local midnight at the start of `date` (YYYY-MM-DD) in `tz`. */
export function localMidnightUtc(date, tz) {
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - tzOffsetMs(guess, tz);
  t = guess - tzOffsetMs(t, tz);
  return t;
}

export function localDate(utcMs, tz) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(utcMs));
}

const addDays = (date, n) => new Date(Date.UTC(...date.split("-").map((v, i) => (i === 1 ? v - 1 : +v))) + n * 864e5).toISOString().slice(0, 10);
const utcDate = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Window of whole local days, from..to inclusive. Default: the last seven complete days before `now`. */
export function resolveWindow({ from, to, tz = "Australia/Melbourne", now = Date.now() }) {
  if (!to) to = addDays(localDate(now, tz), -1);
  if (!from) from = addDays(to, -6);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new Error(`bad window ${from}..${to}`);
  const startMs = localMidnightUtc(from, tz);
  const endMs = localMidnightUtc(addDays(to, 1), tz);
  return { from, to, tz, start_utc: new Date(startMs).toISOString(), end_utc: new Date(endMs).toISOString(), startMs, endMs };
}

/** Parses the mixed formats in feedback_item.occurred_at: ISO with Z, ISO with +hhmm (JSM), or a bare date. */
export function parseInstant(s) {
  if (!s) return NaN;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Date.parse(`${s}T00:00:00Z`);
  return Date.parse(String(s).replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
}

// --- SQL --------------------------------------------------------------------------------------------------------

export function statements(win) {
  const since = win.start_utc.replace(/'/g, "");
  return {
    status: "SELECT source,status,record_count,pages_read,complete,newest_record_at,detail,window_from,window_to,checked_at FROM source_status WHERE (source,checked_at) IN (SELECT source,MAX(checked_at) FROM source_status GROUP BY source)",
    // Every run re-reads its whole 35-day window, so a record dated inside the requested window was last seen after it began.
    // Gmail candidates need occurred_at >= start anyway; filtering them here keeps the result small (its values are Z ISO).
    items: `SELECT source,source_id,occurred_at,product,cloud_id,kind,text,meta,first_seen_at,last_seen_at FROM feedback_item WHERE last_seen_at >= '${since}' AND (source <> 'gmail_support' OR occurred_at >= '${since}') ORDER BY source,occurred_at`,
  };
}

// --- plan -------------------------------------------------------------------------------------------------------

/** Why the snapshot of one source cannot stand in for a live query; empty when it can. */
export function liveReasons(source, st, win, nowMs) {
  if (!st) return ["no source_status row"];
  const r = [];
  if (!["ok", "empty"].includes(st.status)) r.push(`status ${st.status}${st.detail ? ` (${st.detail})` : ""}`);
  if (Number(st.complete) !== 1) r.push("incomplete run (complete = 0)");
  const checked = parseInstant(st.checked_at);
  if (!(nowMs - checked <= MAX_AGE_HOURS * HOUR)) r.push(`stale: checked ${st.checked_at}, older than ${MAX_AGE_HOURS} h`);
  if (!(checked >= win.endMs)) r.push(`checked ${st.checked_at}, before the window end ${win.end_utc}`);
  if (!(st.window_from <= utcDate(win.startMs))) r.push(`snapshot window starts ${st.window_from}, after the requested start`);
  if (source === "gmail_support" && win.startMs < Date.parse(GMAIL_TRACKED_SINCE)) {
    r.push(`Gmail change tracking starts ${GMAIL_TRACKED_SINCE}; an earlier window cannot see replies on older threads`);
  }
  return r;
}

const meta = (row) => { try { return JSON.parse(row.meta ?? "null") ?? {}; } catch { return {}; } };

function candidates(source, rows, win) {
  const mine = rows.filter((r) => r.source === source);
  if (source === "marketplace_feedback") {
    // The export gives a date with no time zone, so the first and last UTC dates may hold records outside a local window.
    const first = utcDate(win.startMs), last = utcDate(win.endMs - 1);
    return mine.filter((r) => r.occurred_at >= first && r.occurred_at.slice(0, 10) <= last).map((r) => ({
      source_id: r.source_id, date: r.occurred_at.slice(0, 10), boundary_date: [first, last].includes(r.occurred_at.slice(0, 10)),
      product: r.product, cloud_id: r.cloud_id, kind: r.kind, text: r.text, reason: meta(r).reason ?? null, reason_key: meta(r).reasonKey ?? null,
    }));
  }
  if (source === "jsm_zen") {
    // occurred_at = latest `updated`. A ticket updated in the window and again later is still a candidate: read it.
    return mine.flatMap((r) => {
      const updated = parseInstant(r.occurred_at), created = parseInstant(meta(r).created);
      const createdIn = created >= win.startMs && created < win.endMs;
      if (!(updated >= win.startMs) && !createdIn) return [];
      return [{ source_id: r.source_id, status: r.kind, updated: r.occurred_at, created: meta(r).created ?? null, created_in_window: createdIn, updated_in_window: updated >= win.startMs && updated < win.endMs }];
    });
  }
  // gmail_support: occurred_at = run that first saw the thread or saw its historyId change. Read each, judge by message dates.
  return mine.filter((r) => parseInstant(r.occurred_at) >= win.startMs).map((r) => ({ source_id: r.source_id, changed_seen_at: r.occurred_at, first_seen_at: r.first_seen_at }));
}

export function buildPlan({ statusRows, itemRows, win, nowMs, error }) {
  const sources = SOURCES.map((source) => {
    const st = (statusRows ?? []).find((s) => s.source === source) ?? null;
    const reasons = error ? [`snapshot unreadable: ${error}`] : liveReasons(source, st, win, nowMs);
    const mode = reasons.length ? "live" : "snapshot";
    const out = { source, mode, live_reasons: reasons, snapshot: st && { status: st.status, complete: Number(st.complete), record_count: st.record_count, window_from: st.window_from, window_to: st.window_to, checked_at: st.checked_at } };
    if (mode === "snapshot") {
      out.candidates = candidates(source, itemRows ?? [], win);
      out.candidate_count = out.candidates.length;
    }
    return out;
  });
  const { startMs, endMs, ...window } = win;
  return { window, now: new Date(nowMs).toISOString(), database: DB_NAME, sources };
}

// --- D1 through the read-only API token -------------------------------------------------------------------------

/** The D1 Read token and account id; null when none is configured. The config's own database_id (prod) is ignored. */
export function loadToken(env = process.env, read = readFileSync, home = homedir()) {
  if (env.CONF_APP_D1_API_TOKEN || env.CONF_APP_D1_ACCOUNT_ID) {
    if (!env.CONF_APP_D1_API_TOKEN || !env.CONF_APP_D1_ACCOUNT_ID) throw new Error("set both CONF_APP_D1_API_TOKEN and CONF_APP_D1_ACCOUNT_ID");
    return { api_token: env.CONF_APP_D1_API_TOKEN, account_id: env.CONF_APP_D1_ACCOUNT_ID };
  }
  const path = env.CONF_APP_D1_READONLY_CONFIG || join(home, ".config/zenuml/d1-readonly.json");
  let data;
  try { data = JSON.parse(read(path, "utf8")); } catch { return null; }
  if (!data?.api_token || !data?.account_id) throw new Error(`${path} needs api_token and account_id`);
  return { api_token: data.api_token, account_id: data.account_id };
}

export async function apiQuery(sql, cred, doFetch = fetch) {
  const res = await doFetch(`https://api.cloudflare.com/client/v4/accounts/${cred.account_id}/d1/database/${DB_ID}/query`, {
    method: "POST", headers: { Authorization: `Bearer ${cred.api_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ sql }),
  });
  if (!res.ok) throw new Error(`D1 API HTTP ${res.status}${res.status === 401 || res.status === 403 ? " (check the D1 Read token and its account scope)" : ""}`);
  const body = await res.json();
  if (!body?.success || !Array.isArray(body.result)) throw new Error("D1 API reported failure");
  return body.result[0]?.results ?? [];
}

export async function defaultQuery(sql, { env = process.env, read = readFileSync, home = homedir(), doFetch = fetch, run = execFileSync } = {}) {
  const cred = loadToken(env, read, home);
  return cred ? apiQuery(sql, cred, doFetch) : wranglerQuery(sql, run);
}

// --- D1 through wrangler (fallback) ----------------------------------------------------------------------------------------

/** The JSON array in wrangler's stdout, which may carry banner or warning lines first. */
export function parseWranglerJson(text) {
  for (const m of text.matchAll(/^\[/gm)) {
    try { const v = JSON.parse(text.slice(m.index)); if (Array.isArray(v)) return v; } catch { /* try the next [ */ }
  }
  return null;
}

function repoRoot() {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (dir !== dirname(dir)) { if (existsSync(join(dir, "workers/followup-collector/wrangler.toml"))) return dir; dir = dirname(dir); }
  throw new Error("workers/followup-collector/wrangler.toml not found above the script");
}

export function wranglerQuery(sql, run = execFileSync) {
  const root = repoRoot();
  const local = join(root, "node_modules/.bin/wrangler");
  const [cmd, pre] = existsSync(local) ? [local, []] : ["npx", ["wrangler"]];
  let out;
  try {
    out = run(cmd, [...pre, "d1", "execute", DB_NAME, "--remote", "--json", "--config", "workers/followup-collector/wrangler.toml", "--command", sql],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120e3 });
  } catch (e) {
    const msg = String(e.stdout || "") + String(e.stderr || "") || e.message;
    const hint = /CLOUDFLARE_API_TOKEN|Not logged in|auth token/i.test(msg) ? "wrangler not authenticated (set CLOUDFLARE_API_TOKEN or run wrangler login)" : msg.replace(/\s+/g, " ").trim().slice(-200);
    throw new Error(hint);
  }
  const payload = parseWranglerJson(out);
  if (!payload?.[0]?.success) throw new Error("wrangler returned no successful JSON result");
  return payload[0].results ?? [];
}

// --- CLI --------------------------------------------------------------------------------------------------------

export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const a = { cmd };
  for (let i = 0; i < rest.length; i += 2) {
    const k = rest[i]?.replace(/^--/, "");
    if (!["from", "to", "tz", "now", "rows"].includes(k) || rest[i + 1] === undefined) throw new Error(`unknown or valueless option ${rest[i]}`);
    a[k] = rest[i + 1];
  }
  return a;
}

export async function main(argv, { query = defaultQuery, read = (f) => readFileSync(resolve(f), "utf8") } = {}) {
  const a = parseArgs(argv);
  const nowMs = a.now ? Date.parse(a.now) : Date.now();
  const win = resolveWindow({ from: a.from, to: a.to, tz: a.tz, now: nowMs });
  const sql = statements(win);
  if (a.cmd === "sql") return { window: (({ startMs, endMs, ...w }) => w)(win), statements: sql };
  if (a.cmd !== "plan") throw new Error("usage: snapshot.mjs plan|sql [--from D --to D --tz TZ --now ISO --rows FILE]");
  let statusRows, itemRows, error;
  try {
    if (a.rows) ({ status: statusRows, items: itemRows } = JSON.parse(read(a.rows)));
    else { statusRows = await query(sql.status); itemRows = await query(sql.items); }
    if (!Array.isArray(statusRows) || !Array.isArray(itemRows)) throw new Error("rows file needs arrays \"status\" and \"items\"");
  } catch (e) {
    error = e.message;
  }
  return buildPlan({ statusRows, itemRows, win, nowMs, error });
}

// Compare real paths: a symlinked invocation path (macOS /var -> /private/var, a skill link) otherwise skips main silently.
const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (process.argv[1] && isMain) {
  main(process.argv.slice(2)).then(
    (out) => process.stdout.write(JSON.stringify(out, null, 2) + "\n"),
    (e) => { process.stderr.write(`snapshot.mjs: ${e.message}\n`); process.exit(2); });
}
