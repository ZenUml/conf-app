import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLARITY_PROJECT_ID,
  _resetClarityReplayForTests,
  clarityReplaySurface,
  startClarityReplay,
} from "./clarityReplay";
import { setClarityTag } from "./clarityTags";

const editorContext = {
  cloudId: "cloud-1",
  accountId: "acc-1",
  environmentType: "PRODUCTION",
  moduleKey: "zenuml-sequence-macro",
  extension: { modal: { macroMode: "editor" } },
};

const notOptedOut = async () => ({ CLARITY_OPT_OUT: false });
const lite = { productType: "lite", fetchOptOut: notOptedOut };

function fakeClarity(sessionId = "sess-1", userId?: string) {
  return {
    start: vi.fn(),
    set: vi.fn(),
    identify: vi.fn(),
    metadata: vi.fn((cb: (d: { sessionId?: string; userId?: string }) => void) => cb({ sessionId, userId })),
  };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

beforeEach(() => _resetClarityReplayForTests());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("clarityReplaySurface", () => {
  it.each([
    [{ extension: { modal: { macroMode: "editor" } } }, "editor"],
    [{ extension: { macro: { isConfiguring: true } } }, "editor"],
    [{ extension: { modal: { macroMode: "fullscreen" } } }, "fullscreen"],
    [{ extension: { modal: { macroMode: "feedback" } } }, undefined],
    [{ extension: {} }, undefined],
    [undefined, undefined],
  ])("%j -> %s", (ctx, expected) => {
    expect(clarityReplaySurface(ctx as any)).toBe(expected);
  });
});

describe("startClarityReplay", () => {
  it("tags the recording with product, mode, macro type, site and release", async () => {
    const clarity = fakeClarity();
    await startClarityReplay({
      getForgeContext: async () => ({
        ...editorContext,
        siteUrl: "https://example-tenant.atlassian.net",
        moduleKey: "zenuml-graph-macro-lite",
      }),
      ...lite,
      appVersion: "v2026.12.190000-lite",
      getClientDomain: () => "example-tenant",
      fetchGeo: async () => true,
      loadClarity: async () => clarity,
      storage: memoryStorage(),
    });
    expect(clarity.set.mock.calls.slice(-5)).toEqual([
      ["product_type", "lite"],
      ["mode", "editor"],
      ["macro_type", "graph"],
      ["client_domain", "example-tenant"],
      ["app_version", "v2026.12.190000-lite"],
    ]);
    const sent = JSON.stringify(clarity.set.mock.calls);
    expect(sent).not.toContain(editorContext.accountId);
    expect(sent).not.toContain("https://");
  });

  it("sends a macro type rendered before the start once Clarity runs, and only once", async () => {
    const clarity = fakeClarity();
    setClarityTag("macro_type", "mermaid");
    await startClarityReplay({
      getForgeContext: async () => editorContext,
      ...lite,
      appVersion: undefined,
      getClientDomain: () => "",
      fetchGeo: async () => true,
      loadClarity: async () => clarity,
      storage: memoryStorage(),
    });
    setClarityTag("macro_type", "sequence");
    const tagCalls = clarity.set.mock.calls.filter(([key]) =>
      ["product_type", "mode", "macro_type", "client_domain", "app_version"].includes(key),
    );
    expect(tagCalls).toEqual([
      ["macro_type", "mermaid"],
      ["product_type", "lite"],
      ["mode", "editor"],
    ]);
  });

  it.each([
    ["https://lite-dev.atlassian.net", "DEVELOPMENT"],
    ["https://whimet4.atlassian.net", "PRODUCTION"],
  ])("the test switch records %s (%s), tagged site_type=test", async (siteUrl, environmentType) => {
    const clarity = fakeClarity();
    const result = await startClarityReplay({
      getForgeContext: async () => ({ ...editorContext, siteUrl, environmentType }),
      ...lite,
      isTestSwitchOn: () => true,
      fetchGeo: async () => true,
      loadClarity: async () => clarity,
      storage: memoryStorage(),
    });
    expect(result.outcome).toBe("started");
    expect(clarity.set).toHaveBeenCalledWith("site_type", "test");
  });

  it("the test switch does not bypass opt-out or geo", async () => {
    const internal = { ...editorContext, siteUrl: "https://lite-dev.atlassian.net", environmentType: "DEVELOPMENT" };
    const optedOut = await startClarityReplay({
      getForgeContext: async () => internal,
      productType: "lite",
      fetchOptOut: async () => ({ CLARITY_OPT_OUT: true }),
      isTestSwitchOn: () => true,
      fetchGeo: async () => true,
      loadClarity: async () => fakeClarity(),
      storage: memoryStorage(),
    });
    expect(optedOut.outcome).toBe("skipped_opt_out");
    _resetClarityReplayForTests();
    const geo = await startClarityReplay({
      getForgeContext: async () => internal,
      ...lite,
      isTestSwitchOn: () => true,
      fetchGeo: async () => false,
      loadClarity: async () => fakeClarity(),
      storage: memoryStorage(),
    });
    expect(geo.outcome).toBe("skipped_geo");
  });

  it("sends no tag when Clarity does not start", async () => {
    const clarity = fakeClarity();
    await startClarityReplay({
      getForgeContext: async () => editorContext,
      ...lite,
      fetchGeo: async () => false,
      loadClarity: async () => clarity,
      storage: memoryStorage(),
    });
    setClarityTag("macro_type", "sequence");
    expect(clarity.set).not.toHaveBeenCalled();
  });

  it("starts masked, cookie-less recording through the proxy, identified by account id", async () => {
    const clarity = fakeClarity();
    const result = await startClarityReplay({
      getForgeContext: async () => editorContext,
      ...lite,
      fetchGeo: async () => true,
      loadClarity: async () => clarity,
      storage: memoryStorage(),
    });
    expect(result).toEqual({ outcome: "started", sessionId: "sess-1" });
    expect(clarity.start).toHaveBeenCalledWith({
      projectId: CLARITY_PROJECT_ID,
      upload: "https://stats.zenuml.com/clarity/collect",
      track: false,
      content: false,
    });
    expect(clarity.identify).toHaveBeenCalledTimes(1);
    expect(clarity.identify).toHaveBeenCalledWith("acc-1");
    expect(clarity.set).toHaveBeenCalledWith("surface", "editor");
  });

  it("keeps recording when identify rejects", async () => {
    const clarity = fakeClarity();
    clarity.identify.mockRejectedValue(new Error("no crypto.subtle"));
    const result = await startClarityReplay({
      getForgeContext: async () => editorContext,
      ...lite,
      fetchGeo: async () => true,
      loadClarity: async () => clarity,
      storage: memoryStorage(),
    });
    expect(result).toEqual({ outcome: "started", sessionId: "sess-1" });
  });

  it.each([
    ["no account id", undefined],
    ["an empty account id", ""],
    ["the unknown-user sentinel", "unknown_user_account_id"],
  ])("records without identify when the context has %s", async (_label, accountId) => {
    const clarity = fakeClarity();
    const result = await startClarityReplay({
      getForgeContext: async () => ({ ...editorContext, accountId }),
      ...lite,
      fetchGeo: async () => true,
      loadClarity: async () => clarity,
      storage: memoryStorage(),
    });
    expect(result.outcome).toBe("started");
    expect(clarity.identify).not.toHaveBeenCalled();
  });

  it.each([
    ["https://example-tenant.atlassian.net/wiki", "PRODUCTION", "customer"],
    ["https://example-tenant.atlassian.net", undefined, undefined],
    ["https://wiki.example.com", "PRODUCTION", undefined],
    ["https://example-tenant.atlassian.net.example.com", "PRODUCTION", undefined],
    ["http://example-tenant.atlassian.net", "PRODUCTION", undefined],
    ["example-tenant.atlassian.net", "PRODUCTION", undefined],
    [undefined, "PRODUCTION", undefined],
  ])("records %s in %s and tags site_type %s", async (siteUrl, environmentType, siteType) => {
    const clarity = fakeClarity();
    const result = await startClarityReplay({
      getForgeContext: async () => ({ ...editorContext, siteUrl, environmentType }),
      ...lite,
      fetchGeo: async () => true,
      loadClarity: async () => clarity,
      storage: memoryStorage(),
    });

    expect(result.outcome).toBe("started");
    const replayTags = new Set(["surface", "site_type", "moduleKey"]);
    expect(clarity.set.mock.calls.filter(([key]) => replayTags.has(key))).toEqual([
      ["surface", "editor"],
      ...(siteType ? [["site_type", siteType]] : []),
      ["moduleKey", editorContext.moduleKey],
    ]);
    expect(clarity.identify).toHaveBeenCalledWith(editorContext.accountId);
  });

  it.each([
    ["https://ZenUml.atlassian.net/wiki", "PRODUCTION"],
    ["https://lite-prod.atlassian.net", "PRODUCTION"],
    ["https://whimet4.atlassian.net", "DEVELOPMENT"],
    ["https://lite-stg.atlassian.net", "STAGING"],
    ["https://lite-dev.atlassian.net", "DEVELOPMENT"],
    ["https://dia-stg.atlassian.net", "PRODUCTION"],
    ["https://example-tenant.atlassian.net", "STAGING"],
    ["https://example-tenant.atlassian.net", "DEVELOPMENT"],
    [undefined, "STAGING"],
  ])("never records our own site %s in %s, before any lookup", async (siteUrl, environmentType) => {
    const loadClarity = vi.fn();
    const fetchOptOut = vi.fn().mockResolvedValue({ CLARITY_OPT_OUT: false });
    const fetchGeo = vi.fn().mockResolvedValue(true);
    const result = await startClarityReplay({
      getForgeContext: async () => ({ ...editorContext, siteUrl, environmentType }),
      productType: "lite",
      fetchOptOut,
      fetchGeo,
      loadClarity,
      storage: memoryStorage(),
    });

    expect(result).toEqual({ outcome: "skipped_internal" });
    expect(fetchOptOut).not.toHaveBeenCalled();
    expect(fetchGeo).not.toHaveBeenCalled();
    expect(loadClarity).not.toHaveBeenCalled();
  });

  it.each([
    ["an inline viewer", { ...editorContext, extension: {} }],
    ["a context without a Confluence site", { ...editorContext, cloudId: undefined }],
  ])("skips %s without asking the geo endpoint", async (_label, context) => {
    const fetchGeo = vi.fn().mockResolvedValue(true);
    const result = await startClarityReplay({ getForgeContext: async () => context, ...lite, fetchGeo });
    expect(result.outcome).toBe("skipped_surface");
    expect(fetchGeo).not.toHaveBeenCalled();
  });

  it.each(["full", "asyncapi", undefined])("skips the %s variant and never asks the geo endpoint", async (productType) => {
    const fetchGeo = vi.fn().mockResolvedValue(true);
    const result = await startClarityReplay({ getForgeContext: async () => editorContext, productType, fetchGeo });
    expect(result.outcome).toBe("skipped_variant");
    expect(fetchGeo).not.toHaveBeenCalled();
  });

  it.each([
    ["opted out", { CLARITY_OPT_OUT: true }],
    ["unknown (lookup failed)", {}],
  ])("skips when the site or account is %s and never asks the geo endpoint", async (_label, answer) => {
    const fetchGeo = vi.fn().mockResolvedValue(true);
    const fetchOptOut = vi.fn().mockResolvedValue(answer);
    const result = await startClarityReplay({ getForgeContext: async () => editorContext, ...lite, fetchOptOut, fetchGeo });
    expect(result.outcome).toBe("skipped_opt_out");
    expect(fetchOptOut).toHaveBeenCalledWith("acc-1");
    expect(fetchGeo).not.toHaveBeenCalled();
  });

  it("skips when the opt-out lookup throws", async () => {
    const result = await startClarityReplay({
      getForgeContext: async () => editorContext,
      ...lite,
      fetchOptOut: async () => {
        throw new Error("offline");
      },
      fetchGeo: async () => true,
    });
    expect(result.outcome).toBe("skipped_opt_out");
  });

  it("records the diagramly variant", async () => {
    const result = await startClarityReplay({
      getForgeContext: async () => editorContext,
      productType: "diagramly",
      fetchOptOut: notOptedOut,
      fetchGeo: async () => true,
      loadClarity: async () => fakeClarity(),
      storage: memoryStorage(),
    });
    expect(result.outcome).toBe("started");
  });

  it.each([
    ["refused", async () => false, "skipped_geo", "0"],
    ["unreachable", async () => Promise.reject(new Error("offline")), "skipped_unreachable", "u"],
  ])("skips when the geo check is %s and caches the no", async (_label, fetchGeo, outcome, cached) => {
    const clarity = fakeClarity();
    const storage = memoryStorage();
    const result = await startClarityReplay({
      getForgeContext: async () => editorContext,
      ...lite,
      fetchGeo,
      loadClarity: async () => clarity,
      storage,
    });
    expect(result.outcome).toBe(outcome);
    expect(clarity.start).not.toHaveBeenCalled();
    expect(storage.data["zenuml.clarityGeoAllow"]).toBe(cached);
  });

  it("uses a cached geo answer without a request", async () => {
    const fetchGeo = vi.fn();
    const result = await startClarityReplay({
      getForgeContext: async () => editorContext,
      ...lite,
      fetchGeo,
      loadClarity: async () => fakeClarity(),
      storage: memoryStorage({ "zenuml.clarityGeoAllow": "1" }),
    });
    expect(result.outcome).toBe("started");
    expect(fetchGeo).not.toHaveBeenCalled();
  });

  it("reports failed when the SDK throws", async () => {
    const result = await startClarityReplay({
      getForgeContext: async () => editorContext,
      ...lite,
      fetchGeo: async () => true,
      loadClarity: async () => ({
        ...fakeClarity(),
        start: () => {
          throw new Error("boom");
        },
      }),
      storage: null,
    });
    expect(result.outcome).toBe("failed");
  });

  it("starts at most once per iframe", async () => {
    const clarity = fakeClarity();
    const deps = {
      getForgeContext: async () => editorContext,
      ...lite,
      fetchGeo: async () => true,
      loadClarity: async () => clarity,
      storage: memoryStorage(),
    };
    await Promise.all([startClarityReplay(deps), startClarityReplay(deps)]);
    expect(clarity.start).toHaveBeenCalledTimes(1);
  });

  it("records the insert-hint page banner when the banner asks for it", async () => {
    const clarity = fakeClarity();
    const bannerContext = { ...editorContext, moduleKey: "zenuml-page-banner", extension: {} };
    const deps = {
      getForgeContext: async () => bannerContext,
      ...lite,
      fetchGeo: async () => true,
      loadClarity: async () => clarity,
      storage: memoryStorage(),
    };
    // Mixpanel init in the banner iframe asks first, with no surface: skipped.
    expect((await startClarityReplay(deps)).outcome).toBe("skipped_surface");
    const result = await startClarityReplay({ ...deps, surface: "insert_hint" });
    expect(result.outcome).toBe("started");
    expect(clarity.set).toHaveBeenCalledWith("surface", "insert_hint");
    // Later callers without a surface get the same recording, not a second start.
    expect((await startClarityReplay(deps)).outcome).toBe("started");
    expect(clarity.start).toHaveBeenCalledTimes(1);
  });

  it("keeps the banner variant and geo gates", async () => {
    const clarity = fakeClarity();
    const bannerContext = { ...editorContext, moduleKey: "zenuml-page-banner", extension: {} };
    const result = await startClarityReplay({
      surface: "insert_hint",
      getForgeContext: async () => bannerContext,
      productType: "full",
      fetchGeo: async () => true,
      loadClarity: async () => clarity,
      storage: memoryStorage(),
    });
    expect(result.outcome).toBe("skipped_variant");
    expect(clarity.start).not.toHaveBeenCalled();
  });

  it("returns the recording's player link when Clarity reports the visitor id", async () => {
    const result = await startClarityReplay({
      getForgeContext: async () => editorContext,
      ...lite,
      fetchGeo: async () => true,
      loadClarity: async () => fakeClarity("rlthf3", "u9x2k1"),
      storage: memoryStorage(),
    });
    expect(result).toEqual({
      outcome: "started",
      sessionId: "rlthf3",
      replayUrl: `https://clarity.microsoft.com/player/${CLARITY_PROJECT_ID}/u9x2k1/rlthf3/`,
    });
  });
});

describe("geo check outcomes (default fetch path)", () => {
  const CACHE = "zenuml.clarityGeoAllow";

  function run(storage: ReturnType<typeof memoryStorage> | null, clarity = fakeClarity()) {
    return startClarityReplay({
      getForgeContext: async () => editorContext,
      ...lite,
      loadClarity: async () => clarity,
      storage,
    });
  }

  function jsonResponse(body: unknown, ok = true) {
    return { ok, json: async () => body };
  }

  it("starts and caches 1 when the Worker says allow", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ allow: true }));
    vi.stubGlobal("fetch", fetchMock);
    const storage = memoryStorage();
    const clarity = fakeClarity();
    expect((await run(storage, clarity)).outcome).toBe("started");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(storage.data[CACHE]).toBe("1");
  });

  it.each([
    ["allow false", { allow: false }],
    ["allow missing", {}],
  ])("skips_geo and caches 0 for 200 with %s", async (_label, body) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(body)));
    const storage = memoryStorage();
    const clarity = fakeClarity();
    expect((await run(storage, clarity)).outcome).toBe("skipped_geo");
    expect(clarity.start).not.toHaveBeenCalled();
    expect(storage.data[CACHE]).toBe("0");
  });

  it("skips_geo and caches 0 when the response is not ok", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ allow: true }, false)));
    const storage = memoryStorage();
    expect((await run(storage)).outcome).toBe("skipped_geo");
    expect(storage.data[CACHE]).toBe("0");
  });

  it("skipped_timeout and caches t when the 2 s timer aborts the request", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        })),
    );
    const storage = memoryStorage();
    const clarity = fakeClarity();
    const pending = run(storage, clarity);
    await vi.advanceTimersByTimeAsync(2000);
    expect((await pending).outcome).toBe("skipped_timeout");
    expect(clarity.start).not.toHaveBeenCalled();
    expect(storage.data[CACHE]).toBe("t");
  });

  it("skipped_unreachable and caches u when fetch rejects for another reason", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const storage = memoryStorage();
    const clarity = fakeClarity();
    expect((await run(storage, clarity)).outcome).toBe("skipped_unreachable");
    expect(clarity.start).not.toHaveBeenCalled();
    expect(storage.data[CACHE]).toBe("u");
  });

  it("skipped_unreachable and caches u when the body is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      }),
    );
    const storage = memoryStorage();
    expect((await run(storage)).outcome).toBe("skipped_unreachable");
    expect(storage.data[CACHE]).toBe("u");
  });

  it.each([
    ["0", "skipped_geo"],
    ["t", "skipped_timeout"],
    ["u", "skipped_unreachable"],
    ["1", "started"],
  ])("answers a cached %s as %s without a request", async (cached, outcome) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const storage = memoryStorage({ [CACHE]: cached });
    expect((await run(storage)).outcome).toBe(outcome);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(storage.data[CACHE]).toBe(cached);
  });

  it("asks the Worker when the cache holds another value", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ allow: false }));
    vi.stubGlobal("fetch", fetchMock);
    const storage = memoryStorage({ [CACHE]: "garbage" });
    expect((await run(storage)).outcome).toBe("skipped_geo");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(storage.data[CACHE]).toBe("0");
  });

  it("asks the Worker when storage throws", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ allow: true }));
    vi.stubGlobal("fetch", fetchMock);
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect((await startClarityReplay({
      getForgeContext: async () => editorContext,
      ...lite,
      loadClarity: async () => fakeClarity(),
      storage: throwing,
    })).outcome).toBe("started");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps an injected fetchGeo answer of timeout or unreachable", async () => {
    for (const [answer, outcome] of [["timeout", "skipped_timeout"], ["unreachable", "skipped_unreachable"]] as const) {
      _resetClarityReplayForTests();
      const result = await startClarityReplay({
        getForgeContext: async () => editorContext,
        ...lite,
        fetchGeo: async () => answer,
        loadClarity: async () => fakeClarity(),
        storage: memoryStorage(),
      });
      expect(result.outcome).toBe(outcome);
    }
  });
});

describe("Global Privacy Control", () => {
  function deps(overrides: Record<string, unknown> = {}) {
    const clarity = fakeClarity();
    const fetchGeo = vi.fn(async () => true);
    const fetchOptOut = vi.fn(notOptedOut);
    const loadClarity = vi.fn(async () => clarity);
    return {
      clarity, fetchGeo, fetchOptOut, loadClarity,
      run: () => startClarityReplay({
        getForgeContext: async () => editorContext,
        productType: "lite",
        fetchOptOut, fetchGeo, loadClarity,
        storage: memoryStorage(),
        ...overrides,
      }),
    };
  }

  it("does not start, ask the opt-out list or call stats.zenuml.com when GPC is on", async () => {
    const d = deps({ isGpcOn: () => true });
    expect(await d.run()).toEqual({ outcome: "skipped_gpc" });
    expect(d.fetchOptOut).not.toHaveBeenCalled();
    expect(d.fetchGeo).not.toHaveBeenCalled();
    expect(d.loadClarity).not.toHaveBeenCalled();
  });

  it.each([
    ["true", true, "skipped_gpc"],
    ["false", false, "started"],
    ["absent", undefined, "started"],
    ["the string \"1\"", "1", "started"],
  ])("reads navigator.globalPrivacyControl %s", async (_label, value, outcome) => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ allow: true })));
    vi.stubGlobal("fetch", fetchSpy);
    if (value === undefined) {
      vi.stubGlobal("navigator", { ...navigator });
    } else {
      vi.stubGlobal("navigator", { ...navigator, globalPrivacyControl: value });
    }
    const clarity = fakeClarity();
    const result = await startClarityReplay({
      getForgeContext: async () => editorContext,
      ...lite,
      loadClarity: async () => clarity,
      storage: memoryStorage(),
    });
    expect(result.outcome).toBe(outcome);
    const statsCalls = fetchSpy.mock.calls.filter(([url]) => String(url).startsWith("https://stats.zenuml.com"));
    expect(statsCalls.length).toBe(outcome === "skipped_gpc" ? 0 : 1);
  });

  it("wins over the editor, fullscreen, insert hint and welcome surfaces alike", async () => {
    for (const surface of ["editor", "fullscreen", "insert_hint", "welcome"] as const) {
      _resetClarityReplayForTests();
      const d = deps({ surface, isGpcOn: () => true });
      expect(await d.run()).toEqual({ outcome: "skipped_gpc" });
      expect(d.loadClarity).not.toHaveBeenCalled();
    }
  });

  it("sends no tag, not even one queued by a render, and the test switch cannot skip it", async () => {
    setClarityTag("macro_type", "sequence");
    const d = deps({
      isGpcOn: () => true,
      isTestSwitchOn: () => true,
      appVersion: "v2027.01.010000-lite",
      getClientDomain: () => "example-tenant",
      getForgeContext: async () => ({ ...editorContext, siteUrl: "https://lite-dev.atlassian.net", environmentType: "DEVELOPMENT" }),
    });
    expect(await d.run()).toEqual({ outcome: "skipped_gpc" });
    setClarityTag("mode", "editor");
    expect(d.loadClarity).not.toHaveBeenCalled();
    expect(d.clarity.set).not.toHaveBeenCalled();
    expect(d.fetchGeo).not.toHaveBeenCalled();
  });

  it("is checked before the internal-site gate", async () => {
    const d = deps({
      isGpcOn: () => true,
      getForgeContext: async () => ({ ...editorContext, siteUrl: "https://lite-dev.atlassian.net", environmentType: "DEVELOPMENT" }),
    });
    expect(await d.run()).toEqual({ outcome: "skipped_gpc" });
  });
});
