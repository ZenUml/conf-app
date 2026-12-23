import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  assert.throws(() => parseInstalls('[{"site":"a.example.net"'), error => !error.message.includes('example.net'));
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
  installs = installs.map((row, i) => ({ id: `i${i}`, ...row }));
  const countInstalls = async () => installs.length;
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
  return { forge, countInstalls, calls };
}

test('cleanup uninstalls from every site, then deletes the environment', async () => {
  const { forge, countInstalls, calls } = fakeForge({
    installs: [
      { environment: 'pr-7', site: 'a.example.net' },
      { environment: 'pr-7', site: 'b.example.net' },
      { environment: 'pr', site: 'a.example.net' },
    ],
    environments: ['development', 'pr-7', 'pr'],
  });
  const result = await cleanup({ pr: 7, forge, countInstalls, fetchPull: async () => closed('2026-11-29T00:00:00Z'), log: () => {} });
  assert.equal(result.removed, true);
  assert.deepEqual(calls.filter(c => !c.includes('list')), [
    'uninstall --site a.example.net --product confluence -e pr-7',
    'uninstall --site b.example.net --product confluence -e pr-7',
    'environments delete -e pr-7 --non-interactive',
  ]);
});

test('cleanup of an environment that is already gone changes nothing', async () => {
  const { forge, countInstalls, calls } = fakeForge({ installs: [], environments: ['development'] });
  await cleanup({ pr: 7, forge, countInstalls, fetchPull: async () => closed('2026-11-29T00:00:00Z'), log: () => {} });
  assert.deepEqual(calls.filter(c => !c.includes('list')), []);
});

test('cleanup keeps the environment of a reopened PR', async () => {
  const { forge, countInstalls, calls } = fakeForge({ installs: [{ environment: 'pr-7', site: 'a.example.net' }], environments: ['pr-7'] });
  const result = await cleanup({ pr: 7, forge, countInstalls, fetchPull: async () => ({ state: 'open' }), log: () => {} });
  assert.equal(result.removed, false);
  assert.deepEqual(calls, []);
});

test('cleanup refuses a number GitHub has no PR for', async () => {
  const { forge, countInstalls } = fakeForge({ installs: [], environments: ['pr-7'] });
  await assert.rejects(cleanup({ pr: 7, forge, countInstalls, fetchPull: async () => null, log: () => {} }), /no pull request/);
});

test('DRY_RUN reads but changes nothing', async () => {
  const { forge, countInstalls, calls } = fakeForge({ installs: [{ environment: 'pr-7', site: 'a.example.net' }], environments: ['pr-7'] });
  const result = await cleanup({ pr: 7, forge, countInstalls, fetchPull: async () => closed('2026-11-29T00:00:00Z'), dryRun: true, log: () => {} });
  assert.deepEqual(result, { removed: false, sites: ['a.example.net'], exists: true });
  assert.ok(calls.every(c => c.includes('list')));
});

test('a failing install list stops cleanup before anything is deleted', async () => {
  const calls = [];
  const countInstalls = async () => 1;
  const forge = async args => {
    calls.push(args.join(' '));
    if (args[0] === 'install') throw new Error('forge install list failed');
    return table(['pr-7']);
  };
  await assert.rejects(cleanup({ pr: 7, forge, countInstalls, fetchPull: async () => closed('2026-11-29T00:00:00Z'), log: () => {} }), /install list failed/);
  assert.ok(!calls.some(c => c.includes('delete')));
});

test('an install that survives uninstall stops cleanup before the delete', async () => {
  const countInstalls = async () => 1;
  const forge = async args => {
    if (args[0] === 'install') return JSON.stringify([{ id: 'a', environment: 'pr-7', site: 'a.example.net' }]);
    if (args[0] === 'environments' && args[1] === 'list') return table(['pr-7']);
    if (args[0] === 'environments' && args[1] === 'delete') throw new Error('must not delete');
    return '';
  };
  await assert.rejects(cleanup({ pr: 7, forge, countInstalls, fetchPull: async () => closed('2026-11-29T00:00:00Z'), log: () => {} }), /still installed/);
});

// The installation list can miss rows without an error: Forge reads it page by
// page, and a page can shift during the read. `reads` gives, per
// `forge install list` call, the rows the CLI returns (default: all of them);
// `totals` gives, per count, the API's totalCount (default: the true number).
const install = (id, environment, site) => ({ id, environment, site });
const others = Array.from({ length: 150 }, (_, i) => install(`other-${i}`, 'production', `s${i}.example.net`));
const mine = [install('a', 'pr-7', 'a.example.net'), install('b', 'pr-7', 'b.example.net')];

async function sweep({ installs = [...others, ...mine], reads = [], totals = [], pull = closed('2026-11-29T00:00:00Z'), dryRun = false }) {
  const calls = [];
  const lines = [];
  let environments = ['development', 'pr-7', 'pr'];
  const next = (queue, fallback) => {
    const value = queue.length > 1 ? queue.shift() : queue[0];
    return value === undefined ? fallback : value;
  };
  const forge = async args => {
    calls.push(args.join(' '));
    if (args[0] === 'install') return JSON.stringify(next(reads, rows => rows)(installs));
    if (args[0] === 'uninstall') installs = installs.filter(i => !(i.environment === 'pr-7' && i.site === args[2]));
    if (args[1] === 'delete') environments = environments.filter(e => e !== 'pr-7');
    return args[1] === 'list' ? table(environments) : '';
  };
  const countInstalls = async () => {
    const total = next(totals, installs.length);
    if (total === null) throw new Error('no totalCount: the API answer has none');
    return total;
  };
  const outcome = await cleanup({ pr: 7, forge, fetchPull: async () => pull, countInstalls, dryRun, log: l => lines.push(l) })
    .then(result => ({ result }), error => ({ error }));
  return { ...outcome, lines, changes: calls.filter(c => !c.includes('list')) };
}

const all = rows => rows;
const without = id => rows => rows.filter(r => r.id !== id);
const uninstalls = ['uninstall --site a.example.net --product confluence -e pr-7', 'uninstall --site b.example.net --product confluence -e pr-7'];
const remove = 'environments delete -e pr-7 --non-interactive';

const incomplete = {
  'a missing row': { reads: [without('b')] },
  'every row of the environment missing': { reads: [rows => rows.filter(r => r.environment !== 'pr-7')] },
  'a missing page': { reads: [rows => rows.slice(0, 100)] },
  'a repeated row that hides a missing one': { reads: [rows => [...rows.filter(r => r.id !== 'b'), rows[0]]] },
  'one installation ID with two different sites': { reads: [rows => [...rows, { ...rows[0], site: 'x.example.net' }]] },
  'a row without an ID': { reads: [rows => rows.map(r => (r.id === 'b' ? { ...r, id: undefined } : r))] },
  'a total that changes during the read': { totals: [152, 153, 152, 153, 152, 153] },
  'no total': { totals: [null] },
};
for (const [name, input] of Object.entries(incomplete)) {
  test(`cleanup changes nothing after an incomplete first read: ${name}`, async () => {
    const { error, changes } = await sweep(input);
    assert.deepEqual(changes, []);
    assert.match(error?.message ?? 'no error', /pr-7: incomplete read, environment kept/);
  });
}

test('the incomplete-read error names the rows, the installation IDs and both totals', async () => {
  const { error } = await sweep({ reads: [rows => [...rows.filter(r => r.id !== 'b'), rows[0]]] });
  assert.match(error?.message ?? 'no error', /152 rows with 151 installation IDs, totalCount 152 before and 152 after/);
});

test('an incomplete re-check after the uninstalls keeps the environment', async () => {
  // The last total says one installation survived; no re-check lists it.
  const { error, changes } = await sweep({
    installs: [...others, ...mine, install('c', 'pr-7', 'c.example.net')],
    reads: [all, rows => rows.filter(r => r.environment !== 'pr-7')],
    totals: [153, 153, 151],
  });
  assert.ok(!changes.includes(remove), 'environments delete was called');
  assert.match(error?.message ?? 'no error', /pr-7: incomplete read, environment kept/);
});

test('an incomplete read that is complete on a retry cleans up as usual', async () => {
  const { result, changes } = await sweep({ reads: [without('b'), all] });
  assert.equal(result.removed, true);
  assert.deepEqual(changes, [...uninstalls, remove]);
});

test('an identical repeated row does not make a complete read incomplete', async () => {
  const { result, changes } = await sweep({ reads: [rows => [...rows, rows[0]]] });
  assert.equal(result.removed, true);
  assert.deepEqual(changes, [...uninstalls, remove]);
});

test('a complete read with no installs deletes the environment', async () => {
  const { result, changes } = await sweep({ installs: others });
  assert.equal(result.removed, true);
  assert.deepEqual(changes, [remove]);
});

test('an open PR and an unknown PR stop before the list is read', async () => {
  const open = await sweep({ pull: { state: 'open' }, reads: [without('b')] });
  assert.deepEqual([open.result, open.changes], [{ removed: false }, []]);
  const unknown = await sweep({ pull: null, reads: [without('b')] });
  assert.match(unknown.error.message, /no pull request/);
  assert.deepEqual(unknown.changes, []);
});

test('DRY_RUN fails on an incomplete read and changes nothing', async () => {
  const { error, changes } = await sweep({ reads: [without('b')], dryRun: true });
  assert.match(error?.message ?? 'no error', /incomplete read, environment kept/);
  assert.deepEqual(changes, []);
});

// The command as the workflows run it, with a local server for the GitHub and
// Atlassian APIs and a `pnpm` that answers for the Forge CLI.
async function runCommand({ rows, total }) {
  const dir = mkdtempSync(join(tmpdir(), 'pr-dev-env-sweep-'));
  const requests = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    if (request.url === '/graphql') requests.push({ authorization: request.headers.authorization, ...JSON.parse(body) });
    response.end(JSON.stringify(request.url === '/graphql'
      ? { data: { ecosystem: { appInstallationsByApp: { totalCount: total } } } }
      : closed('2026-11-29T00:00:00Z')));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  writeFileSync(join(dir, 'rows'), JSON.stringify(rows));
  writeFileSync(join(dir, 'table'), table(['pr-7']));
  writeFileSync(join(dir, 'calls'), '');
  writeFileSync(join(dir, 'pnpm'), `#!/bin/sh
echo "$*" >> "${dir}/calls"
case "$*" in
  "exec forge install list --json") cat "${dir}/rows" ;;
  "exec forge environments list --non-interactive") cat "${dir}/table" ;;
esac
`);
  chmodSync(join(dir, 'pnpm'), 0o755);
  const result = await new Promise(resolve => {
    execFile(process.execPath, [fileURLToPath(new URL('./pr-dev-env-sweep.mjs', import.meta.url)), 'cleanup', '7'], {
      env: {
        ...process.env, APP_ID: undefined, PATH: `${dir}${delimiter}${process.env.PATH}`, DRY_RUN: 'false', GITHUB_REPOSITORY: 'o/r', GH_TOKEN: 't',
        GITHUB_API_URL: url, FORGE_GRAPHQL_GATEWAY: `${url}/graphql`, FORGE_EMAIL: 'ci@example.net', FORGE_API_TOKEN: 'secret',
        GITHUB_STEP_SUMMARY: join(dir, 'summary'),
      },
    }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, output: stdout + stderr }));
  });
  server.close();
  return { ...result, requests, dir, calls: readFileSync(join(dir, 'calls'), 'utf8') };
}

test('the command fails on an incomplete read, deletes nothing and says so in the log and the job summary', async () => {
  const { code, output, calls, dir, requests } = await runCommand({ rows: others, total: 151 });
  assert.equal(code, 1);
  assert.doesNotMatch(calls, /uninstall|delete/);
  const reason = /pr-7: incomplete read, environment kept: 150 rows with 150 installation IDs, totalCount 151 before and 151 after/;
  assert.match(output, reason);
  assert.match(readFileSync(join(dir, 'summary'), 'utf8'), reason);
  assert.equal(requests.length, 6);
  assert.equal(requests[0].authorization, `Basic ${Buffer.from('ci@example.net:secret').toString('base64')}`);
  assert.match(requests[0].variables.filter.apps.ids[0], /^ari:cloud:ecosystem::app\/[0-9a-f-]{36}$/);
});

test('the command fails when the API gives no total', async () => {
  const { code, output, calls } = await runCommand({ rows: others });
  assert.equal(code, 1);
  assert.doesNotMatch(calls, /uninstall|delete/);
  assert.match(output, /pr-7: incomplete read, environment kept: no totalCount/);
});
