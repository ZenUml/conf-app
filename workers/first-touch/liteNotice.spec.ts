import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_CHANGES, planLiteNotices, setLiteNotice, syncLiteNotices } from "./liteNotice";
import { type Env, run } from "./index";

vi.mock("./welcome-zenuml.html", () => ({ default: "" }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const KEY = (n: number) => `lite-licence-inactive:${id(n)}`;
const DAY = 86400_000;
const NOW = new Date("2026-06-15T23:00:00Z");
const later = (days: number) => new Date(NOW.getTime() + days * DAY);
const day = (offset: number) => later(offset).toISOString().slice(0, 10);

/** An inactive row whose predicted uninstall (end + 60 days) is `predicted` days from NOW. */
const inactive = (n: number, predicted = 50, o: object = {}) => ({
  cloudId: id(n), cloudSiteHostname: `site-${n}.atlassian.net`, status: "inactive",
  maintenanceEndDate: day(predicted - 60), ...o,
});
const active = (n: number, o: object = {}) => ({ cloudId: id(n), cloudSiteHostname: `site-${n}.atlassian.net`, status: "active", ...o });
const OTHER = active(999); // makes an export trustworthy

/** KV with absolute expiry against a settable clock, and paged list. */
class MockKV {
  store = new Map<string, { value: string; expiration?: number }>();
  now = NOW;
  puts = 0;
  deletes = 0;
  pageSize = 1000;
  fail: { list?: boolean; put?: boolean } = {};
  private live(name: string) {
    const e = this.store.get(name);
    return e && !(e.expiration && e.expiration * 1000 <= this.now.getTime()) ? e : undefined;
  }
  async get(name: string, type?: string) {
    const v = this.live(name)?.value ?? null;
    return type === "json" && v ? JSON.parse(v) : v;
  }
  async put(name: string, value: string, o: { expiration?: number } = {}) {
    if (name.startsWith("lite-licence-inactive:")) {
      if (this.fail.put) throw new Error(`KV PUT failed for ${name}`);
      this.puts++;
    }
    this.store.set(name, { value, expiration: o.expiration });
  }
  async delete(name: string) { this.deletes++; this.store.delete(name); }
  async list({ prefix = "", cursor }: { prefix?: string; cursor?: string } = {}) {
    if (this.fail.list && prefix === "lite-licence-inactive:") throw new Error("KV LIST failed");
    const all = [...this.store.keys()].filter((k) => k.startsWith(prefix) && this.live(k)).sort();
    const from = Number(cursor ?? 0);
    const end = from + this.pageSize;
    const keys = all.slice(from, end).map((name) => ({ name, expiration: this.store.get(name)!.expiration }));
    return end < all.length ? { keys, list_complete: false, cursor: String(end) } : { keys, list_complete: true };
  }
  value(name: string) { return this.live(name)?.value; }
}

const node = (n: number, o: object = {}) => ({
  id: `install-${n}`, installationContext: `ari:cloud:confluence::site/${id(n)}`, appEnvironment: { type: "PRODUCTION" }, ...o,
});
/** Atlassian GraphQL appInstallationsByApp: pages of `first`, cursor = offset. */
const graphql = (nodes: object[], init: { body: string }, o: { total?: number[]; errors?: boolean; status?: number } = {}) => {
  const { first, after } = JSON.parse(init.body).variables;
  const from = Number(after ?? 0);
  const totalCount = (first === 1 ? o.total?.[0] : o.total?.[1]) ?? nodes.length;
  return Response.json({
    ...(o.errors ? { errors: [{ message: "x" }] } : {}),
    data: { ecosystem: { appInstallationsByApp: {
      totalCount, nodes: nodes.slice(from, from + first),
      pageInfo: { hasNextPage: from + first < nodes.length, endCursor: String(from + first) },
    } } },
  }, { status: o.status ?? 200 });
};
/** Serves `installed` (cloudId numbers or raw nodes) to the worker. */
const installs = (installed: (number | object)[], o: Parameters<typeof graphql>[2] = {}) =>
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) =>
    graphql(installed.map((n) => (typeof n === "number" ? node(n) : n)), init, o));
const ALL = [...Array.from({ length: 150 }, (_, i) => i + 1), 999];

const env = (kv: MockKV, o: Partial<Env> = {}) => ({ KV: kv as unknown as KVNamespace, LITE_NOTICE_WRITE: "1", ...o }) as Env;
const sync = (kv: MockKV, rows: unknown, now = NOW, o: Partial<Env> = {}) => {
  kv.now = now;
  return syncLiteNotices(env(kv, o), rows, now);
};
const noticeValue = (date: string) => JSON.stringify({ predictedUninstall: date });

let logs: string[];
beforeEach(() => {
  installs(ALL);
  logs = [];
  for (const level of ["log", "error"] as const) vi.spyOn(console, level).mockImplementation((...a) => { logs.push(a.join(" ")); });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("planLiteNotices", () => {
  const INSTALLED = ALL.map(id);
  const plan = (rows: unknown, keys: { name: string }[] = [], installed: string[] | null = INSTALLED) =>
    planLiteNotices(rows, installed, keys, NOW);

  it("is pure: lists what to write, delete, keep and skip", () => {
    const keys = [{ name: KEY(2) }, { name: KEY(3) }, { name: KEY(7) }, { name: "first-touch:site:x" }];
    const rows = [inactive(1), active(2), inactive(5, 50, { maintenanceEndDate: undefined }), inactive(6, 50, { cloudId: "nope" }), inactive(7), OTHER];
    expect(plan(rows, keys, [1, 2, 3, 5, 999].map(id))).toEqual({
      put: [{ cloudId: id(1), date: day(50) }],
      delete: [id(2), id(7)],
      keep: [id(3)],
      skipped: { badCloudId: 1, noEndDate: 1, notInstalled: 1, endedLongAgo: 0 },
    });
  });

  it("takes the latest end date of several inactive rows, and any active row wins", () => {
    const rows = [inactive(1, 48), inactive(1, 58), inactive(1, 20), inactive(2), active(2), OTHER];
    expect(plan(rows).put).toEqual([{ cloudId: id(1), date: day(58) }]);
  });

  it("renews a keyed site however old or far ahead its date", () => {
    const rows = [inactive(1, -900), inactive(2, 200), OTHER];
    expect(plan(rows, [{ name: KEY(1) }]).put.map((p) => p.date)).toEqual([day(-900), day(200)]);
  });

  it("skips a missing or malformed cloudId and end date, and ignores cloudId case", () => {
    const upper = "ABCDEF00-0000-4000-8000-000000000001";
    const rows = [
      inactive(1, 50, { cloudId: undefined }), inactive(2, 50, { cloudId: "../x" }),
      inactive(3, 50, { maintenanceEndDate: "2026-02-31" }), inactive(4, 50, { cloudId: upper }), null, OTHER,
    ];
    const p = plan(rows, [], [id(3), upper]);
    expect(p.put).toEqual([{ cloudId: upper.toLowerCase(), date: day(50) }]);
    expect(p.skipped).toEqual({ badCloudId: 2, noEndDate: 1, notInstalled: 0, endedLongAgo: 0 });
  });

  it.each([
    ["not an array", { error: "x" }], ["null", null], ["empty", []],
    ["without any active row", [inactive(1)]], ["without status fields", [{ cloudId: id(1) }]],
  ])("does not trust an export that is %s", (_name, rows) => {
    expect(plan(rows, [{ name: KEY(1) }])).toMatchObject({ unusable: "licence export", put: [], delete: [], keep: [id(1)] });
  });

  it.each([["not read", null], ["empty", []]])("changes nothing with an install list that is %s", (_name, installed) => {
    expect(plan([inactive(1), OTHER], [{ name: KEY(2) }], installed)).toMatchObject({ unusable: "install list", put: [], delete: [] });
  });
});

describe("setLiteNotice", () => {
  it("writes and deletes only under the fixed prefix, with an expiry after the predicted date", async () => {
    const kv = new MockKV();
    await setLiteNotice(kv as unknown as KVNamespace, id(1).toUpperCase(), "2026-07-01", NOW);
    expect([...kv.store]).toEqual([[KEY(1), { value: '{"predictedUninstall":"2026-07-01"}', expiration: Date.parse("2026-07-16T00:00:00Z") / 1000 }]]);
    await setLiteNotice(kv as unknown as KVNamespace, id(1), null);
    expect(kv.store.size).toBe(0);
  });

  it.each([["first-touch:site:x", "2026-07-01"], ["", null], [id(1), "2026-02-30"], [id(1), "soon"]])(
    "refuses cloudId %j with date %j", async (cloudId, date) => {
      const kv = new MockKV();
      await expect(setLiteNotice(kv as unknown as KVNamespace, cloudId, date)).rejects.toThrow();
      expect(kv.puts + kv.deletes).toBe(0);
    });
});

describe("syncLiteNotices", () => {
  it("writes a new notice, rewrites a changed date, and leaves an unchanged one alone", async () => {
    const kv = new MockKV();
    await sync(kv, [inactive(1, 50), OTHER]);
    expect(kv.value(KEY(1))).toBe(noticeValue(day(50)));
    await sync(kv, [inactive(1, 50), OTHER], later(1));
    expect(kv.puts).toBe(1);
    await sync(kv, [inactive(1, 55), OTHER], later(2));
    expect(kv.value(KEY(1))).toBe(noticeValue(day(55)));
    expect(kv.puts).toBe(2);
  });

  it("gives a key without expiry (written by the script) its expiry once", async () => {
    const kv = new MockKV();
    kv.store.set(KEY(1), { value: noticeValue(day(50)) });
    await sync(kv, [inactive(1), OTHER]);
    await sync(kv, [inactive(1), OTHER]);
    expect(kv.puts).toBe(1);
    expect(kv.store.get(KEY(1))!.expiration).toBeDefined();
  });

  it("deletes only when the export shows an active row for that cloudId", async () => {
    const kv = new MockKV();
    kv.store.set(KEY(1), { value: "x" }).set(KEY(2), { value: "x" });
    await sync(kv, [active(1), OTHER]);
    expect([...kv.store.keys()]).toEqual([KEY(2)]);
  });

  it("follows the list cursor to the last page", async () => {
    const kv = new MockKV();
    kv.pageSize = 2;
    for (let n = 1; n <= 5; n++) kv.store.set(KEY(n), { value: "x" });
    await sync(kv, [1, 2, 3, 4, 5].map((n) => active(n)));
    expect(kv.deletes).toBe(5);
  });

  it("installs only in another environment do not count", async () => {
    const kv = new MockKV();
    installs([node(1, { appEnvironment: { type: "DEVELOPMENT" } }), 999]);
    await sync(kv, [inactive(1), OTHER]);
    expect(kv.puts).toBe(0);
  });

  it("reads an install list longer than one page", async () => {
    const kv = new MockKV();
    await sync(kv, [inactive(150), OTHER]);
    expect(kv.value(KEY(150))).toBeDefined();
  });

  it("renews the backstop of a site still installed after its date", async () => {
    const kv = new MockKV();
    kv.store.set(KEY(1), { value: "x" });
    for (let d = 0; d <= 40; d++) await sync(kv, [inactive(1, 0), OTHER], later(d));
    expect(kv.value(KEY(1))).toBe(noticeValue(day(0)));
  });

  it("lets a key expire when the worker stops running", async () => {
    const kv = new MockKV();
    kv.store.set(KEY(1), { value: "x" });
    await sync(kv, [inactive(1, 0), OTHER]);
    kv.now = later(14);
    expect(kv.value(KEY(1))).toBeDefined();
    kv.now = later(15);
    expect(kv.value(KEY(1))).toBeUndefined();
  });

  it("deletes the key after a reinstall with an active licence", async () => {
    const kv = new MockKV();
    await sync(kv, [inactive(1), OTHER]);
    await sync(kv, [inactive(1), active(1), OTHER], later(5));
    expect(kv.value(KEY(1))).toBeUndefined();
  });

  it("keeps the notice with the new date after a reinstall whose licence is still inactive", async () => {
    const kv = new MockKV();
    await sync(kv, [inactive(1, 48), OTHER]);
    await sync(kv, [inactive(1, 48), inactive(1, 58), OTHER], later(5));
    expect(kv.value(KEY(1))).toBe(noticeValue(day(58)));
    expect(kv.deletes).toBe(0);
  });

  it("judges a site that got a new cloudId by that cloudId's own rows", async () => {
    const host = { cloudSiteHostname: "example.atlassian.net" };
    const kv = new MockKV();
    await sync(kv, [inactive(1, 48, host), OTHER]);
    await sync(kv, [inactive(1, 48, host), active(2, host), OTHER]);
    expect(kv.value(KEY(2))).toBeUndefined();
    await sync(kv, [active(1, host), inactive(2, 58, host), OTHER]);
    expect(kv.value(KEY(1))).toBeUndefined();
    expect(kv.value(KEY(2))).toBe(noticeValue(day(58)));
  });

  it("does nothing above the change cap, writes and deletes together", async () => {
    const kv = new MockKV();
    kv.store.set(KEY(0), { value: "x" });
    const rows = [active(0), ...Array.from({ length: MAX_CHANGES }, (_, i) => inactive(i + 1))];
    await sync(kv, rows);
    expect(kv.puts + kv.deletes).toBe(0);
    expect(logs.join()).toContain('"refused":"over cap"');
    await sync(kv, rows.slice(0, -1));
    expect(kv.puts + kv.deletes).toBe(MAX_CHANGES);
  });

  it.each([
    ["the switch is unset", { LITE_NOTICE_WRITE: undefined }],
    ["the switch is 0", { LITE_NOTICE_WRITE: "0" }],
    ["DRY_RUN is 1", { DRY_RUN: "1" }],
  ])("plans but changes nothing when %s, and logs counts only", async (_name, o) => {
    const kv = new MockKV();
    kv.store.set(KEY(2), { value: "x" });
    await sync(kv, [inactive(1), active(2)], NOW, o);
    expect(kv.puts + kv.deletes).toBe(0);
    expect(logs).toEqual([JSON.stringify({
      event: "lite_licence_notice", write: false, put: 1, delete: 1, keep: 0,
      skipped: { badCloudId: 0, noEndDate: 0, notInstalled: 0, endedLongAgo: 0 },
    })]);
  });

  it.each([["an empty export", []], ["an export of the wrong shape", "oops"]])("changes nothing on %s", async (_name, rows) => {
    const kv = new MockKV();
    kv.store.set(KEY(1), { value: "x" });
    await sync(kv, rows);
    expect(kv.puts + kv.deletes).toBe(0);
  });

  it("changes nothing and does not throw when the key list fails", async () => {
    const kv = new MockKV();
    kv.fail.list = true;
    await expect(sync(kv, [inactive(1), active(2)])).resolves.toBeNull();
    expect(kv.puts + kv.deletes).toBe(0);
  });

  it("counts failed writes without logging the cloudId", async () => {
    const kv = new MockKV();
    kv.fail.put = true;
    kv.store.set(KEY(2), { value: "x" });
    await sync(kv, [inactive(1), active(2)]);
    expect(kv.deletes).toBe(1);
    expect(logs.join()).toContain('"failed":1');
    expect(logs.join()).not.toContain(id(1));
  });
});

describe("install list", () => {
  it("gives an uninstalled site no key, also after it reinstalls with an active licence", async () => {
    const kv = new MockKV();
    installs([999]);
    await sync(kv, [inactive(1), OTHER]);
    expect(kv.value(KEY(1))).toBeUndefined();
    installs([1, 999]);
    await sync(kv, [inactive(1), active(1), OTHER], later(1));
    expect(kv.value(KEY(1))).toBeUndefined();
  });

  it("removes the key of an uninstalled site", async () => {
    const kv = new MockKV();
    kv.store.set(KEY(1), { value: "x" });
    installs([999]);
    await sync(kv, [inactive(1), OTHER]);
    expect(kv.value(KEY(1))).toBeUndefined();
  });

  it.each([
    ["the count before differs", [1, 999], { total: [3] }],
    ["the count on the last page differs", [1, 999], { total: [2, 3] }],
    ["an installation is listed twice", [1, 1], {}],
    ["GraphQL answers with errors", [1, 999], { errors: true }],
    ["the request fails", [1, 999], { status: 500 }],
    ["a cloudId is missing", [1, node(999, { installationContext: null })], {}],
    ["an environment is missing", [1, node(999, { appEnvironment: null })], {}],
    ["the list is empty", [], {}],
  ])("changes nothing when %s", async (_name, installed, o) => {
    const kv = new MockKV();
    kv.store.set(KEY(2), { value: "x" });
    installs(installed, o);
    await sync(kv, [inactive(1), active(2), OTHER]);
    expect(kv.puts + kv.deletes).toBe(0);
    expect(logs.join()).toContain('"refused":"unusable install list"');
  });
});

describe("reinstall lag: a site without a key must have ended recently", () => {
  /** inactive row whose licence ended `days` ago. */
  const ended = (days: number) => inactive(1, 60 - days);

  it.each([[2, false, 1], [14, false, 1], [15, false, 0], [40, false, 0], [40, true, 1]])(
    "ended %i days ago, existing key %s -> %i put", async (days, hasKey, puts) => {
      const kv = new MockKV();
      if (hasKey) kv.store.set(KEY(1), { value: "x" });
      await sync(kv, [ended(days), OTHER]);
      expect(kv.puts).toBe(puts);
      expect(logs.join()).toContain(`"endedLongAgo":${puts ? 0 : 1}`);
    });
});

describe("run", () => {
  const NEW = { cloudId: id(50), cloudSiteHostname: "new.atlassian.net", status: "active", licenseType: "FREE",
    maintenanceStartDate: "2026-06-15", contactDetails: { technicalContact: { email: "a@example.com" } } };
  const lite = [NEW, inactive(1)];
  let requests: string[];
  const stub = (o: { liteExport?: () => Response; gmail?: () => Response } = {}) => {
    requests = [];
    vi.stubGlobal("fetch", async (input: string, init?: { body: string }) => {
      const url = String(input);
      requests.push(url);
      if (url.includes("api.atlassian.com/graphql")) return graphql([node(1), node(50)], init!);
      if (url.includes("marketplace.atlassian.com")) {
        if (url.endsWith("addon=com.zenuml.confluence-addon-lite")) return o.liteExport?.() ?? Response.json(lite);
        return Response.json([]);
      }
      if (url.includes("oauth2")) return Response.json({ access_token: "t" });
      if (o.gmail) return o.gmail();
      return Response.json(url.includes("/threads") ? {} : { id: "m1" });
    });
  };
  const go = (kv: MockKV) => run(env(kv, { REPORT_TO: "r@example.com" }), NOW);
  const exportCount = () => requests.filter((u) => u.includes("marketplace")).length;

  it("reuses the one Lite export: four Marketplace requests, email sent, notice written", async () => {
    stub();
    const kv = new MockKV();
    const r = await go(kv);
    expect(exportCount()).toBe(4);
    expect(r.lines[0].result).toContain("m1");
    expect(kv.value(KEY(1))).toBeDefined();
  });

  it("gives the same site the insert hint, and no hint when the notice step cannot tell", async () => {
    stub();
    const since = { REPORT_TO: "r@example.com", RISK_HINT_SINCE: "2026-01-01" };
    const kv = new MockKV();
    await run(env(kv, since), NOW);
    expect(kv.value("insert-hint:site:site-1")).toContain('"uninstall-risk"');
    const failing = new MockKV();
    failing.fail = { list: true };
    await run(env(failing, since), NOW);
    expect(failing.value("insert-hint:site:site-1")).toBeUndefined();
  });

  it("still sends the email and saves Full coverage when notice KV calls fail", async () => {
    stub();
    const kv = new MockKV();
    kv.fail = { list: true, put: true };
    const r = await go(kv);
    expect(r.lines[0].result).toContain("m1");
    expect(kv.value("first-touch:site:new.atlassian.net")).toContain('"sent"');
    expect([...kv.store.keys()].some((k) => k.startsWith("paywall:full-marketplace"))).toBe(true);
  });

  it("still updates notices when Gmail fails, and the run still fails", async () => {
    stub({ gmail: () => new Response("revoked", { status: 401 }) });
    const kv = new MockKV();
    await expect(go(kv)).rejects.toThrow("Gmail");
    expect(kv.value(KEY(1))).toBeDefined();
  });

  it("changes no notice when the Lite export fails", async () => {
    stub({ liteExport: () => new Response("down", { status: 500 }) });
    const kv = new MockKV();
    kv.store.set(KEY(50), { value: "x" });
    await expect(go(kv)).rejects.toThrow("Marketplace");
    expect(kv.puts + kv.deletes).toBe(0);
  });
});
