// Behaviour of the AWS runner-pool waker (scripts/aws-runner/waker/core.mjs) against a fake EC2.
// Run 47052520346 (2026-12-03): 48 queued shards made 48 webhook calls, each called
// StartInstances on every stopped instance, and us-east-1 answered 13 RequestLimitExceeded;
// ap-southeast-2 had no Spot capacity, so 16 of 48 shards waited for a second wave.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCapacityError, wakePool, withBackoff } from '../aws-runner/waker/core.mjs';

const awsError = name => Object.assign(new Error(name), { name });

// A shared fake EC2 across concurrent invocations: StartInstances moves stopped -> pending.
function fakeEc2(instances, { failStart = {}, throttleFirst = {} } = {}) {
  const state = new Map(instances.map(vm => [vm.id, { ...vm }]));
  const calls = { start: [], tag: [] };
  const throttles = { ...throttleFirst };
  return {
    calls,
    state,
    api: {
      list: async () => [...state.values()].map(vm => ({ ...vm })),
      start: async vm => {
        calls.start.push(vm.id);
        if (throttles[vm.id] > 0) { throttles[vm.id] -= 1; throw awsError('RequestLimitExceeded'); }
        if (failStart[vm.id]) throw awsError(failStart[vm.id]);
        state.get(vm.id).state = 'pending';
      },
      tag: async (vm, now) => { calls.tag.push(vm.id); state.get(vm.id).lastQueued = now; },
    },
  };
}

const pool = (overrides = {}) => [
  { region: 'us-east-1', id: 'i-use1', state: 'stopped', role: 'primary', lastQueued: 0 },
  { region: 'us-west-2', id: 'i-usw2', state: 'stopped', role: 'primary', lastQueued: 0 },
  { region: 'ap-southeast-2', id: 'i-apse2', state: 'stopped', role: 'primary', lastQueued: 0 },
  { region: 'us-east-2', id: 'i-use2', state: 'stopped', role: 'standby', lastQueued: 0 },
].map(vm => ({ ...vm, ...(overrides[vm.id] ?? {}) }));

// Deterministic jitter: invocation k waits k ms, so the first one to finish its wait starts
// the pool and the rest see `pending`.
function burst(ec2, n, opts = {}) {
  let k = 0;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  return Promise.all(Array.from({ length: n }, () => {
    const delay = k++;
    return wakePool(ec2.api, { now: 1000, mode: 'webhook', sleep, random: () => 0, coalesceMs: 0, jitterMs: () => delay, ...opts });
  }));
}

test('a burst of 48 queued jobs starts each stopped primary once, not once per job', async () => {
  const ec2 = fakeEc2(pool());
  await burst(ec2, 48);
  const starts = ec2.calls.start.reduce((m, id) => ({ ...m, [id]: (m[id] ?? 0) + 1 }), {});
  assert.deepEqual(starts, { 'i-use1': 1, 'i-usw2': 1, 'i-apse2': 1 });
  assert.equal(ec2.state.get('i-use2').state, 'stopped', 'standby stays off while every primary starts');
});

test('a running pool gets no StartInstances call at all', async () => {
  const ec2 = fakeEc2(pool({ 'i-use1': { state: 'running' }, 'i-usw2': { state: 'running' }, 'i-apse2': { state: 'pending' } }));
  await burst(ec2, 10);
  assert.deepEqual(ec2.calls.start, []);
});

test('RequestLimitExceeded is retried with backoff until the start goes through', async () => {
  const ec2 = fakeEc2(pool(), { throttleFirst: { 'i-use1': 3 } });
  const waits = [];
  const res = await wakePool(ec2.api, { now: 1000, mode: 'webhook', sleep: async ms => { waits.push(ms); }, random: () => 1, coalesceMs: 0 });
  assert.equal(ec2.state.get('i-use1').state, 'pending');
  assert.equal(ec2.calls.start.filter(id => id === 'i-use1').length, 4);
  assert.deepEqual(waits, [250, 500, 1000], 'exponential backoff, full jitter capped at the base');
  assert.match(res.summary, /i-use1 stopped -> start/);
});

test('a Spot capacity error on a primary starts the standby instance', async () => {
  for (const error of ['InsufficientInstanceCapacity', 'MaxSpotInstanceCountExceeded']) {
    const ec2 = fakeEc2(pool(), { failStart: { 'i-apse2': error } });
    const res = await wakePool(ec2.api, { now: 1000, mode: 'webhook', sleep: async () => {}, random: () => 0, coalesceMs: 0 });
    assert.equal(ec2.state.get('i-use2').state, 'pending', `${error} -> standby start`);
    assert.match(res.summary, new RegExp(`i-apse2 start failed \\(${error}\\)`));
    assert.match(res.summary, /standby i-use2 stopped -> start/);
  }
});

test('a non-capacity start failure does not start the standby', async () => {
  const ec2 = fakeEc2(pool(), { failStart: { 'i-apse2': 'UnauthorizedOperation' } });
  await wakePool(ec2.api, { now: 1000, mode: 'webhook', sleep: async () => {}, random: () => 0, coalesceMs: 0 });
  assert.equal(ec2.state.get('i-use2').state, 'stopped');
});

test('sweep starts stopped primaries queued inside the window, and the standby only on a capacity miss', async () => {
  const recent = { lastQueued: 900 };
  const ec2 = fakeEc2(pool({ 'i-use1': recent, 'i-usw2': { ...recent, state: 'running' }, 'i-apse2': { lastQueued: 0 }, 'i-use2': recent }));
  await wakePool(ec2.api, { now: 1000, mode: 'sweep', windowSeconds: 900, sleep: async () => {}, random: () => 0 });
  assert.deepEqual(ec2.calls.start, ['i-use1'], 'apse2 is outside the window; standby is not needed');
  assert.deepEqual(ec2.calls.tag, [], 'the sweep never stamps');

  const miss = fakeEc2(pool({ 'i-use1': recent, 'i-usw2': recent, 'i-apse2': recent, 'i-use2': recent }), { failStart: { 'i-apse2': 'InsufficientInstanceCapacity' } });
  await wakePool(miss.api, { now: 1000, mode: 'sweep', windowSeconds: 900, sleep: async () => {}, random: () => 0 });
  assert.equal(miss.state.get('i-use2').state, 'pending');
});

test('webhook stamps gha-last-queued at most once a minute per instance', async () => {
  const ec2 = fakeEc2(pool({ 'i-use1': { lastQueued: 990 } }));
  await wakePool(ec2.api, { now: 1000, mode: 'webhook', sleep: async () => {}, random: () => 0, coalesceMs: 0 });
  assert.deepEqual(ec2.calls.tag.sort(), ['i-apse2', 'i-use2', 'i-usw2']);
});

test('error classifiers', async () => {
  assert.ok(isCapacityError(awsError('InsufficientInstanceCapacity')));
  assert.ok(isCapacityError(awsError('MaxSpotInstanceCountExceeded')));
  assert.ok(!isCapacityError(awsError('RequestLimitExceeded')));
  let n = 0;
  await assert.rejects(withBackoff(async () => { n += 1; throw awsError('RequestLimitExceeded'); }, { sleep: async () => {}, random: () => 0, attempts: 3 }), /RequestLimitExceeded/);
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(withBackoff(async () => { n += 1; throw awsError('InsufficientInstanceCapacity'); }, { sleep: async () => {}, random: () => 0 }));
  assert.equal(n, 1, 'only throttling is retried');
});

test('pool.sh: three On-Demand primaries and one On-Demand standby in another region; deploy ships core.mjs', async () => {
  // Spot was unreliable on this account (2026-12-03: no capacity in ap-southeast-2 in 2 of 2
  // runs, two instances reclaimed mid-run); On-Demand quota is 256 vCPU per region.
  const { readFileSync } = await import('node:fs');
  const root = new URL('../../', import.meta.url);
  const read = path => readFileSync(new URL(path, root), 'utf8');
  const entries = [...read('scripts/aws-runner/pool.sh').matchAll(/^\t"(\S+) (\S+) (\S+) (primary|standby)"$/gm)]
    .map(([, region, type, prefix, role]) => ({ region, type, prefix, role }));
  const primaries = entries.filter(e => e.role === 'primary');
  const standbys = entries.filter(e => e.role === 'standby');
  assert.deepEqual(primaries.map(e => e.prefix), ['conf-aws-use1', 'conf-aws-usw2', 'conf-aws-use2']);
  assert.deepEqual(standbys.map(e => e.prefix), ['conf-aws-apse2']);
  assert.equal(new Set(entries.map(e => e.region)).size, entries.length, 'one instance per region');
  const provision = read('scripts/aws-runner/provision.sh');
  assert.doesNotMatch(provision, /MarketType=spot/, 'pool instances are On-Demand');
  assert.match(provision, /Key=pool-role,Value=\$\{role:-primary\}/);
  assert.match(read('scripts/aws-runner/waker-deploy.sh'), /zip -q -j "\$tmp\/waker\.zip" index\.mjs core\.mjs/);
});
