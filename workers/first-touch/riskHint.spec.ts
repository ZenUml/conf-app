import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseInsertHintAutoProducts } from "../../functions/service/insertHintAuto";
import type { Env } from "./index";
import { applyInsertHint, CONTROL_2026_12_07 } from "./insertHint";
import type { Candidate } from "./logic";
import { MAX_NEW, syncRiskHints } from "./riskHint";

const NOW = new Date("2027-01-10T23:00:00Z");
const SINCE = "2027-01-01";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const KEY = (n: number) => `insert-hint:site:example-${n}`;
const row = (n: number, o: object = {}) => ({
  cloudId: id(n), cloudSiteHostname: `example-${n}.atlassian.net`, status: "inactive", maintenanceEndDate: "2027-01-05", ...o,
});

class MockKV {
  store = new Map<string, string>();
  puts: string[] = [];
  fail: { get?: string; put?: string } = {};
  async get(key: string) {
    if (this.fail.get && key.startsWith(this.fail.get)) throw new Error(`KV GET failed for ${key}`);
    return this.store.get(key) ?? null;
  }
  async put(key: string, value: string) {
    if (key === this.fail.put) throw new Error(`KV PUT failed for ${key}`);
    this.puts.push(key);
    this.store.set(key, value);
  }
}

let logs: string[];
beforeEach(() => {
  logs = [];
  for (const level of ["log", "error"] as const) vi.spyOn(console, level).mockImplementation((...a) => { logs.push(a.join(" ")); });
});
afterEach(() => { vi.restoreAllMocks(); });

const sync = async (kv: MockKV, rows: unknown[], o: Partial<Env> = {}, atRisk: Set<string> | null = new Set(rows.map((r) => (r as { cloudId: string }).cloudId))) => {
  logs = [];
  await syncRiskHints({ KV: kv as unknown as KVNamespace, RISK_HINT_SINCE: SINCE, ...o } as Env, rows, atRisk, NOW);
  return logs[0]?.startsWith("{") ? JSON.parse(logs[0]) : logs[0];
};

describe("syncRiskHints", () => {
  it("enables Lite for a site that became at risk, in a record the page banner can read", async () => {
    const kv = new MockKV();
    expect(await sync(kv, [row(1)])).toMatchObject({ write: true, atRisk: 1, add: 1, already: 0 });
    expect(JSON.parse(kv.store.get(KEY(1))!)).toEqual({
      products: ["lite"], enabled_at: NOW.toISOString(), cloud_id: id(1), source: "uninstall-risk",
    });
    expect(parseInsertHintAutoProducts(kv.store.get(KEY(1))!)).toEqual(["lite"]);
  });

  it("writes a site once", async () => {
    const kv = new MockKV();
    await sync(kv, [row(1)]);
    expect(await sync(kv, [row(1)])).toMatchObject({ add: 0, already: 1 });
    expect(kv.puts).toEqual([KEY(1)]);
  });

  it.each([["empty", { RISK_HINT_SINCE: "" }], ["absent", { RISK_HINT_SINCE: undefined }], ["not a date", { RISK_HINT_SINCE: "1" }],
    ["set on a dry run", { DRY_RUN: "1" }]])("only counts when the date is %s", async (_name, o) => {
    const kv = new MockKV();
    expect(await sync(kv, [row(1)], o)).toMatchObject({ write: false, add: 1 });
    expect(kv.puts).toEqual([]);
  });

  it("leaves a licence that ended before the date to the hand-kept rules", async () => {
    const kv = new MockKV();
    const rows = [row(1, { maintenanceEndDate: "2026-12-31" }), row(2, { maintenanceEndDate: SINCE }), row(3, { maintenanceEndDate: undefined })];
    expect((await sync(kv, rows)).skipped.beforeSince).toBe(2);
    expect(kv.puts).toEqual([KEY(2)]);
  });

  it("uses the latest licence row of a site", async () => {
    const kv = new MockKV();
    await sync(kv, [row(1), row(1, { maintenanceEndDate: "2025-01-01", cloudSiteHostname: "old.atlassian.net" })]);
    expect(kv.puts).toEqual([KEY(1)]);
  });

  it("ignores licences of sites that are not at risk", async () => {
    const kv = new MockKV();
    expect(await sync(kv, [row(1), row(2, { status: "active" })], {}, new Set([id(1)]))).toMatchObject({ add: 1 });
    expect(kv.puts).toEqual([KEY(1)]);
  });

  it("never enables a 2026-12-07 control site", async () => {
    const kv = new MockKV();
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id(1))))]
      .map((b) => b.toString(16).padStart(2, "0")).join("");
    CONTROL_2026_12_07.add(hash);
    try {
      expect((await sync(kv, [row(1), row(1, { cloudId: id(1).toUpperCase() })], {}, new Set([id(1)]))).skipped.control).toBe(1);
    } finally { CONTROL_2026_12_07.delete(hash); }
    expect(kv.puts).toEqual([]);
  });

  it("skips internal, bug-bounty and paywall programme sites, a welcome pilot site and a host it cannot use", async () => {
    const kv = new MockKV();
    kv.store.set("CUSTOMER_SUCCESS_SERVICE", JSON.stringify({ "example-3": true }));
    kv.store.set("welcome:pilot:v1:example-4", "{}");
    const rows = [row(1, { cloudSiteHostname: "zenuml-x.atlassian.net" }), row(2, { cloudSiteHostname: "example-bugbounty.atlassian.net" }),
      row(3), row(4), row(5, { cloudSiteHostname: "wiki.example.com" }), row(6, { cloudSiteHostname: undefined })];
    expect((await sync(kv, rows)).skipped).toEqual({ beforeSince: 0, internal: 2, control: 0, paywall: 1, welcomePilot: 1, badHost: 2, badRecord: 0 });
    expect(kv.puts).toEqual([]);
  });

  it("adds Lite to a Diagramly record, which then no longer proves a new install", async () => {
    const kv = new MockKV();
    const previous = { products: ["diagramly"], enabled_at: "2026-12-10T23:00:00Z", start: "2026-12-09", cloud_id: id(1), source: "first-touch" };
    kv.store.set(KEY(1), JSON.stringify(previous));
    await sync(kv, [row(1)]);
    expect(JSON.parse(kv.store.get(KEY(1))!)).toEqual({ ...previous, products: ["diagramly", "lite"], source: "uninstall-risk" });
  });

  it.each([
    ["is not JSON", "not json"], ["is empty", ""], ["is JSON null", "null"], ["is a list", "[]"],
    ["has no products", JSON.stringify({ cloud_id: id(1) })],
    ["has products that are not a list", JSON.stringify({ products: "diagramly", cloud_id: id(1) })],
    ["has an unknown product", JSON.stringify({ products: ["diagramly", "other"], cloud_id: id(1) })],
    ["has Lite and an unknown product", JSON.stringify({ products: ["lite", "other"], cloud_id: id(1) })],
    ["has no cloudId", JSON.stringify({ products: ["diagramly"] })],
    ["has the cloudId of another site", JSON.stringify({ products: ["diagramly"], cloud_id: id(2) })],
    ["has Lite and the cloudId of another site", JSON.stringify({ products: ["lite"], cloud_id: id(2) })],
  ])("leaves a record alone that %s", async (_name, raw) => {
    const kv = new MockKV();
    kv.store.set(KEY(1), raw);
    const log = await sync(kv, [row(1)]);
    expect(kv.puts).toEqual([]);
    expect(kv.store.get(KEY(1))).toBe(raw);
    expect(log).toMatchObject({ add: 0, already: 0, skipped: { badRecord: 1 } });
  });

  it("does not become a new install when Diagramly is installed later", async () => {
    const kv = new MockKV();
    await sync(kv, [row(1)]);
    const c = { app: "diagramly", site: "example-1.atlassian.net", cloud_id: id(1), start: "2027-01-10", reseller_contact: false, exclude: [] } as Candidate;
    await applyInsertHint(kv as unknown as KVNamespace, c, { controlHash: false, paywallSites: new Set() }, NOW, false);
    expect(JSON.parse(kv.store.get(KEY(1))!)).toMatchObject({ products: ["lite", "diagramly"], source: "uninstall-risk" });
  });

  it("writes the cap, and nothing above it", async () => {
    const rows = Array.from({ length: MAX_NEW + 1 }, (_, i) => row(i));
    const over = new MockKV();
    expect(await sync(over, rows)).toMatchObject({ add: MAX_NEW + 1, refused: "over cap" });
    expect(over.puts).toEqual([]);
    const at = new MockKV();
    await sync(at, rows.slice(1));
    expect(at.puts).toHaveLength(MAX_NEW);
  });

  it("writes nothing when the risk list or the paywall list is not known", async () => {
    const kv = new MockKV();
    expect(await sync(kv, [row(1)], {}, null)).toMatchObject({ refused: "risk list" });
    kv.store.set("CUSTOMER_SUCCESS_SERVICE", "not json");
    expect(await sync(kv, [row(1)])).toMatchObject({ refused: "paywall list" });
    expect(kv.puts).toEqual([]);
  });

  it("does not throw or name a site when KV fails", async () => {
    const kv = new MockKV();
    kv.fail = { put: KEY(1) };
    expect(await sync(kv, [row(1), row(2)])).toMatchObject({ add: 2, failed: 1 });
    expect(kv.puts).toEqual([KEY(2)]);
    expect(logs.join()).not.toMatch(/example-\d|00000000/);
    kv.fail = { get: "insert-hint" };
    expect(await sync(kv, [row(3)])).toContain("step failed");
    expect(logs.join()).not.toMatch(/example-\d|00000000/);
  });
});
