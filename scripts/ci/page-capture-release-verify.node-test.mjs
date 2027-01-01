import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import yaml from 'js-yaml';
import { verifyCapture } from './page-capture-release-verify.mjs';

const secret = 'synthetic-auth%token';
const ids = Array.from({ length: 9 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);

function fixture(respond = (url, init) => Response.json(init.method === 'GET'
  ? { allowed: false }
  : { stored: false, reason: 'domain_not_allowed' })) {
  const requests = [];
  const logs = [];
  const run = overrides => verifyCapture({
    secret,
    originalCloudIds: ids.join('\n'),
    log: line => logs.push(line),
    fetchImpl: async (url, init) => {
      assert.equal(logs[0], '::add-mask::synthetic-auth%25token');
      assert.deepEqual(logs.slice(1, 10), ids.map(id => `::add-mask::${id}`));
      requests.push({ url, ...init });
      return respond(url, init);
    },
    ...overrides,
  });
  return { requests, logs, run };
}

test('both endpoints deny all nine exact IDs before receiving only synthetic POSTs', async () => {
  const { requests, logs, run } = fixture();
  assert.equal(await run(), true);
  assert.deepEqual(requests.map(request => request.method), [...Array(18).fill('GET'), 'POST', 'POST']);
  for (const host of ['conf-lite.zenuml.com', 'conf-full.zenuml.com']) {
    const byHost = requests.filter(request => request.url.hostname === host);
    assert.deepEqual(byHost.slice(0, 9).map(request => request.url.searchParams.get('cloudId')), ids);
    assert.equal(byHost[9].url.search, '');
    const payload = JSON.parse(byHost[9].body);
    assert.ok(!ids.includes(payload.cloudId));
    assert.match(payload.contentId, /^synthetic-capture-probe-/);
    assert.match(payload.body.value, /Synthetic capture verification/);
  }
  for (const request of requests) {
    assert.equal(request.url.pathname, '/forge-page-capture');
    assert.equal(request.headers['X-Page-Capture-Token'], secret);
    assert.equal(request.redirect, 'error');
    assert.ok(request.signal instanceof AbortSignal);
  }
  assert.ok(logs.slice(10).every(line => /^(GET|POST) https:\/\/conf-(lite|full)\.zenuml\.com\/forge-page-capture 200 PASS$/.test(line)));
});

test('one failed eligibility check blocks both POSTs', async () => {
  for (const failingResponse of [
    () => Response.json({ allowed: true }),
    () => Response.json({ allowed: 'false' }),
    () => Response.json({ allowed: false }, { status: 401 }),
    () => new Response('private non-JSON response'),
    () => { throw new Error(`transport error ${secret} ${ids[0]}`); },
  ]) {
    const { requests, logs, run } = fixture(url => url.hostname === 'conf-full.zenuml.com' && url.searchParams.get('cloudId') === ids[8]
      ? failingResponse()
      : Response.json({ allowed: false }));
    assert.equal(await run(), false);
    assert.equal(requests.length, 18);
    assert.ok(requests.every(request => request.method === 'GET'));
    assert.match(logs.at(-1), /^GET https:\/\/conf-full\.zenuml\.com\/forge-page-capture (200|401|---) FAIL$/);
  }
});

test('missing or invalid input fails before any requests or secret output', async () => {
  for (const overrides of [
    { secret: '' },
    { originalCloudIds: undefined },
    { originalCloudIds: ids.slice(0, 8).join(' ') },
    { originalCloudIds: [...ids.slice(1), ids[1]].join(' ') },
    { originalCloudIds: [...ids.slice(1), 'not-a-cloud-id'].join(' ') },
  ]) {
    const { requests, logs, run } = fixture();
    assert.equal(await run(overrides), false);
    assert.equal(requests.length, 0);
    assert.equal(logs.length, 2);
    assert.ok(logs.every(line => line.endsWith(' --- FAIL')));
  }
});

test('the POST requires both denial fields and HTTP 200, without logging a response body', async () => {
  for (const invalid of [
    () => Response.json({ stored: true, reason: 'domain_not_allowed' }),
    () => Response.json({ stored: false, reason: 'already_exists' }),
    () => Response.json({ stored: false, reason: 'domain_not_allowed' }, { status: 201 }),
  ]) {
    const { logs, run } = fixture((url, init) => init.method === 'GET'
      ? Response.json({ allowed: false })
      : invalid());
    assert.equal(await run(), false);
    assert.ok(logs.slice(-2).every(line => /^POST https:\/\/conf-(lite|full)\.zenuml\.com\/forge-page-capture (200|201) FAIL$/.test(line)));
  }
});

test('the workflow sets up Node without the package manager cache, because pnpm is not installed', async () => {
  const workflow = yaml.load(await readFile(new URL('../../.github/workflows/page-capture-release-verify.yml', import.meta.url), 'utf8'));
  const setupNode = workflow.jobs.verify.steps.find(step => step.uses?.startsWith('actions/setup-node@'));
  assert.equal(setupNode.with['package-manager-cache'], false);
  assert.equal(setupNode.with.cache, undefined);
});
