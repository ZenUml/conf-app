// 真实 renderMermaid + 真实 trackViewerRenderCrash；只把最后发送的 trackAnalyticsEvent 换成记录器
import { createRequire } from 'node:module'; import fs from 'node:fs';
const WT = process.env.WT; const dir = fs.readdirSync(WT + '/node_modules/.pnpm').filter((d) => d.startsWith('esbuild@')).at(-1);
const es = createRequire(import.meta.url)(`${WT}/node_modules/.pnpm/${dir}/node_modules/esbuild`);
await es.build({ entryPoints: [new URL('frame2.ts', import.meta.url).pathname], bundle: true, format: 'esm', minify: true, outfile: process.argv[2], absWorkingDir: WT, nodePaths: [WT + '/node_modules'],
  alias: { '@': WT + '/src' }, loader: { '.ttf': 'dataurl', '.woff2': 'dataurl', '.css': 'empty', '.svg': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'error',
  plugins: [{ name: 'sink', setup(b) { b.onResolve({ filter: /trackAnalyticsEvent$/ }, () => ({ path: 'sink', namespace: 's' })); b.onLoad({ filter: /.*/, namespace: 's' }, () => ({ contents: 'export const trackAnalyticsEvent = (n, p) => (window.__sent ??= []).push([n, p]);' })); } }] });
