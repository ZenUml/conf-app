import { execFileSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import { createContext, SourceTextModule } from 'node:vm';

const ref = process.argv[2];
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const load = (file) => git('show', ref + ':' + file);
const context = createContext({ Request, Response, Headers, URL, JSON, console });
const response = new SourceTextModule(stripTypeScriptTypes(load('functions/OkResponse.ts')), { context });
const route = new SourceTextModule(stripTypeScriptTypes(
  load('functions/forge-page-capture.ts').replace(/^import .*from "@cloudflare\/workers-types";\n/m, ''),
), { context });
await route.link((name) => {
  if (name !== './OkResponse') throw new Error('Unexpected import: ' + name);
  return response;
});
await route.evaluate();
console.log('Authenticated POST • synthetic fixture • ' + git('rev-parse', '--short', ref).trim());
console.log('Configuration          HTTP   Body consumed   JSON calls   R2 writes   Response reason');
for (const [label, setting] of [
  ['Missing', undefined], ['Empty', ''], ['Whitespace only', ' \t\n'], ['Separators only', ' , '], ['Listed site', ' sibling, fixture '],
]) {
  let jsonCalls = 0;
  let writes = 0;
  const env = {
    PAGE_CAPTURE_SECRET: 'fixture-token',
    DB: { prepare: () => ({ bind: () => ({ first: async () => ({ clientDomain: 'fixture.example.invalid' }) }) }) },
    EVENT_BUCKET: { head: async () => null, put: async () => { writes++; } },
    ...(setting === undefined ? {} : { PAGE_CAPTURE_ALLOWED_DOMAINS: setting }),
  };
  const request = new Request('https://example.invalid/forge-page-capture', {
    method: 'POST',
    headers: { 'X-Page-Capture-Token': 'fixture-token' },
    body: JSON.stringify({ cloudId: 'fixture-site', contentId: 'fixture-page', versionNumber: 1, body: { value: 'synthetic', representation: 'storage' } }),
  });
  const parse = request.json.bind(request);
  request.json = () => { jsonCalls++; return parse(); };
  const result = await route.namespace.onRequest({ request, env });
  const data = await result.json();
  const status = data.reason ?? ('stored: ' + data.stored);
  console.log([label.padEnd(23), String(result.status).padEnd(7), String(request.bodyUsed).padEnd(16),
    String(jsonCalls).padEnd(13), String(writes).padEnd(12), status].join(''));
}
