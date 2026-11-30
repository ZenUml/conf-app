// Probe for the public macro-icon endpoint (functions/macro-icon/[name].ts).
//
// The Forge manifest points the macro icons at GET <backend>/macro-icon/<name>.png, so a broken
// endpoint shows a broken icon in every customer's Confluence insert menu. This script fetches
// each icon and compares it with the file in the repo. No dependencies, no LLM, no tokens.
//
// The probe NEVER sends a Referer header. The endpoint logs a D1 row and a Mixpanel event only for
// a Referer on *.atlassian.net, so a probe run writes neither.
//
// Usage: node scripts/ci/macro-icon-probe.mjs [baseUrl ...]
//   Base URLs also come from MACRO_ICON_PROBE_BASES (comma or whitespace separated).
//   Default: https://conf-lite.zenuml.com (Lite and Diagramly production backend).
//   To add Full production later, pass https://conf-full.zenuml.com once Full serves the endpoint.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const DEFAULT_BASES = ["https://conf-lite.zenuml.com"];
export const ICONS = ["mermaid", "swagger", "drawio"];
export const NEGATIVE_NAME = "nope";
const TIMEOUT_MS = 15_000;
const RETRY_DELAY_MS = 2_000;

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function parseBases(args, env = {}) {
  const raw = [...args, ...String(env.MACRO_ICON_PROBE_BASES ?? "").split(/[\s,]+/)]
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return raw.length ? [...new Set(raw)] : DEFAULT_BASES;
}

export function iconFilePath(name) {
  return new URL(`../../public/image/macro_icon_${name}.png`, import.meta.url);
}

// Returns an array of failure strings; empty means the response is correct.
export function checkIconResponse({ status, headers, bytes }, expectedBytes) {
  const problems = [];
  if (status !== 200) problems.push(`status ${status}, expected 200`);
  const type = headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("image/png")) problems.push(`content-type "${type}", expected image/png`);
  const corp = (headers.get("cross-origin-resource-policy") ?? "").toLowerCase();
  if (corp !== "cross-origin") problems.push(`cross-origin-resource-policy "${corp}", expected cross-origin`);
  if (bytes) {
    const got = sha256(bytes);
    const want = sha256(expectedBytes);
    if (got !== want) {
      problems.push(`body sha256 ${got.slice(0, 12)} (${bytes.length} bytes) differs from repo file ${want.slice(0, 12)} (${expectedBytes.length} bytes)`);
    }
  } else {
    problems.push("no body");
  }
  return problems;
}

export function checkNotFoundResponse({ status }) {
  return status === 404 ? [] : [`status ${status}, expected 404`];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One GET with no Referer. Retries once after a short delay on a network error, a timeout or a 5xx.
export async function fetchWithRetry(url, { fetchImpl = fetch, delayMs = RETRY_DELAY_MS, timeoutMs = TIMEOUT_MS } = {}) {
  let last;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await sleep(delayMs);
    try {
      const res = await fetchImpl(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
      const bytes = Buffer.from(await res.arrayBuffer());
      last = { status: res.status, headers: res.headers, bytes };
      if (res.status < 500) return last;
    } catch (e) {
      last = { error: e instanceof Error ? e.message : String(e) };
    }
  }
  return last;
}

export async function probeBase(base, { fetchImpl, delayMs, readIcon = (n) => readFileSync(iconFilePath(n)) } = {}) {
  const results = [];
  for (const name of ICONS) {
    const url = `${base}/macro-icon/${name}.png`;
    const res = await fetchWithRetry(url, { fetchImpl, delayMs });
    const problems = res.error ? [`request failed: ${res.error}`] : checkIconResponse(res, readIcon(name));
    results.push({ check: `${name}.png`, url, ok: problems.length === 0, problems });
  }
  const url = `${base}/macro-icon/${NEGATIVE_NAME}.png`;
  const res = await fetchWithRetry(url, { fetchImpl, delayMs });
  const problems = res.error ? [`request failed: ${res.error}`] : checkNotFoundResponse(res);
  results.push({ check: `${NEGATIVE_NAME}.png (expects 404)`, url, ok: problems.length === 0, problems });
  return results;
}

export async function run(bases, opts = {}, log = console.log) {
  let failed = 0;
  let total = 0;
  for (const base of bases) {
    for (const r of await probeBase(base, opts)) {
      total++;
      if (!r.ok) failed++;
      log(`${r.ok ? "PASS" : "FAIL"} ${r.url}${r.ok ? "" : ` - ${r.problems.join("; ")}`}`);
    }
  }
  log(`${failed ? "FAILED" : "OK"}: ${total - failed}/${total} checks passed across ${bases.length} base URL(s)`);
  return failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await run(parseBases(process.argv.slice(2), process.env));
}
