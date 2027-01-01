// Serves the bundled render path and the real Mermaid files with the build's
// import map, and can put a cut-off copy of one module into the HTTP cache: a
// 200 whose Content-Length matches the short body, so the browser keeps it.
import { readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, type Rollup } from 'vite';
import { mermaidIntegrity as thisTreeIntegrity } from '../../../../scripts/build/mermaid-integrity.mjs';

// Both copies of the Mermaid files; a version with one copy never asks for the second.
const VENDOR = /^\/vendor\/mermaid(-retry)?\/(.+\.mjs)$/;

async function bundle(root: string): Promise<Map<string, string | Uint8Array>> {
  const result = await build({
    configFile: false,
    root,
    base: '/app/',
    logLevel: 'silent',
    publicDir: false,
    resolve: { alias: { '@': join(root, 'src') } },
    build: {
      write: false,
      minify: false,
      modulePreload: false,
      rollupOptions: {
        input: join(root, 'tests/e2e-tests/mermaid-engines/module-retry/entry.ts'),
        output: { entryFileNames: 'entry.js' },
      },
    },
  });
  const { output } = result as Rollup.RollupOutput;
  return new Map(output.map((o) => [`/app/${o.fileName}`, o.type === 'chunk' ? o.code : o.source]));
}

interface Options {
  /** The end of a Mermaid file name. */
  victim?: string;
  bytes?: number;
  /** `once`: the first request for the first copy. `always`: every request, both copies. */
  cut?: 'once' | 'always';
  /** `truncate` (default) answers 200 with `bytes`; `503` answers an uncached error. */
  fail?: 'truncate' | '503';
  /** The source tree under test, so another commit can be measured. */
  root?: string;
  /** Runs in the page as a module. */
  script?: string;
}

export async function serveModuleRetry({
  victim, bytes, cut = 'once', fail = 'truncate', script = '',
  root = process.env.MODULE_RETRY_ROOT ?? resolve(__dirname, '../../../..'),
}: Options = {}) {
  const dist = join(root, 'node_modules/mermaid/dist');
  // Another tree brings its own build plugin.
  const mermaidIntegrity: typeof thisTreeIntegrity = process.env.MODULE_RETRY_ROOT
    ? (await import(/* @vite-ignore */ pathToFileURL(join(root, 'scripts/build/mermaid-integrity.mjs')).href)).mermaidIntegrity
    : thisTreeIntegrity;
  const app = await bundle(root);
  const tags = await mermaidIntegrity(dist).transformIndexHtml.handler('', { path: '/index.html' });
  const head = tags.map((t: { attrs: { type: string }; children: string }) => `<script type="${t.attrs.type}">${t.children}</script>`).join('');
  const html = `<!doctype html><head>${head}<script type="module" src="/app/entry.js"></script>`
    + `</head><body><script type="module">${script}</script></body>`;
  const requests = new Map<string, number>();
  const reports: any[] = [];

  const send = (res: ServerResponse, type: string, body: string | Uint8Array, cache: string) => res
    .writeHead(200, { 'content-type': type, 'content-length': Buffer.byteLength(body), 'cache-control': cache })
    .end(body);

  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://local').pathname;
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => { reports.push(JSON.parse(body)); res.writeHead(204).end(); });
      return;
    }
    if (path === '/') return void send(res, 'text/html', html, 'no-store');
    if (app.has(path)) return void send(res, 'text/javascript', app.get(path)!, 'no-store');
    const vendor = VENDOR.exec(path);
    if (!vendor) return void res.writeHead(404).end();
    const [, second, name] = vendor;
    // `requests` keys: the file name, prefixed with `retry/` for the second copy.
    const key = second ? `retry/${name}` : name;
    const count = (requests.get(key) ?? 0) + 1;
    requests.set(key, count);
    let body = readFileSync(join(dist, name));
    if (victim && name.endsWith(victim) && (cut === 'always' || (!second && count === 1))) {
      if (fail === '503') return void res.writeHead(503, { 'cache-control': 'no-store' }).end();
      body = body.subarray(0, bytes);
    }
    send(res, 'text/javascript', body, 'public, max-age=31536000, immutable');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));

  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    reports,
    victimRequests: () => [...requests].filter(([name]) => name.endsWith(victim!)).reduce((sum, [, n]) => sum + n, 0),
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
