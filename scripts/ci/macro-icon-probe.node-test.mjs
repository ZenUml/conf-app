import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ICONS,
  DEFAULT_BASES,
  iconFilePath,
  parseBases,
  probeBase,
  run,
  fetchWithRetry,
} from "./macro-icon-probe.mjs";

const BASE = "https://example.test";
const files = Object.fromEntries(ICONS.map((n) => [n, readFileSync(iconFilePath(n))]));
const readIcon = (n) => files[n];

const good = (bytes) => ({
  status: 200,
  headers: { "content-type": "image/png", "cross-origin-resource-policy": "cross-origin" },
  bytes,
});

// Builds a fetch mock from a handler (pathname, callIndexForThatUrl) -> spec | Error.
function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    const idx = calls.filter((c) => c.url === url).length;
    calls.push({ url, init });
    const spec = handler(new URL(url).pathname, idx);
    if (spec instanceof Error) throw spec;
    return new Response(spec.bytes ?? "", { status: spec.status, headers: spec.headers ?? {} });
  };
  fn.calls = calls;
  return fn;
}

const healthy = (path) => {
  const m = /\/macro-icon\/(\w+)\.png/.exec(path);
  return m && files[m[1]] ? good(files[m[1]]) : { status: 404 };
};
const opts = (fetchImpl) => ({ fetchImpl, delayMs: 0, readIcon });
const failuresOf = (results) => results.filter((r) => !r.ok);

test("parseBases: default, args, env, dedupe and trailing slash", () => {
  assert.deepEqual(parseBases([], {}), DEFAULT_BASES);
  assert.deepEqual(
    parseBases(["https://a.test/"], { MACRO_ICON_PROBE_BASES: "https://b.test, https://a.test" }),
    ["https://a.test", "https://b.test"],
  );
});

test("all checks pass and no Referer header is sent", async () => {
  const f = mockFetch(healthy);
  const results = await probeBase(BASE, opts(f));
  assert.equal(results.length, 4);
  assert.deepEqual(failuresOf(results), []);
  for (const c of f.calls) {
    const h = c.init.headers ?? {};
    assert.equal(h.Referer ?? h.referer, undefined);
  }
});

test("wrong status fails", async () => {
  const f = mockFetch((p) => (p.includes("mermaid") ? { status: 404 } : healthy(p)));
  const bad = failuresOf(await probeBase(BASE, opts(f)));
  assert.equal(bad.length, 1);
  assert.match(bad[0].problems[0], /status 404, expected 200/);
});

test("wrong content-type fails", async () => {
  const f = mockFetch((p) =>
    p.includes("swagger")
      ? { ...good(files.swagger), headers: { "content-type": "text/html", "cross-origin-resource-policy": "cross-origin" } }
      : healthy(p),
  );
  const bad = failuresOf(await probeBase(BASE, opts(f)));
  assert.equal(bad.length, 1);
  assert.match(bad[0].problems.join(), /content-type "text\/html"/);
});

test("byte mismatch fails", async () => {
  const f = mockFetch((p) => (p.includes("drawio") ? good(Buffer.from("not a png")) : healthy(p)));
  const bad = failuresOf(await probeBase(BASE, opts(f)));
  assert.equal(bad.length, 1);
  assert.match(bad[0].problems.join(), /sha256/);
});

test("missing cross-origin-resource-policy fails", async () => {
  const f = mockFetch((p) =>
    p.includes("mermaid") ? { ...good(files.mermaid), headers: { "content-type": "image/png" } } : healthy(p),
  );
  const bad = failuresOf(await probeBase(BASE, opts(f)));
  assert.equal(bad.length, 1);
  assert.match(bad[0].problems.join(), /cross-origin-resource-policy/);
});

test("retry after a network error then success", async () => {
  const f = mockFetch((p, i) => (p.includes("mermaid") && i === 0 ? new Error("ECONNRESET") : healthy(p)));
  assert.deepEqual(failuresOf(await probeBase(BASE, opts(f))), []);
  assert.equal(f.calls.filter((c) => c.url.includes("mermaid")).length, 2);
});

test("retry after a 5xx then success; persistent 5xx fails after one retry", async () => {
  const flaky = mockFetch((p, i) => (p.includes("swagger") && i === 0 ? { status: 503 } : healthy(p)));
  assert.deepEqual(failuresOf(await probeBase(BASE, opts(flaky))), []);
  const down = mockFetch(() => ({ status: 502 }));
  const res = await fetchWithRetry(`${BASE}/macro-icon/mermaid.png`, { fetchImpl: down, delayMs: 0 });
  assert.equal(res.status, 502);
  assert.equal(down.calls.length, 2);
});

test("a 4xx is not retried", async () => {
  const f = mockFetch(() => ({ status: 404 }));
  await fetchWithRetry(`${BASE}/macro-icon/mermaid.png`, { fetchImpl: f, delayMs: 0 });
  assert.equal(f.calls.length, 1);
});

test("negative check fails when /macro-icon/nope.png does not return 404", async () => {
  const f = mockFetch((p) => (p.includes("nope") ? { status: 200, bytes: "<html>" } : healthy(p)));
  const bad = failuresOf(await probeBase(BASE, opts(f)));
  assert.equal(bad.length, 1);
  assert.match(bad[0].check, /nope/);
  assert.match(bad[0].problems[0], /expected 404/);
});

test("run returns 0 when healthy and 1 on any failure, printing a summary", async () => {
  const lines = [];
  assert.equal(await run([BASE], opts(mockFetch(healthy)), (l) => lines.push(l)), 0);
  assert.match(lines.at(-1), /^OK: 4\/4/);
  const out = [];
  assert.equal(await run([BASE], opts(mockFetch(() => ({ status: 500 }))), (l) => out.push(l)), 1);
  assert.match(out.at(-1), /^FAILED: 0\/4/);
});
