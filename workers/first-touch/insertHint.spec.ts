import { describe, expect, it } from "vitest";
import type { Candidate } from "./logic";
import { applyInsertHint, hintDecision, sha256Hex } from "./insertHint";

const cand = (o: Partial<Candidate> = {}): Candidate => ({
  app: "lite",
  site: "example.atlassian.net",
  cloud_id: "cloud-example",
  license_type: "FREE",
  start: "2026-12-07",
  reseller_contact: false,
  exclude: [],
  ...o,
});

class MockKV {
  store = new Map<string, string>();
  puts: string[] = [];
  async get(key: string, type?: "json") {
    const v = this.store.get(key) ?? null;
    return type === "json" && v ? JSON.parse(v) : v;
  }
  async put(key: string, value: string) {
    this.puts.push(key);
    this.store.set(key, value);
  }
}

const ctx = (o: Partial<Parameters<typeof hintDecision>[1]> = {}) => ({
  controlHash: false,
  paywallSites: new Set<string>(),
  ...o,
});

describe("hintDecision", () => {
  it("enables a new Lite or Diagramly install", () => {
    expect(hintDecision(cand(), ctx())).toEqual({ enable: true });
    expect(hintDecision(cand({ app: "diagramly" }), ctx())).toEqual({ enable: true });
  });

  it("keeps an install enabled even when only the email is skipped", () => {
    for (const reason of ["existing customer: full", "no technical contact email"])
      expect(hintDecision(cand({ exclude: [reason] }), ctx())).toEqual({ enable: true });
  });

  it("skips Full and AsyncAPI", () => {
    expect(hintDecision(cand({ app: "full" }), ctx())).toEqual({ enable: false, reason: "Full has the hint off in production" });
    expect(hintDecision(cand({ app: "asyncapi" }), ctx())).toEqual({ enable: false, reason: "AsyncAPI has no hint" });
  });

  it("skips internal, bug-bounty and dev/test hosts, and inactive licences", () => {
    for (const reason of ["internal host", "bug-bounty host", "dev/test host", "licence not active"])
      expect(hintDecision(cand({ exclude: [reason] }), ctx())).toEqual({ enable: false, reason });
  });

  it("skips a 2026-12-07 control site", () => {
    expect(hintDecision(cand(), ctx({ controlHash: true }))).toEqual({ enable: false, reason: "control group 2026-12-07" });
  });

  it("skips a site in the paywall banner programme, by subdomain", () => {
    expect(hintDecision(cand(), ctx({ paywallSites: new Set(["example"]) }))).toEqual({
      enable: false,
      reason: "paywall banner programme (CUSTOMER_SUCCESS_SERVICE)",
    });
  });

  it("fails closed when the paywall list could not be read", () => {
    expect(hintDecision(cand(), ctx({ paywallSites: null }))).toEqual({ enable: false, reason: "paywall list unreadable" });
  });
});

describe("applyInsertHint", () => {
  const now = new Date("2026-12-08T23:00:00Z");

  it("writes insert-hint:site:<subdomain> with the product", async () => {
    const kv = new MockKV();
    await expect(applyInsertHint(kv as never, cand(), ctx(), now, false)).resolves.toEqual({ acted: true, text: "insert hint: enabled" });
    expect(JSON.parse(kv.store.get("insert-hint:site:example")!)).toEqual({
      products: ["lite"],
      enabled_at: "2026-12-08T23:00:00.000Z",
      start: "2026-12-07",
      cloud_id: "cloud-example",
      source: "first-touch",
    });
  });

  it("adds a second product to the same site", async () => {
    const kv = new MockKV();
    kv.store.set("insert-hint:site:example", JSON.stringify({ products: ["diagramly"], enabled_at: "x" }));
    await applyInsertHint(kv as never, cand(), ctx(), now, false);
    expect(JSON.parse(kv.store.get("insert-hint:site:example")!).products).toEqual(["diagramly", "lite"]);
  });

  it("does nothing for a site already enabled for the product", async () => {
    const kv = new MockKV();
    kv.store.set("insert-hint:site:example", JSON.stringify({ products: ["lite"] }));
    await expect(applyInsertHint(kv as never, cand(), ctx(), now, false)).resolves.toEqual({ acted: false, text: "insert hint: already enabled" });
    expect(kv.puts).toEqual([]);
  });

  it("writes nothing on a dry run", async () => {
    const kv = new MockKV();
    await expect(applyInsertHint(kv as never, cand(), ctx(), now, true)).resolves.toEqual({ acted: true, text: "insert hint: dry run, would enable" });
    expect(kv.puts).toEqual([]);
  });

  it("reports a skip with its reason and writes nothing", async () => {
    const kv = new MockKV();
    await expect(applyInsertHint(kv as never, cand({ app: "full" }), ctx(), now, false)).resolves.toEqual({
      acted: false,
      text: "insert hint: skipped: Full has the hint off in production",
    });
    expect(kv.puts).toEqual([]);
  });
});

it("sha256Hex hashes like the control list was hashed", async () => {
  expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});
