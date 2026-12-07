#!/usr/bin/env node
// Production MCP release verification, run by .github/workflows/mcp-release-verify.yml
// so a release needs no local probe key. Each target is checked as our own
// traffic (mcp-verify.mjs sends MCP_INTERNAL_PROBE_KEY) and the results go to
// a JSON file and the job summary. Never print the key or request headers.
import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { mcpProbeHeaders } from './mcp-probe-key.mjs';
import { verifyMcp } from './mcp-verify.mjs';

export const TARGETS = {
  render: { kind: 'render', endpoint: 'https://zenuml.com/mcp' },
  'render-conf-lite': { kind: 'render', endpoint: 'https://conf-lite.zenuml.com/mcp' },
  'headless-lite': { kind: 'headless', endpoint: 'https://conf-lite.zenuml.com/agent-link/mcp' },
};

const NO_TOKEN = 'Authenticated tools (initialize, tools/list, tools/call) need a user OAuth token; Actions has none. Run `node scripts/ci/mcp-verify.mjs <endpoint> --bearer-env <VAR>` locally with a signed-in token.';

const getJson = async (fetchImpl, url) => {
  const response = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
};

// The Worker's /mcp/health names its deployed commit; compare it when asked.
async function checkRender({ endpoint, expectSha, headers, fetchImpl }) {
  const record = { checks: [], skipped: [] };
  const health = await getJson(fetchImpl, new URL('/mcp/health', endpoint));
  record.commit = health.commit;
  record.server = { name: health.service, version: health.version };
  record.checks.push(`health: commit ${health.commit?.slice(0, 12)}, dirty ${health.dirty}`);
  if (health.dirty !== false) throw Object.assign(new Error('deployed source was dirty'), { record });
  if (expectSha) {
    record.commitCheck = health.commit === expectSha ? 'match' : 'mismatch';
    if (record.commitCheck === 'mismatch') throw Object.assign(new Error(`deployed commit ${health.commit} is not the expected ${expectSha}`), { record });
  } else {
    record.commitCheck = 'not requested';
  }
  const report = await verifyMcp({ endpoint, headers, fetchImpl });
  record.server = { ...record.server, mcp: `${report.server?.name} ${report.server?.version}` };
  record.checks.push(`initialize, tools/list (${report.tools.length} tools), tools/call ${report.called}`);
  if (report.called !== 'render_diagram') throw Object.assign(new Error('render_diagram is not listed'), { record });
  return record;
}

// Without a user token, check what an unauthenticated client sees: the OAuth
// discovery documents and a 401 that points at them. Production Pages exposes
// no deployed commit.
async function checkHeadless({ endpoint, headers, fetchImpl }) {
  const record = { checks: [], skipped: [NO_TOKEN], commitCheck: 'not exposed by production Pages', server: { name: 'serverInfo needs a token' } };
  const url = new URL(endpoint);
  const metadataUrl = new URL(`/.well-known/oauth-protected-resource${url.pathname}`, url.origin).href;
  const resource = await getJson(fetchImpl, metadataUrl);
  if (resource.resource !== endpoint) throw Object.assign(new Error(`protected-resource metadata names ${resource.resource}`), { record });
  const issuer = resource.authorization_servers?.[0];
  if (!issuer) throw Object.assign(new Error('protected-resource metadata lists no authorization server'), { record });
  record.checks.push('protected-resource metadata');
  const server = await getJson(fetchImpl, new URL('/.well-known/oauth-authorization-server', issuer));
  if (server.issuer !== issuer || !server.token_endpoint || !server.authorization_endpoint) {
    throw Object.assign(new Error('authorization-server metadata is incomplete'), { record });
  }
  record.checks.push('authorization-server metadata');
  const response = await fetchImpl(url, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'release-verify', version: '1' } } }),
  });
  const challenge = response.headers.get('www-authenticate') ?? '';
  if (response.status !== 401 || !challenge.includes(metadataUrl)) {
    throw Object.assign(new Error(`unauthenticated initialize: HTTP ${response.status}, expected 401 with a challenge naming the metadata`), { record });
  }
  record.checks.push('unauthenticated initialize: 401 with challenge');
  return record;
}

export async function verifyRelease({ targets, expectSha, headers = mcpProbeHeaders(), fetchImpl = fetch, now = () => new Date() }) {
  const results = [];
  for (const name of targets) {
    const target = TARGETS[name];
    if (!target) throw new Error(`Unknown target ${name}; expected one of ${Object.keys(TARGETS).join(', ')}`);
    const check = target.kind === 'render' ? checkRender : checkHeadless;
    const checkedAt = now().toISOString();
    try {
      const record = await check({ endpoint: target.endpoint, expectSha, headers, fetchImpl });
      results.push({ target: name, endpoint: target.endpoint, checkedAt, result: record.skipped.length ? 'pass (partial)' : 'pass', ...record });
    } catch (error) {
      results.push({ target: name, endpoint: target.endpoint, checkedAt, result: 'fail', checks: [], skipped: [], ...error.record, error: error.message });
    }
  }
  return { ok: results.every(r => r.result !== 'fail'), expectSha: expectSha ?? null, results };
}

const cell = value => String(value ?? '—').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function summaryMarkdown({ ok, expectSha, results }, { expectRef } = {}) {
  const lines = [
    '### MCP release verification',
    '',
    `Overall: **${ok ? 'PASS' : 'FAIL'}**`,
    '',
    `Expected commit: ${expectSha ? `\`${expectSha}\`${expectRef && expectRef !== expectSha ? ` (${cell(expectRef)})` : ''}` : 'not requested'}`,
    '',
    '| Target | Endpoint | Result | Server | Deployed commit | Commit check | Checked (UTC) |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...results.map(r => `| ${r.target} | ${r.endpoint} | ${r.result} | ${cell(r.server ? [r.server.name, r.server.version, r.server.mcp && `(MCP ${r.server.mcp})`].filter(Boolean).join(' ') : undefined)} | ${r.commit ? `\`${r.commit}\`` : '—'} | ${cell(r.commitCheck)} | ${r.checkedAt} |`),
    '',
  ];
  for (const r of results) {
    lines.push(`**${r.target}**`, '');
    for (const check of r.checks ?? []) lines.push(`- passed: ${cell(check)}`);
    if (r.error) lines.push(`- failed: ${cell(r.error)}`);
    for (const skip of r.skipped ?? []) lines.push(`- SKIPPED: ${cell(skip)}`);
    lines.push('');
  }
  return lines.join('\n');
}

async function main() {
  const argv = process.argv.slice(2);
  const option = name => {
    const index = argv.indexOf(name);
    return index < 0 ? undefined : argv.splice(index, 2)[1];
  };
  const requested = option('--targets') ?? 'all';
  const expectSha = option('--expect-sha') || undefined;
  const expectRef = option('--expect-ref') || undefined;
  const output = option('--output');
  if (expectSha && !/^[a-f0-9]{40}$/.test(expectSha)) throw new Error('--expect-sha requires a full 40-character commit');
  const targets = requested === 'all' ? Object.keys(TARGETS) : requested.split(',').map(t => t.trim()).filter(Boolean);
  const report = await verifyRelease({ targets, expectSha });
  const markdown = summaryMarkdown(report, { expectRef });
  if (output) writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  console.log(markdown);
  if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
