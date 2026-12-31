#!/usr/bin/env node
// Release verification against a live MCP endpoint, as our own traffic: every
// request carries the internal probe key (mcp-probe-key.mjs), so the server
// records it as `internal_probe: true`. Use this instead of a hand-written
// curl or a connector; a call without the key counts as a customer unless its
// client name is in INTERNAL_CLIENT_NAMES (functions/agent-link/mcpAnalytics.ts).
import { mcpProbeHeaders } from './mcp-probe-key.mjs';

const USAGE = `Usage: node scripts/ci/mcp-verify.mjs <https://endpoint/mcp> [--tool <name>] [--args '<json>'] [--bearer-env <VAR>] [--client <name>]

  Runs initialize, tools/list and, with --tool, one tools/call.
  Default --tool for a render endpoint: render_diagram on a one-line sequence.
  --bearer-env names an env var holding an OAuth access token (headless /agent-link/mcp).
  --client defaults to release-verify, a name the server knows as ours.
  Needs MCP_INTERNAL_PROBE_KEY (env or .env.forge.local).`;

export async function verifyMcp({ endpoint, tool, args = {}, bearer, client = 'release-verify', headers = mcpProbeHeaders(), fetchImpl = fetch }) {
  const url = new URL(endpoint);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new Error('MCP verification requires HTTPS');
  let id = 0;
  let session;
  const rpc = async (method, params) => {
    const notification = method.startsWith('notifications/');
    const response = await fetchImpl(url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...headers,
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        ...(session ? { 'mcp-session-id': session } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...(notification ? {} : { id: ++id }), method, ...(params ? { params } : {}) }),
    });
    if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
    if (method === 'initialize') session = response.headers.get('mcp-session-id') ?? undefined;
    if (notification) return undefined;
    const text = await response.text();
    const payload = response.headers.get('content-type')?.includes('text/event-stream')
      ? text.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => JSON.parse(line.slice(5).trim())).find(value => value.id === id)
      : JSON.parse(text);
    if (!payload?.result || payload.error) throw new Error(`${method}: ${payload?.error?.message ?? 'no JSON-RPC result'}`);
    return payload.result;
  };
  const initialized = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: client, version: '1' } });
  await rpc('notifications/initialized');
  const tools = (await rpc('tools/list')).tools?.map(t => t.name) ?? [];
  const report = { endpoint, server: initialized.serverInfo, tools };
  const name = tool ?? (tools.includes('render_diagram') ? 'render_diagram' : undefined);
  if (name) {
    const callArgs = tool ? args : { diagramType: 'sequence', source: 'Alice -> Bob: release verify' };
    const result = await rpc('tools/call', { name, arguments: callArgs });
    if (result.isError) throw new Error(`${name} returned an error: ${JSON.stringify(result.content ?? []).slice(0, 300)}`);
    report.called = name;
    report.structuredContent = result.structuredContent;
  }
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || !argv.length) {
    console.log(USAGE);
    process.exit(argv.length ? 0 : 1);
  }
  const option = name => {
    const index = argv.indexOf(name);
    return index < 0 ? undefined : argv.splice(index, 2)[1];
  };
  const tool = option('--tool');
  const args = JSON.parse(option('--args') ?? '{}');
  const bearerEnv = option('--bearer-env');
  const client = option('--client');
  try {
    const bearer = bearerEnv ? process.env[bearerEnv] : undefined;
    if (bearerEnv && !bearer) throw new Error(`${bearerEnv} is empty`);
    const report = await verifyMcp({ endpoint: argv[0], tool, args, bearer, ...(client ? { client } : {}) });
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
