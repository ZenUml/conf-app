// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import yaml from 'js-yaml';
import { describe, it, expect } from 'vitest';
import { waitForRenderMcp } from './wait-for-render-mcp.mjs';

const sha = 'a'.repeat(40);
const previousSha = 'b'.repeat(40);
const url = 'https://preview.example/mcp/health';
const manifestUrl = 'https://preview.example/mcp-app/build-info.json';
const ready = () => Response.json({ commit: sha, dirty: false });
const old = () => Response.json({ commit: previousSha, dirty: false });
const answer = result => {
  if (result instanceof Error) throw result;
  return typeof result === 'function' ? result() : result.clone();
};
const SAMPLES = 3;
// `responses` and `manifests` are consumed one per round; the last one repeats.
// Either can also be a function of the elapsed milliseconds and the sample number.
function fixture(responses, { timeoutMs, manifests = [ready] } = {}) {
  let clock = 0;
  const requests = [];
  const manifestRequests = [];
  const sleeps = [];
  const pick = (source, index) => (typeof source === 'function'
    ? source(clock, index % SAMPLES)
    : answer(source[Math.min(Math.floor(index / SAMPLES), source.length - 1)]));
  return {
    requests, manifestRequests, sleeps, elapsed: () => clock,
    run: () => waitForRenderMcp({
      url, sha, timeoutMs, now: () => clock,
      sleep: async milliseconds => { sleeps.push(milliseconds); clock += milliseconds; },
      fetchImpl: async (requested, options) => {
        const [log, source] = requested === manifestUrl ? [manifestRequests, manifests] : [requests, responses];
        log.push({ requested, options });
        return pick(source, log.length - 1);
      },
    }),
  };
}
describe('Render MCP readiness while Cloudflare still serves the previous version', () => {
  it('does not finish before an old health answer that follows three new ones', async () => {
    // Runs 51318157987 and 51254953738: health was new three times in a row over
    // 3 seconds, then the smoke's first request got the previous commit.
    const f = fixture(elapsed => (elapsed > 2000 && elapsed <= 4000 ? old() : ready()));
    const report = await f.run();
    expect(report.ok).toBe(true);
    expect(report.attempts.some(attempt => attempt.commit === previousSha)).toBe(true);
    expect(report.elapsedMs).toBeGreaterThanOrEqual(34_000);
  });
  it('does not finish while the asset manifest is still the previous one', async () => {
    // Production run 50906688697: health was new, build-info.json was not.
    const f = fixture([ready], { manifests: elapsed => (elapsed < 6000 ? old() : ready()) });
    const report = await f.run();
    expect(report.ok).toBe(true);
    expect(report.attempts[0]).toMatchObject({ commit: sha, manifestCommit: previousSha });
    expect(report.attempts[0].reason).toMatch(/manifest commit/);
    expect(report.elapsedMs).toBeGreaterThanOrEqual(36_000);
  });
  it('starts the stable period again after one old answer', async () => {
    // Measured on preview: an old answer after 17.9 seconds of new ones only.
    const f = fixture([ready], { manifests: elapsed => (elapsed === 18_000 ? old() : ready()) });
    const report = await f.run();
    expect(report.ok).toBe(true);
    expect(report.elapsedMs).toBeGreaterThanOrEqual(48_000);
  });
  it('still finishes when old answers go on for more than a minute', async () => {
    // Run 51331502673, attempt 1: the last old answer came 64 seconds into the wait.
    const f = fixture(elapsed => (elapsed <= 95_000 ? old() : ready()));
    expect((await f.run()).ok).toBe(true);
  });
  it('counts a round as old when only one of its connections gets the previous version', async () => {
    const f = fixture((elapsed, sample) => (elapsed === 0 && sample === 1 ? old() : ready()));
    const report = await f.run();
    expect(report.attempts[0]).toMatchObject({ commit: previousSha });
    expect(report.attempts[0].reason).toMatch(/health commit/);
    expect(report.elapsedMs).toBeGreaterThanOrEqual(35_000);
  });
  it('opens a new connection for every request, as the smoke does', async () => {
    let connections = 0;
    const server = createServer((_, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ commit: sha, dirty: false }));
    });
    server.on('connection', () => { connections += 1; });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      let clock = 0;
      const report = await waitForRenderMcp({
        url, sha, now: () => clock, sleep: async milliseconds => { clock += milliseconds; },
        fetchImpl: (_, options) => fetch(`http://127.0.0.1:${server.address().port}/`, options),
      });
      expect(connections).toBe(report.attempts.length * 2 * SAMPLES);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });
});
describe('Render MCP readiness still fails on a wrong deployment', () => {
  it.each([
    ['health never reports the expected commit', [old], [ready], /health commit/],
    ['the manifest never reports the expected commit', [ready], [old], /manifest commit/],
    ['the build is marked dirty', [() => Response.json({ commit: sha, dirty: true })], [ready], /clean-source/],
    ['the manifest is missing', [ready], [new Response('', { status: 404 })], /manifest HTTP 404/],
    ['health answers with the SPA shell', [() => new Response('<html>SPA</html>')], [ready], /invalid health JSON/],
    ['health is missing', [new Response('', { status: 404 })], [ready], /health HTTP 404/],
  ])('%s: fails at the 240 second limit', async (_, responses, manifests, reason) => {
    const f = fixture(responses, { manifests });
    await expect(f.run()).rejects.toMatchObject({ message: expect.stringMatching(reason), evidence: { ok: false, elapsedMs: 240_000 } });
    expect(f.elapsed()).toBe(240_000);
    expect(f.sleeps.every(delay => delay <= 5000)).toBe(true);
  });
  it('fails when old and new answers never stop alternating', async () => {
    const f = fixture(elapsed => (elapsed % 20_000 < 1000 ? old() : ready()));
    await expect(f.run()).rejects.toMatchObject({ evidence: { ok: false, elapsedMs: 240_000 } });
  });
  it.each([
    ['health', { responses: 'redirect', manifests: 'ready' }],
    ['manifest', { responses: 'ready', manifests: 'redirect' }],
  ])('rejects a %s redirect at once without following it', async (_, sources) => {
    const answers = { ready: [ready], redirect: [new Response(null, { status: 302, headers: { location: 'https://elsewhere.example' } })] };
    const f = fixture(answers[sources.responses], { manifests: answers[sources.manifests] });
    await expect(f.run()).rejects.toThrow(/redirect.*302/i);
    expect(f.requests).toHaveLength(SAMPLES);
    expect(f.sleeps).toEqual([]);
  });
  it('rejects insecure URLs or malformed expected commits before any request', async () => {
    await expect(waitForRenderMcp({ url: 'http://example.test/health', sha })).rejects.toThrow(/HTTPS/);
    await expect(waitForRenderMcp({ url, sha: 'short' })).rejects.toThrow(/commit/);
  });
});
describe('Render MCP readiness recovers from temporary errors', () => {
  it.each([
    ['a first-deployment 404', new Response('', { status: 404 }), /health HTTP 404/],
    ['a network error', new TypeError('fetch failed'), /health network error/],
    ['a request timeout', Object.assign(new Error('request timed out'), { name: 'TimeoutError' }), /health request timeout/],
  ])('%s', async (_, first, reason) => {
    const f = fixture([first, ready]);
    const report = await f.run();
    expect(report.ok).toBe(true);
    expect(report.attempts[0].reason).toMatch(reason);
    expect(f.sleeps[0]).toBe(5000);
    expect([...f.requests, ...f.manifestRequests].every(({ options }) => options.method === 'GET'
      && options.redirect === 'manual' && options.signal instanceof AbortSignal)).toBe(true);
  });
});
describe('Render MCP asset handoff from check to deploy', () => {
  const { jobs } = yaml.load(readFileSync(new URL('../../.github/workflows/render-mcp-deploy.yml', import.meta.url), 'utf8'));
  const assets = 'workers/render-mcp/dist/assets';
  const artifactName = (job, action) => job.steps.find(step => step.uses?.startsWith(action) && step.with?.path === assets).with.name;
  // Fails on any expression it does not know, so a missing output cannot pass as an empty name:
  // download-artifact treats an empty name as "download every artifact".
  const render = (template, values) => template.replace(/\$\{\{\s*(.+?)\s*\}\}/g, (_, expression) => {
    if (!values[expression]) throw new Error(`Unresolved expression: ${expression}`);
    return values[expression];
  });
  const github = attempt => ({ 'github.run_id': '42', 'github.run_attempt': String(attempt) });
  // A job that is not rerun keeps the outputs of the attempt it last ran in.
  const handoff = ({ checkAttempt, deployAttempt }) => {
    const outputs = Object.fromEntries(Object.entries(jobs.check.outputs ?? {})
      .map(([name, value]) => [`needs.check.outputs.${name}`, render(value, github(checkAttempt))]));
    return {
      uploaded: render(artifactName(jobs.check, 'actions/upload-artifact@'), github(checkAttempt)),
      downloaded: render(artifactName(jobs.deploy, 'actions/download-artifact@'), { ...github(deployAttempt), ...outputs }),
    };
  };
  it.each([
    ['first run', { checkAttempt: 1, deployAttempt: 1 }, 'render-mcp-assets-42-1'],
    ['only deploy rerun', { checkAttempt: 1, deployAttempt: 2 }, 'render-mcp-assets-42-1'],
    ['deploy rerun again after a full rerun', { checkAttempt: 2, deployAttempt: 3 }, 'render-mcp-assets-42-2'],
    ['full rerun', { checkAttempt: 2, deployAttempt: 2 }, 'render-mcp-assets-42-2'],
  ])('%s downloads the assets its check job uploaded', (_, attempts, expected) => {
    expect(handoff(attempts)).toEqual({ uploaded: expected, downloaded: expected });
  });
});
