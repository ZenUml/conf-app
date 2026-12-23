// @vitest-environment node
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import { describe, it, expect } from 'vitest';
import { waitForRenderMcp } from './wait-for-render-mcp.mjs';

const sha = 'a'.repeat(40);
const url = 'https://preview.example/mcp/health';
const ready = () => Response.json({ commit: sha, dirty: false });
function fixture(responses, timeoutMs = 120_000) {
  let clock = 0;
  const requests = [];
  const sleeps = [];
  return {
    requests, sleeps, elapsed: () => clock,
    run: () => waitForRenderMcp({
      url, sha, timeoutMs, now: () => clock,
      sleep: async milliseconds => { sleeps.push(milliseconds); clock += milliseconds; },
      fetchImpl: async (requested, options) => {
        requests.push({ requested, options });
        const result = responses[Math.min(requests.length - 1, responses.length - 1)];
        if (result instanceof Error) throw result;
        return typeof result === 'function' ? result() : result;
      },
    }),
  };
}
describe('bounded Render MCP health readiness', () => {
  it('waits for a first-deployment 404 to become the expected clean commit', async () => {
    const f = fixture([new Response('', { status: 404 }), ready]);
    const report = await f.run();
    expect(report.ok).toBe(true);
    expect(report.attempts).toHaveLength(4);
    expect(f.sleeps).toEqual([5000, 1000, 1000]);
    expect(f.requests.every(request => request.options.method === 'GET' && request.options.redirect === 'manual')).toBe(true);
    expect(f.requests.every(request => request.requested === url && request.options.signal instanceof AbortSignal)).toBe(true);
  });
  it('waits for the exact commit instead of accepting an older healthy deployment', async () => {
    const f = fixture([Response.json({ commit: 'b'.repeat(40), dirty: false }), ready]);
    const report = await f.run();
    expect(report.ok).toBe(true);
    expect(report.attempts[0].reason).toMatch(/commit/);
  });
  it('does not accept one ready answer while the previous version is still being served', async () => {
    // Run 44832521286: health answered old, new (accepted as ready), and 170 ms later old again.
    const old = () => Response.json({ commit: 'b'.repeat(40), dirty: false });
    const f = fixture([old, ready, old, ready, ready, ready]);
    const report = await f.run();
    expect(report.ok).toBe(true);
    expect(report.attempts.map(attempt => attempt.commit === sha)).toEqual([false, true, false, true, true, true]);
    expect(f.sleeps).toEqual([5000, 1000, 5000, 1000, 1000]);
  });
  it('fails when the expected commit never stays for three answers in a row', async () => {
    const old = () => Response.json({ commit: 'b'.repeat(40), dirty: false });
    let turn = 0;
    const f = fixture([() => (turn++ % 2 ? ready() : old())], 20_000);
    await expect(f.run()).rejects.toMatchObject({ evidence: { ok: false } });
  });
  it('recovers from a health network error without rerunning tool calls', async () => {
    const f = fixture([new TypeError('fetch failed'), ready]);
    const report = await f.run();
    expect(report.ok).toBe(true);
    expect(report.attempts[0].reason).toMatch(/network/);
    expect(f.requests).toHaveLength(4);
  });
  it('recovers from a short request timeout', async () => {
    const error = Object.assign(new Error('request timed out'), { name: 'TimeoutError' });
    const report = await fixture([error, ready]).run();
    expect(report.ok).toBe(true);
    expect(report.attempts[0].reason).toMatch(/timeout/);
  });
  it('never accepts a matching commit marked dirty', async () => {
    const f = fixture([() => Response.json({ commit: sha, dirty: true })], 11_000);
    await expect(f.run()).rejects.toMatchObject({ evidence: { ok: false, elapsedMs: 11_000 } });
    expect(f.elapsed()).toBe(11_000);
    expect(f.sleeps).toEqual([5000, 5000, 1000]);
  });
  it('bounds invalid health JSON to the deadline', async () => {
    const f = fixture([() => new Response('<html>SPA</html>')], 12_000);
    try { await f.run(); throw new Error('Unexpected success'); }
    catch (error) {
      expect(error.evidence.ok).toBe(false);
      expect(error.evidence.elapsedMs).toBe(12_000);
      expect(error.evidence.attempts.every(attempt => /invalid/.test(attempt.reason))).toBe(true);
    }
  });
  it('stops persistent 404 responses within the 120 second total budget', async () => {
    const f = fixture([() => new Response('', { status: 404 })]);
    await expect(f.run()).rejects.toMatchObject({ evidence: { ok: false, elapsedMs: 120_000 } });
    expect(f.elapsed()).toBe(120_000);
    expect(f.requests).toHaveLength(24);
    expect(f.sleeps.every(delay => delay <= 5000)).toBe(true);
  });
  it('rejects redirects immediately without following or retrying', async () => {
    const f = fixture([new Response(null, { status: 302, headers: { location: 'https://elsewhere.example' } }), ready]);
    await expect(f.run()).rejects.toThrow(/redirect.*302/i);
    expect(f.requests).toHaveLength(1);
    expect(f.sleeps).toEqual([]);
  });
  it('rejects insecure URLs or malformed expected commits before any request', async () => {
    await expect(waitForRenderMcp({ url: 'http://example.test/health', sha })).rejects.toThrow(/HTTPS/);
    await expect(waitForRenderMcp({ url, sha: 'short' })).rejects.toThrow(/commit/);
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
