#!/usr/bin/env node
// Wait for deployment readiness only. The protocol/render smoke runs once, after this.
//
// After a deploy, Cloudflare answers some requests from the previous Worker
// version for a while. Measured on preview on 2026-12-23: old answers up to 55
// seconds after the first new one, once after 17.9 seconds of new answers only.
// So readiness needs `stableMs` without a single old answer, from both:
// - /mcp/health, the deployed commit;
// - /mcp-app/build-info.json, the asset manifest the smoke compares.
// Old answers are rare near the end, so each round sends `samples` requests to
// both, each on its own connection because the smoke starts with a new one.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export async function waitForRenderMcp({
  url, sha, timeoutMs = 120_000, intervalMs = 5000, requestTimeoutMs = 5000, stableMs = 30_000, samples = 3, stableIntervalMs = 1000,
  fetchImpl = fetch, now = Date.now,
  sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
}) {
  assert.equal(new URL(url).protocol, 'https:', 'Health readiness requires HTTPS');
  assert.match(sha ?? '', /^[a-f0-9]{40}$/, 'Expected commit must be a full 40-character SHA');
  assert.ok(timeoutMs > 0 && timeoutMs <= 120_000, 'Readiness budget must be at most 120 seconds');
  assert.ok(intervalMs > 0 && intervalMs <= 5000, 'Health polling interval must be at most 5 seconds');
  assert.ok(requestTimeoutMs > 0 && requestTimeoutMs <= 5000, 'Health request timeout must be at most 5 seconds');
  assert.ok(stableMs > 0 && stableMs < timeoutMs, 'Stable period must be shorter than the readiness budget');
  assert.ok(stableIntervalMs > 0 && stableIntervalMs <= intervalMs, 'Stable polling interval must not exceed the health polling interval');
  assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 10, 'Samples per round must be between 1 and 10');
  const manifestUrl = new URL('/mcp-app/build-info.json', url).href;
  let stableSince = null;
  let lastProblem = 'no response';
  const started = now();
  const evidence = { ok: false, url, expectedCommit: sha, startedAt: new Date(started).toISOString(), elapsedMs: 0, attempts: [] };
  const finish = () => { evidence.elapsedMs = now() - started; return evidence; };
  const fail = message => {
    const error = new Error(message);
    error.evidence = { ...finish(), error: message };
    throw error;
  };
  // Resolves to { problem } unless the answer is JSON with HTTP 200.
  const readJson = async (target, name) => {
    try {
      const response = await fetchImpl(target, {
        method: 'GET', redirect: 'manual', headers: { connection: 'close' },
        signal: AbortSignal.timeout(Math.max(1, Math.min(requestTimeoutMs, timeoutMs - (now() - started)))),
      });
      const { status } = response;
      if (status >= 300 && status < 400) return { status, redirect: true, problem: `${name} redirect HTTP ${status}` };
      if (status !== 200) return { status, problem: `${name} HTTP ${status}` };
      const text = await response.text();
      try {
        return { status, body: JSON.parse(text) };
      } catch {
        return { status, problem: `invalid ${name} JSON` };
      }
    } catch (error) {
      return { problem: error.name === 'TimeoutError' || error.name === 'AbortError' ? `${name} request timeout` : `${name} network error` };
    }
  };
  // One bad sample makes the round bad; that sample is the one kept as evidence.
  const worst = (results, mismatch) => {
    const checked = results.map(result => ({ ...result, problem: result.problem ?? mismatch(result.body) }));
    return checked.find(result => result.redirect) ?? checked.find(result => result.problem) ?? checked[0];
  };
  const commitOf = body => (typeof body?.commit === 'string' ? body.commit : null);
  while (now() - started < timeoutMs) {
    const roundStarted = now();
    const attempt = { attempt: evidence.attempts.length + 1, elapsedMs: roundStarted - started };
    evidence.attempts.push(attempt);
    const read = (target, name) => Promise.all(Array.from({ length: samples }, () => readJson(target, name)));
    const [health, manifest] = await Promise.all([
      read(url, 'health').then(results => worst(results, body => (body?.commit === sha && body?.dirty === false
        ? undefined : 'health commit or clean-source marker does not match'))),
      read(manifestUrl, 'manifest').then(results => worst(results, body => (body?.commit === sha
        ? undefined : 'manifest commit does not match'))),
    ]);
    const problem = health.problem ?? manifest.problem;
    Object.assign(attempt, {
      status: health.status, commit: commitOf(health.body), dirty: typeof health.body?.dirty === 'boolean' ? health.body.dirty : null,
      manifestStatus: manifest.status, manifestCommit: commitOf(manifest.body), reason: problem ?? 'ready',
    });
    const redirected = [health, manifest].find(result => result.redirect);
    if (redirected) fail(`Readiness rejected ${redirected.problem}; redirects are not accepted`);
    if (problem) {
      stableSince = null;
      lastProblem = problem;
    } else {
      stableSince ??= roundStarted;
      if (roundStarted - stableSince >= stableMs && now() - started < timeoutMs) {
        evidence.ok = true;
        return finish();
      }
    }
    const remaining = timeoutMs - (now() - started);
    if (remaining <= 0) break;
    await sleep(Math.min(problem ? intervalMs : stableIntervalMs, remaining));
  }
  fail(`Readiness timed out after ${timeoutMs}ms without ${stableMs}ms of matching answers; last problem: ${lastProblem}`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('Usage: node scripts/ci/wait-for-render-mcp.mjs --sha <40-character-commit> [--output evidence.json] <https://endpoint/mcp/health>');
    return;
  }
  const option = name => {
    const index = args.indexOf(name);
    return index < 0 ? undefined : args.splice(index, 2)[1];
  };
  const sha = option('--sha');
  const output = option('--output');
  let evidence;
  try {
    assert.equal(args.length, 1, 'Provide exactly one health endpoint URL');
    evidence = await waitForRenderMcp({ url: args[0], sha });
    const notReady = evidence.attempts.filter(attempt => attempt.reason !== 'ready').length;
    console.log(`Render MCP health and asset manifest ready for commit ${sha} after ${evidence.elapsedMs}ms (${evidence.attempts.length} rounds, ${notReady} not ready)`);
  } catch (error) {
    evidence = error.evidence ?? { ok: false, url: args[0], expectedCommit: sha, error: error.message };
    process.exitCode = 1;
    console.error(error.message);
  } finally {
    if (output) await writeFile(output, `${JSON.stringify(evidence, null, 2)}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
