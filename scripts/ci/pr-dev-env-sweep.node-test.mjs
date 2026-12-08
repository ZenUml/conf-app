import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, decide, parseEnvironmentNames, parseInstalls, plan, prNumbersOf, sitesOf } from './pr-dev-env-sweep.mjs';

// Shape of `forge environments list` from Forge CLI 13.5 (IDs shortened).
const table = names => `Showing all environments of the app:

✔ Environments fetched
┌────┬─────────────┬──────────────┬──────────────────────────┐
│ Environment ID │ Type        │ Name         │ Last deployed at         │
├────┼─────────────┼──────────────┼──────────────────────────┤
│ a1 │ PRODUCTION  │ production   │ 2026-11-28T06:55:19.807Z │
├────┼─────────────┼──────────────┼──────────────────────────┤
│ a2 │ STAGING     │ staging      │ 2026-11-29T00:04:42.427Z │
├────┼─────────────┼──────────────┼──────────────────────────┤
${names.map((n, i) => `│ b${i} │ ${i === 0 ? 'DEVELOPMENT' : '           '} │ ${n.padEnd(12)} │ 2026-11-27T07:36:11.976Z │`).join('\n├────┤             ├──────────────┼──────────────────────────┤\n')}
└────┴─────────────┴──────────────┴──────────────────────────┘
`;

const NOW = Date.parse('2026-11-29T12:00:00Z');
const closed = (closedAt, merged = true) => ({ state: 'closed', closed_at: closedAt, merged_at: merged ? closedAt : null });

test('reads every environment name from the table, including continuation rows', () => {
  assert.deepEqual(parseEnvironmentNames(table(['development', 'pr-1330', 'pr', 'yanhui'])),
    ['production', 'staging', 'development', 'pr-1330', 'pr', 'yanhui']);
});

test('a table without its header fails instead of reading as no environments', () => {
  assert.throws(() => parseEnvironmentNames('Error: not logged in'), /Unexpected/);
  assert.throws(() => parseEnvironmentNames(''), /Unexpected/);
});

test('only pr-<number> names count; the shared `pr` slot and other names never do', () => {
  assert.deepEqual(prNumbersOf(['pr', 'pr-1349', 'pr-1330', 'staging', 'pr-abc', 'xpr-12', 'pr-12x', 'pr-1330']), [1330, 1349]);
});

test('install list output that is not a JSON array fails', () => {
  assert.throws(() => parseInstalls('Error: something'), /did not return JSON/);
  assert.throws(() => parseInstalls('{"error":"x"}'), /did not return an array/);
  assert.deepEqual(sitesOf(parseInstalls(JSON.stringify([
    { environment: 'pr-7', site: 'b.example.net' },
    { environment: 'pr-7', site: 'a.example.net' },
    { environment: 'pr-70', site: 'c.example.net' },
    { environment: 'pr', site: 'd.example.net' },
  ])), 'pr-7'), ['a.example.net', 'b.example.net']);
});

test('decide keeps open PRs, unknown numbers and recently closed PRs', () => {
  assert.equal(decide({ pull: { state: 'open' }, now: NOW }).remove, false);
  assert.equal(decide({ pull: null, now: NOW }).remove, false);
  assert.equal(decide({ pull: closed('2026-11-29T11:30:00Z'), now: NOW, graceMinutes: 60 }).remove, false);
  assert.equal(decide({ pull: { state: 'closed', closed_at: null }, now: NOW }).remove, false);
});

test('decide removes PRs closed (merged or not) longer ago than the grace period', () => {
  assert.equal(decide({ pull: closed('2026-11-29T10:00:00Z'), now: NOW }).remove, true);
  assert.match(decide({ pull: closed('2026-11-20T10:00:00Z', false), now: NOW }).reason, /closed/);
});

test('plan returns one verdict per pr-N environment', async () => {
  const pulls = { 1330: { state: 'open' }, 1344: closed('2026-11-29T00:01:00Z'), 9999: null };
  const rows = await plan({
    forge: async () => table(['development', 'pr-1330', 'pr-1344', 'pr-9999', 'pr']),
    fetchPull: async pr => pulls[pr],
    now: NOW,
    graceMinutes: 60,
    log: () => {},
  });
  assert.deepEqual(rows.map(r => [r.pr, r.remove]), [[1330, false], [1344, true], [9999, false]]);
});

function fakeForge({ installs, environments }) {
  const calls = [];
  const forge = async args => {
    calls.push(args.join(' '));
    if (args[0] === 'install' && args[1] === 'list') return JSON.stringify(installs);
    if (args[0] === 'environments' && args[1] === 'list') return table(environments);
    if (args[0] === 'uninstall') {
      const site = args[args.indexOf('--site') + 1];
      const env = args[args.indexOf('-e') + 1];
      installs = installs.filter(i => !(i.site === site && i.environment === env));
      return '';
    }
    if (args[0] === 'environments' && args[1] === 'delete') {
      const env = args[args.indexOf('-e') + 1];
      environments = environments.filter(e => e !== env);
      return '';
    }
    throw new Error(`unexpected forge ${args.join(' ')}`);
  };
  return { forge, calls };
}

test('cleanup uninstalls from every site, then deletes the environment', async () => {
  const { forge, calls } = fakeForge({
    installs: [
      { environment: 'pr-7', site: 'a.example.net' },
      { environment: 'pr-7', site: 'b.example.net' },
      { environment: 'pr', site: 'a.example.net' },
    ],
    environments: ['development', 'pr-7', 'pr'],
  });
  const result = await cleanup({ pr: 7, forge, fetchPull: async () => closed('2026-11-29T00:00:00Z'), log: () => {} });
  assert.equal(result.removed, true);
  assert.deepEqual(calls.filter(c => !c.includes('list')), [
    'uninstall --site a.example.net --product confluence -e pr-7',
    'uninstall --site b.example.net --product confluence -e pr-7',
    'environments delete -e pr-7 --non-interactive',
  ]);
});

test('cleanup of an environment that is already gone changes nothing', async () => {
  const { forge, calls } = fakeForge({ installs: [], environments: ['development'] });
  await cleanup({ pr: 7, forge, fetchPull: async () => closed('2026-11-29T00:00:00Z'), log: () => {} });
  assert.deepEqual(calls.filter(c => !c.includes('list')), []);
});

test('cleanup keeps the environment of a reopened PR', async () => {
  const { forge, calls } = fakeForge({ installs: [{ environment: 'pr-7', site: 'a.example.net' }], environments: ['pr-7'] });
  const result = await cleanup({ pr: 7, forge, fetchPull: async () => ({ state: 'open' }), log: () => {} });
  assert.equal(result.removed, false);
  assert.deepEqual(calls, []);
});

test('cleanup refuses a number GitHub has no PR for', async () => {
  const { forge } = fakeForge({ installs: [], environments: ['pr-7'] });
  await assert.rejects(cleanup({ pr: 7, forge, fetchPull: async () => null, log: () => {} }), /no pull request/);
});

test('DRY_RUN reads but changes nothing', async () => {
  const { forge, calls } = fakeForge({ installs: [{ environment: 'pr-7', site: 'a.example.net' }], environments: ['pr-7'] });
  const result = await cleanup({ pr: 7, forge, fetchPull: async () => closed('2026-11-29T00:00:00Z'), dryRun: true, log: () => {} });
  assert.deepEqual(result, { removed: false, sites: ['a.example.net'], exists: true });
  assert.ok(calls.every(c => c.includes('list')));
});

test('a failing install list stops cleanup before anything is deleted', async () => {
  const calls = [];
  const forge = async args => {
    calls.push(args.join(' '));
    if (args[0] === 'install') throw new Error('forge install list failed');
    return table(['pr-7']);
  };
  await assert.rejects(cleanup({ pr: 7, forge, fetchPull: async () => closed('2026-11-29T00:00:00Z'), log: () => {} }), /install list failed/);
  assert.ok(!calls.some(c => c.includes('delete')));
});

test('an install that survives uninstall stops cleanup before the delete', async () => {
  const forge = async args => {
    if (args[0] === 'install') return JSON.stringify([{ environment: 'pr-7', site: 'a.example.net' }]);
    if (args[0] === 'environments' && args[1] === 'list') return table(['pr-7']);
    if (args[0] === 'environments' && args[1] === 'delete') throw new Error('must not delete');
    return '';
  };
  await assert.rejects(cleanup({ pr: 7, forge, fetchPull: async () => closed('2026-11-29T00:00:00Z'), log: () => {} }), /still installed/);
});
