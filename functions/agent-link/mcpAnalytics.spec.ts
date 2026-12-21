import { describe, expect, it } from 'vitest';
import { isKnownBot } from './mcpAnalytics';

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
