// Serves the bundled render path and the real Mermaid files with the build's
// import map, and can put a cut-off copy of one module into the HTTP cache: a
// 200 whose Content-Length matches the short body, so the browser keeps it.
import { readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { build, type Rollup } from 'vite';
import { mermaidIntegrity } from '../../../../scripts/build/mermaid-integrity.mjs';

const ROOT = resolve(__dirname, '../../../..');
const DIST = join(ROOT, 'node_modules/mermaid/dist');
const VENDOR = '/vendor/mermaid/';

async function bundle(): Promise<Map<string, string | Uint8Array>> {
  const result = await build({
    configFile: false,
    root: ROOT,
    base: '/app/',
    logLevel: 'silent',
    publicDir: false,
    resolve: { alias: { '@': join(ROOT, 'src') } },
    build: {
      write: false,
      minify: false,
      modulePreload: false,
      rollupOptions: {
        input: join(__dirname, 'entry.ts'),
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
  cut?: 'once' | 'always';
  /** Runs in the page as a module. */
  script?: string;
}

export async function serveModuleRetry({ victim, bytes, cut = 'once', script = '' }: Options = {}) {
  const app = await bundle();
  const tags = await mermaidIntegrity(DIST).transformIndexHtml.handler('', { path: '/index.html' });
  const head = tags.map((t) => `<script type="${t.attrs.type}">${t.children}</script>`).join('');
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
    if (!path.startsWith(VENDOR) || !path.endsWith('.mjs')) return void res.writeHead(404).end();
    const name = path.slice(VENDOR.length);
    const count = (requests.get(name) ?? 0) + 1;
    requests.set(name, count);
    let body = readFileSync(join(DIST, name));
    if (victim && name.endsWith(victim) && (cut === 'always' || count === 1)) body = body.subarray(0, bytes);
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
