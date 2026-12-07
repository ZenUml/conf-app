// node --test .claude/skills/customer-feedback/scripts/snapshot.node-test.mjs  (synthetic data only)
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { apiQuery, buildPlan, defaultQuery, loadToken, main, parseInstant, parseWranglerJson, resolveWindow, wranglerQuery, DB_ID, GMAIL_TRACKED_SINCE } from "./snapshot.mjs";

const NOW = Date.parse("2026-12-20T00:37:00Z"); // 11:37 on 2026-12-20 in Melbourne (AEDT, +11)
const WIN = resolveWindow({ tz: "Australia/Melbourne", now: NOW }); // 2026-12-13 .. 2026-12-19
const fresh = (source, extra = {}) => ({ source, status: "ok", record_count: 3, pages_read: 1, complete: 1, detail: null, window_from: "2026-11-15", window_to: "2026-12-19", checked_at: "2026-12-19T22:15:30Z", ...extra });
const ALL_FRESH = [fresh("marketplace_feedback"), fresh("jsm_zen"), fresh("gmail_support")];
const src = (plan, s) => plan.sources.find((x) => x.source === s);

test("default window is the last seven complete local days, as UTC instants", () => {
  assert.equal(WIN.from, "2026-12-13");
  assert.equal(WIN.to, "2026-12-19");
  assert.equal(WIN.start_utc, "2026-12-12T13:00:00.000Z");
  assert.equal(WIN.end_utc, "2026-12-19T13:00:00.000Z");
});

test("window across the Melbourne DST change uses each day's own offset", () => {
  const w = resolveWindow({ from: "2026-10-01", to: "2026-10-07", tz: "Australia/Melbourne" }); // DST starts 2026-10-04
  assert.equal(w.start_utc, "2026-09-30T14:00:00.000Z");
  assert.equal(w.end_utc, "2026-10-07T13:00:00.000Z");
});

test("parses JSM +hhmm offsets, Z instants and bare dates", () => {
  assert.equal(parseInstant("2026-12-06T22:44:44.277+1100"), Date.parse("2026-12-06T11:44:44.277Z"));
  assert.equal(parseInstant("2026-12-06T11:44:44Z"), Date.parse("2026-12-06T11:44:44Z"));
  assert.equal(parseInstant("2026-12-06"), Date.parse("2026-12-06T00:00:00Z"));
  assert.ok(Number.isNaN(parseInstant(null)));
});

test("a fresh, complete snapshot is used for all three sources", () => {
  const plan = buildPlan({ statusRows: ALL_FRESH, itemRows: [], win: WIN, nowMs: NOW });
  assert.deepEqual(plan.sources.map((s) => [s.source, s.mode, s.candidate_count]), [["marketplace_feedback", "snapshot", 0], ["jsm_zen", "snapshot", 0], ["gmail_support", "snapshot", 0]]);
  assert.ok(Date.parse(GMAIL_TRACKED_SINCE) <= WIN.startMs);
});

test("each failing condition sends only that source live, with its reason", () => {
  const cases = [
    [{ checked_at: "2026-12-18T22:00:00Z" }, /stale/],
    [{ status: "partial", complete: 0 }, /status partial/],
    [{ status: "failed", complete: 0, detail: "HTTP 401" }, /HTTP 401/],
    [{ status: "missing", complete: 0 }, /status missing/],
    [{ window_from: "2026-12-14" }, /window starts 2026-12-14/],
  ];
  for (const [extra, re] of cases) {
    const plan = buildPlan({ statusRows: [fresh("marketplace_feedback", extra), fresh("jsm_zen"), fresh("gmail_support")], itemRows: [], win: WIN, nowMs: NOW });
    assert.equal(src(plan, "marketplace_feedback").mode, "live", JSON.stringify(extra));
    assert.match(src(plan, "marketplace_feedback").live_reasons.join(" | "), re);
    assert.equal(src(plan, "jsm_zen").mode, "snapshot");
    assert.equal(src(plan, "marketplace_feedback").candidates, undefined);
  }
});

test("a snapshot taken before the window ended is not used", () => {
  const plan = buildPlan({ statusRows: [fresh("jsm_zen", { checked_at: "2026-12-19T12:00:00Z" })], itemRows: [], win: WIN, nowMs: Date.parse("2026-12-19T20:00:00Z") });
  assert.match(src(plan, "jsm_zen").live_reasons.join(), /before the window end/);
  assert.match(src(plan, "marketplace_feedback").live_reasons.join(), /no source_status row/);
});

test("Gmail goes live for a window that starts before change tracking", () => {
  const w = resolveWindow({ from: "2026-11-30", to: "2026-12-06", tz: "Australia/Melbourne" });
  const rows = SOURCES_FRESH("2026-12-06T23:20:44Z", "2026-11-01");
  const plan = buildPlan({ statusRows: rows, itemRows: [], win: w, nowMs: Date.parse("2026-12-07T01:00:00Z") });
  assert.equal(src(plan, "gmail_support").mode, "live");
  assert.match(src(plan, "gmail_support").live_reasons.join(), /change tracking/);
  assert.equal(src(plan, "jsm_zen").mode, "snapshot");
});
function SOURCES_FRESH(checked_at, window_from) {
  return ["marketplace_feedback", "jsm_zen", "gmail_support"].map((s) => fresh(s, { checked_at, window_from }));
}

test("candidates: Marketplace text with boundary dates flagged, JSM by updated or created, Gmail by last seen change", () => {
  const items = [
    { source: "marketplace_feedback", source_id: "m-before", occurred_at: "2026-12-11", text: "x", meta: "{}" },
    { source: "marketplace_feedback", source_id: "m-edge", occurred_at: "2026-12-12", text: "edge", meta: '{"reasonKey":"k","reason":"R"}' },
    { source: "marketplace_feedback", source_id: "m-mid", occurred_at: "2026-12-15", text: "mid", meta: "{}" },
    { source: "marketplace_feedback", source_id: "m-last", occurred_at: "2026-12-19", text: "last", meta: "{}" },
    { source: "marketplace_feedback", source_id: "m-after", occurred_at: "2026-12-20", text: "after", meta: "{}" },
    { source: "jsm_zen", source_id: "ZEN-1", occurred_at: "2026-12-14T09:00:00.000+1100", kind: "Open", meta: '{"created":"2026-12-14T08:00:00.000+1100"}' },
    { source: "jsm_zen", source_id: "ZEN-2", occurred_at: "2026-12-12T23:30:00.000+1100", kind: "Done", meta: '{"created":"2026-11-02T08:00:00.000+1100"}' },
    { source: "jsm_zen", source_id: "ZEN-3", occurred_at: "2026-12-20T09:00:00.000+1100", kind: "Open", meta: '{"created":"2026-11-02T08:00:00.000+1100"}' },
    { source: "jsm_zen", source_id: "ZEN-4", occurred_at: "2026-12-12T23:59:00.000+1100", kind: "Open", meta: '{"created":"2026-11-02T08:00:00.000+1100"}' },
    { source: "gmail_support", source_id: "t-old", occurred_at: "2026-12-11T22:15:00Z", first_seen_at: "2026-12-11T22:15:00Z", meta: "{}" },
    { source: "gmail_support", source_id: "t-new", occurred_at: "2026-12-15T22:15:00Z", first_seen_at: "2026-12-01T22:15:00Z", meta: "{}" },
  ];
  const plan = buildPlan({ statusRows: ALL_FRESH, itemRows: items, win: WIN, nowMs: NOW });
  const mp = src(plan, "marketplace_feedback").candidates;
  assert.deepEqual(mp.map((c) => [c.source_id, c.boundary_date]), [["m-edge", true], ["m-mid", false], ["m-last", true]]);
  assert.deepEqual([mp[0].text, mp[0].reason_key, mp[0].reason], ["edge", "k", "R"]);
  const jsm = src(plan, "jsm_zen").candidates;
  assert.deepEqual(jsm.map((c) => [c.source_id, c.created_in_window, c.updated_in_window]), [["ZEN-1", true, true], ["ZEN-3", false, false]]);
  assert.deepEqual(src(plan, "gmail_support").candidates.map((c) => c.source_id), ["t-new"]);
});

test("an unreadable snapshot sends every source live and names the error", async () => {
  const out = await main(["plan", "--now", "2026-12-20T00:37:00Z"], { query: () => { throw new Error("wrangler not authenticated"); } });
  assert.deepEqual(out.sources.map((s) => s.mode), ["live", "live", "live"]);
  assert.match(out.sources[0].live_reasons[0], /snapshot unreadable: wrangler not authenticated/);
});

test("plan --rows reads a results file; sql prints both statements for the window", async () => {
  const file = JSON.stringify({ status: ALL_FRESH, items: [{ source: "jsm_zen", source_id: "ZEN-9", occurred_at: "2026-12-15T00:00:00Z", meta: "{}" }] });
  const out = await main(["plan", "--now", "2026-12-20T00:37:00Z", "--rows", "x.json"], { read: () => file });
  assert.deepEqual(out.sources.find((s) => s.source === "jsm_zen").candidates.map((c) => c.source_id), ["ZEN-9"]);
  const bad = await main(["plan", "--now", "2026-12-20T00:37:00Z", "--rows", "x.json"], { read: () => "{}" });
  assert.match(bad.sources[0].live_reasons[0], /needs arrays/);
  const sql = await main(["sql", "--from", "2026-12-13", "--to", "2026-12-19"]);
  assert.match(sql.statements.items, /last_seen_at >= '2026-12-12T13:00:00.000Z'/);
  assert.match(sql.statements.status, /MAX\(checked_at\)/);
  // Gmail rows (about 270 per 35 days) are filtered in SQL so a hand-copied MCP result stays small; their occurred_at is always Z ISO.
  assert.match(sql.statements.items, /source <> 'gmail_support' OR occurred_at >= '2026-12-12T13:00:00.000Z'/);
  await assert.rejects(() => main(["plan", "--bogus", "1"]), /unknown/);
});

test("wrangler output: banner before JSON, auth failure turned into a short hint", () => {
  assert.deepEqual(parseWranglerJson('warning line\n[{"results":[{"a":1}],"success":true}]'), [{ results: [{ a: 1 }], success: true }]);
  assert.equal(parseWranglerJson("no json"), null);
  assert.deepEqual(wranglerQuery("SELECT 1", () => '[{"results":[{"n":1}],"success":true}]'), [{ n: 1 }]);
  const authFail = () => { const e = new Error("x"); e.stdout = '{"error":{"text":"set a CLOUDFLARE_API_TOKEN"}}'; throw e; };
  assert.throws(() => wranglerQuery("SELECT 1", authFail), /not authenticated/);
  assert.throws(() => wranglerQuery("SELECT 1", () => '[{"success":false}]'), /no successful JSON/);
});

test("D1 token: env pair first, then the config file, null when neither exists; the config's own database_id is ignored", () => {
  assert.deepEqual(loadToken({ CONF_APP_D1_API_TOKEN: "t", CONF_APP_D1_ACCOUNT_ID: "a" }, () => { throw new Error("not read"); }), { api_token: "t", account_id: "a" });
  assert.throws(() => loadToken({ CONF_APP_D1_API_TOKEN: "t" }), /set both/);
  const files = { "/h/.config/zenuml/d1-readonly.json": '{"api_token":"ft","account_id":"fa","database_id":"prod-id"}', "/c.json": '{"api_token":"ct","account_id":"ca"}' };
  const read = (p) => { if (!(p in files)) throw new Error("ENOENT"); return files[p]; };
  assert.deepEqual(loadToken({}, read, "/h"), { api_token: "ft", account_id: "fa" });
  assert.deepEqual(loadToken({ CONF_APP_D1_READONLY_CONFIG: "/c.json" }, read, "/h"), { api_token: "ct", account_id: "ca" });
  assert.equal(loadToken({}, read, "/nobody"), null);
  assert.throws(() => loadToken({ CONF_APP_D1_READONLY_CONFIG: "/bad" }, () => "{}", "/h"), /needs api_token/);
});

test("D1 API query posts the SQL to the collector database and maps errors", async () => {
  const calls = [];
  const ok = async (url, init) => { calls.push([url, init]); return { ok: true, json: async () => ({ success: true, result: [{ results: [{ n: 1 }] }] }) }; };
  assert.deepEqual(await apiQuery("SELECT 1", { api_token: "t", account_id: "a" }, ok), [{ n: 1 }]);
  assert.equal(calls[0][0], `https://api.cloudflare.com/client/v4/accounts/a/d1/database/${DB_ID}/query`);
  assert.equal(calls[0][1].headers.Authorization, "Bearer t");
  assert.deepEqual(JSON.parse(calls[0][1].body), { sql: "SELECT 1" });
  await assert.rejects(() => apiQuery("x", { api_token: "t", account_id: "a" }, async () => ({ ok: false, status: 403 })), /HTTP 403 \(check the D1 Read token/);
  await assert.rejects(() => apiQuery("x", { api_token: "t", account_id: "a" }, async () => ({ ok: true, json: async () => ({ success: false }) })), /reported failure/);
});

test("default reader uses the token when present and wrangler only without it", async () => {
  const doFetch = async () => ({ ok: true, json: async () => ({ success: true, result: [{ results: [{ via: "api" }] }] }) });
  const run = () => '[{"results":[{"via":"wrangler"}],"success":true}]';
  assert.deepEqual(await defaultQuery("S", { env: { CONF_APP_D1_API_TOKEN: "t", CONF_APP_D1_ACCOUNT_ID: "a" }, doFetch, run }), [{ via: "api" }]);
  assert.deepEqual(await defaultQuery("S", { env: {}, read: () => { throw new Error("ENOENT"); }, home: "/none", doFetch, run }), [{ via: "wrangler" }]);
});

test("CLI prints its JSON when run through a symlinked path", () => {
  const dir = mkdtempSync(join(tmpdir(), "snapshot-cli-"));
  const link = join(dir, "snapshot.mjs");
  symlinkSync(fileURLToPath(new URL("./snapshot.mjs", import.meta.url)), link);
  const out = execFileSync(process.execPath, [link, "sql", "--from", "2026-12-13", "--to", "2026-12-19"], { encoding: "utf8" });
  assert.equal(JSON.parse(out).window.start_utc, "2026-12-12T13:00:00.000Z");
});
