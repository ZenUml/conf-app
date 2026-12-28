// Bundle each Forge function entry the way it would be resolved for Node, and list matched packages.
import { createRequire } from 'node:module';
const [root] = process.argv.slice(2);
const require = createRequire(root + '/package.json');
const vite = createRequire(require.resolve('vite/package.json'));
const { rolldown } = await import(vite.resolve('rolldown'));
const fs = await import('node:fs');
const names = [...fs.readFileSync(root + '/manifest.yml', 'utf8').matchAll(/handler:\s*([\w-]+)\./g)].map(m => m[1]);
const hits = {}; let modules = 0;
for (const n of [...new Set(names)]) {
  const input = ['ts', 'js'].map(e => `${root}/src/${n}.${e}`).find(fs.existsSync);
  if (!input) { console.log('no entry for', n); continue; }
  const b = await rolldown({ input, platform: 'node', resolve: { alias: { '@': root + '/src' } }, logLevel: 'silent' });
  const { output } = await b.generate({ format: 'esm' });
  for (const c of output) for (const id of c.moduleIds ?? []) {
    modules++;
    const m = id.match(/node_modules\/\.pnpm\/((?:qs|undici|cheerio|express|body-parser)@[\d.]+)/);
    if (m) (hits[m[1]] ??= new Set()).add(n);
  }
  await b.close();
}
console.log('entries', new Set(names).size, 'modules', modules, Object.fromEntries(Object.entries(hits).map(([k, v]) => [k, [...v]])));
