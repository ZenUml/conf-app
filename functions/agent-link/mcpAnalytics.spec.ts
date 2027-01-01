import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { INTERNAL_CLIENT_NAMES, clientInfoFromMeta, isKnownBot } from './mcpAnalytics';

const request = (userAgent = 'node') => new Request('https://example.test/mcp', { headers: { 'User-Agent': userAgent } });
const client = (name: string) => ({ name, version: '1.0' });

describe('isKnownBot', () => {
  it.each([
    'internet-census-mcp-scanner',
    'agent-index',
    'agentready-probe',
    'nagent-readiness',
    'openapps-schema-probe',
    'pluginfast-mcp-directory',
    'Kitporter catalog research',
  ])('marks the scanner or directory crawler %s', (name) => {
    expect(isKnownBot(request(), client(name))).toBe(true);
  });

  it.each(['claude-code', 'openai-mcp (Codex)', 'Anthropic/ClaudeAI', 'agent-index-client', 'unknown'])(
    'leaves the client %s alone',
    (name) => {
      expect(isKnownBot(request(), client(name))).toBe(false);
    },
  );

  it('marks a CensysInspect User-Agent whatever the client says', () => {
    expect(isKnownBot(request('Mozilla/5.0 (compatible; CensysInspect/1.1)'), client('claude-code'))).toBe(true);
  });
});

describe('INTERNAL_CLIENT_NAMES', () => {
  it.each(['mcp-verify.mjs', 'mcp-release-verify.mjs', 'check-render-mcp.mjs'])('holds the name scripts/ci/%s sends', (file) => {
    const source = readFileSync(`scripts/ci/${file}`, 'utf8');
    const names = [...source.matchAll(/clientInfo: \{ name: '([^']+)'|client = '([^']+)'/g)].map((m) => m[1] ?? m[2]);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(INTERNAL_CLIENT_NAMES).toContain(name);
  });

  it.each(['claude', 'claude-code', 'claude-ai', 'Anthropic/ClaudeAI', 'cursor', 'cursor-vscode', 'codex-mcp-client', 'openai-mcp', 'mcp-inspector', 'probe', 'test', 'unknown'])(
    'never holds %s, which a customer can send',
    (name) => {
      expect(INTERNAL_CLIENT_NAMES.has(name)).toBe(false);
    },
  );
});

describe('clientInfoFromMeta', () => {
  const KEY = 'io.modelcontextprotocol/clientInfo';

  it('reads the client a request names', () => {
    expect(clientInfoFromMeta({ _meta: { [KEY]: { name: 'release-verify', version: '1' } } })).toEqual({ name: 'release-verify', version: '1' });
  });

  it.each([undefined, null, 'x', {}, { _meta: null }, { _meta: 'x' }, { _meta: {} }, { _meta: { [KEY]: null } }, { _meta: { [KEY]: { name: 5 } } }])(
    'is undefined, without throwing, for %j',
    (params) => {
      expect(clientInfoFromMeta(params)).toBeUndefined();
    },
  );
});
