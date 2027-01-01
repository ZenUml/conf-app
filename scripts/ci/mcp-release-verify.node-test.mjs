import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import yaml from 'js-yaml';
import { summaryMarkdown, verifyRelease } from './mcp-release-verify.mjs';

const KEY = 'k'.repeat(40);
const SHA = 'a'.repeat(40);
const headers = { 'x-zenuml-internal-probe': KEY };
const now = () => new Date('2026-12-07T08:00:00Z');

// A fake production: the render Worker and the headless endpoint as an
// unauthenticated client sees them. `seen` records each request.
function fakeFetch({ commit = SHA, status401 = true } = {}) {
  const seen = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    seen.push({ url: url.href, probe: init.headers?.['x-zenuml-internal-probe'], auth: init.headers?.authorization });
    if (url.pathname === '/mcp/health') return Response.json({ service: 'zenuml-render-mcp', version: '1.1.0', commit, dirty: false });
    if (url.pathname === '/.well-known/oauth-protected-resource/agent-link/mcp') {
      return Response.json({ resource: 'https://conf-lite.zenuml.com/agent-link/mcp', authorization_servers: ['https://conf-lite.zenuml.com'] });
    }
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return Response.json({ issuer: 'https://conf-lite.zenuml.com', authorization_endpoint: 'https://conf-lite.zenuml.com/a', token_endpoint: 'https://conf-lite.zenuml.com/t' });
    }
    if (url.pathname === '/agent-link/mcp') {
      return status401
        ? Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32001 } }, { status: 401, headers: { 'www-authenticate': 'Bearer resource_metadata="https://conf-lite.zenuml.com/.well-known/oauth-protected-resource/agent-link/mcp"' } })
        : Response.json({ jsonrpc: '2.0', id: 1, result: {} });
    }
    const body = JSON.parse(init.body);
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    const result = {
      initialize: { serverInfo: { name: 'zenuml-render', version: '1.1.0' } },
      'tools/list': { tools: [{ name: 'render_diagram' }] },
      'tools/call': { structuredContent: { valid: true } },
    }[body.method];
    return Response.json({ jsonrpc: '2.0', id: body.id, result });
  };
  return { seen, fetchImpl };
}

test('every target passes and every request carries the probe key', async () => {
  const { seen, fetchImpl } = fakeFetch();
  const report = await verifyRelease({ targets: ['render', 'render-conf-lite', 'headless-lite'], expectSha: SHA, headers, fetchImpl, now });
  assert.equal(report.ok, true);
  assert.deepEqual(report.results.map(r => r.result), ['pass', 'pass', 'pass (partial)']);
  assert.deepEqual(report.results.map(r => r.commitCheck), ['match', 'match', 'not exposed by production Pages']);
  assert.equal(report.results[0].checkedAt, '2026-12-07T08:00:00.000Z');
  const mcpPosts = seen.filter(s => !s.url.includes('/.well-known/') && !s.url.endsWith('/health'));
  assert.ok(mcpPosts.every(s => s.probe === KEY));
  assert.ok(seen.every(s => s.auth === undefined), 'no bearer is sent');
});

test('a deployed commit other than the expected one fails that target', async () => {
  const { fetchImpl } = fakeFetch({ commit: 'b'.repeat(40) });
  const report = await verifyRelease({ targets: ['render'], expectSha: SHA, headers, fetchImpl, now });
  assert.equal(report.ok, false);
  assert.equal(report.results[0].commitCheck, 'mismatch');
  assert.match(report.results[0].error, /not the expected/);
});

test('a headless endpoint that answers without a token fails', async () => {
  const { fetchImpl } = fakeFetch({ status401: false });
  const report = await verifyRelease({ targets: ['headless-lite'], headers, fetchImpl, now });
  assert.equal(report.ok, false);
  assert.match(report.results[0].error, /expected 401/);
});

test('the summary lists each target, marks skipped checks and never contains the key', async () => {
  const { fetchImpl } = fakeFetch();
  const report = await verifyRelease({ targets: ['render', 'headless-lite'], expectSha: SHA, headers, fetchImpl, now });
  const markdown = summaryMarkdown(report, { expectRef: 'v2026.12.071954-lite' });
  assert.match(markdown, /Overall: \*\*PASS\*\*/);
  assert.match(markdown, /\| render \| https:\/\/zenuml\.com\/mcp \| pass \|/);
  assert.match(markdown, /v2026\.12\.071954-lite/);
  assert.match(markdown, /SKIPPED: Authenticated tools/);
  assert.ok(!markdown.includes(KEY));
});

test('an unknown target is refused', async () => {
  await assert.rejects(verifyRelease({ targets: ['nope'], headers, fetchImpl: fakeFetch().fetchImpl }), /Unknown target/);
});

for (const [file, job] of [['mcp-release-verify.yml', 'verify'], ['followup-collector-run.yml', 'run']]) {
  test(`${file} sets up Node without the package manager cache, because pnpm is not installed`, async () => {
    const workflow = yaml.load(await readFile(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8'));
    const setupNode = workflow.jobs[job].steps.find(step => step.uses?.startsWith('actions/setup-node@'));
    assert.equal(setupNode.with['package-manager-cache'], false);
    assert.equal(setupNode.with.cache, undefined);
  });
}
