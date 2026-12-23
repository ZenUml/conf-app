// Runs the real cleanup() with a fake Forge CLI: no network, synthetic sites.
import { pathToFileURL } from 'node:url';
const { cleanup } = await import(pathToFileURL(process.argv[2]).href);
const row = (id, environment, site) => ({ id, environment, site });
const all = [...Array.from({ length: 150 }, (_, i) => row(`p${i}`, 'production', `s${i}.example.net`)),
  row('a', 'pr-7', 'a.example.net'), row('b', 'pr-7', 'b.example.net')];
const cases = {
  '1. First read misses the row for b.example.net': { list: (n, truth) => truth.filter(r => r.id !== 'b') },
  '2. First read misses the whole last page': { list: (n, truth) => truth.slice(0, 100) },
  '3. Only the re-check is incomplete: b survives, no row for it': {
    list: (n, truth) => (n === 1 ? truth : truth.filter(r => r.environment !== 'pr-7')), total: n => (n <= 2 ? 152 : 151) },
};
const cell = s => `│ ${s} │ DEVELOPMENT │ ${s} │ 2026-12-01 │`;
for (const [name, { list, total = () => 152 }] of Object.entries(cases)) {
  console.log(`\n=== ${name}`);
  let truth = all, lists = 0, counts = 0, gone = false;
  const forge = async args => {
    if (args[0] === 'install') return JSON.stringify(list(++lists, truth));
    if (args[1] === 'list') return `Environment ID │ Type │ Name │\n${cell('development')}\n${gone ? '' : cell('pr-7')}`;
    if (args[0] === 'uninstall') truth = truth.filter(r => r.environment !== 'pr-7' || r.site !== args[2]);
    if (args[1] === 'delete') gone = true;
    console.log(`  >>> forge ${args.join(' ')}`);
    return '';
  };
  const fetchPull = async () => ({ state: 'closed', closed_at: '2026-12-01T00:00:00Z' });
  await cleanup({ pr: 7, forge, fetchPull, countInstalls: async () => total(++counts) })
    .then(() => console.log('exit 0'), error => console.log(`Error: ${error.message}\nexit 1`));
}
