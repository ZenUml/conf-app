import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mcpProbeHeaders, mcpProbeKey } from './mcp-probe-key.mjs';
import { verifyMcp } from './mcp-verify.mjs';

const KEY = 'k'.repeat(40);
const noFile = join(tmpdir(), 'no-such-env-file');

test('the probe key comes from the environment first', () => {
  assert.equal(mcpProbeKey({ env: { MCP_INTERNAL_PROBE_KEY: KEY }, envFile: noFile }), KEY);
});

test('else from .env.forge.local', () => {
  const dir = mkdtempSync(join(tmpdir(), 'probe-key-'));
  const envFile = join(dir, '.env.forge.local');
  writeFileSync(envFile, `FORGE_ENV=dev\nMCP_INTERNAL_PROBE_KEY="${KEY}"\n`);
  assert.equal(mcpProbeKey({ env: {}, envFile }), KEY);
});

test('a missing key fails the call instead of counting it as a customer', () => {
  assert.throws(() => mcpProbeHeaders({ env: {}, envFile: noFile }), /MCP_INTERNAL_PROBE_KEY is not set/);
  assert.deepEqual(mcpProbeHeaders({ required: false, env: {}, envFile: noFile }), {});
});

test('every request carries the probe key, and the render tool is called by default', async () => {
  const seen = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ method: body.method, probe: init.headers['x-zenuml-internal-probe'], session: init.headers['mcp-session-id'] });
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    const result = {
      initialize: { serverInfo: { name: 'zenuml-render' } },
      'tools/list': { tools: [{ name: 'render_diagram' }] },
      'tools/call': { structuredContent: { valid: true } },
    }[body.method];
    return Response.json({ jsonrpc: '2.0', id: body.id, result }, { headers: body.method === 'initialize' ? { 'mcp-session-id': 's1' } : {} });
  };
  const report = await verifyMcp({ endpoint: 'https://example.test/mcp', headers: mcpProbeHeaders({ env: { MCP_INTERNAL_PROBE_KEY: KEY }, envFile: noFile }), fetchImpl });
  assert.deepEqual(seen.map(s => s.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  assert.ok(seen.every(s => s.probe === KEY));
  assert.deepEqual(seen.slice(1).map(s => s.session), ['s1', 's1', 's1']);
  assert.equal(report.called, 'render_diagram');
  assert.deepEqual(report.structuredContent, { valid: true });
});

test('refuses plain HTTP to a remote host', async () => {
  await assert.rejects(verifyMcp({ endpoint: 'http://example.test/mcp', headers: {} }), /HTTPS/);
});
