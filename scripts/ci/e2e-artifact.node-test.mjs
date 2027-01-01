import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import yaml from 'js-yaml';

const tool = fileURLToPath(new URL('./e2e-artifact.mjs', import.meta.url));
const KEY = 'synthetic-artifact-key-0123456789abcdef';
// Synthetic values. None of them was ever issued by a real service.
const COOKIE = 'synthetic-session-cookie-value-0123456789';
const JWT = ['eyJhbGciOiJub25lIn0', 'eyJzdWIiOiJzeW50aGV0aWMifQ', 'c3ludGhldGljLXNpZ25hdHVyZQ'].join('.');
const PASSWORD = 'synthetic&pass"word';
const SEED = 'SYNTHETICSEED234567';
const state = JSON.stringify({ cookies: [{ name: 'tenant.session.token', value: COOKIE, httpOnly: true }], origins: [] });

const folder = () => mkdtempSync(join(tmpdir(), 'e2e-artifact-'));
const run = (args, env = {}) => {
  const result = spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: '/nonexistent', E2E_ARTIFACT_KEY: KEY, ...env } });
  return { code: result.status, output: result.stdout + result.stderr };
};
const write = (dir, name, content) => { mkdirSync(join(dir, name, '..'), { recursive: true }); writeFileSync(join(dir, name), content); return join(dir, name); };

test('check refuses anything that carries login state, and never prints the value', () => {
  const cases = {
    'login state file': state,
    'cookie header record': `{"name":"cookie","value":"tenant.session.token=${COOKIE}"}`,
    'signed token': `authorization: ${JWT}`,
    'password as typed': `fill ${PASSWORD}`,
    'password inside JSON': JSON.stringify({ value: PASSWORD }),
    'password in a form body': `password=${encodeURIComponent(PASSWORD)}`,
    'request header in HAR form': JSON.stringify({ request: { headers: [{ name: 'Cookie', value: `example=${COOKIE}` }] } }),
    'response header in HAR form': JSON.stringify({ response: { headers: [{ name: 'Set-Cookie', value: `example=${COOKIE}; HttpOnly` }] } }),
    'authorization header in HAR form': JSON.stringify({ headers: [{ name: 'Authorization', value: `Bearer ${COOKIE}` }] }),
    'authorization header as text': `authorization: Basic ${COOKIE}`,
    'one-time-code seed': JSON.stringify({ method: 'fill', params: { value: SEED } }),
    'embedded archive': `<template id="playwrightReportBase64">data:application/zip;base64,${Buffer.from(state).toString('base64')}</template>`,
    'compressed file that cannot be inspected': gzipSync(state),
    'zip that cannot be inspected': Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.from('x')]),
  };
  for (const [name, content] of Object.entries(cases)) {
    const dir = folder();
    write(dir, 'nested/file.json', content);
    const { code, output } = run(['check', dir], { ZENUML_STAGE_PASSWORD: PASSWORD, ATLASSIAN_OTP: SEED });
    assert.equal(code, 1, name);
    assert.match(output, /nested\/file\.json/, name);
    for (const value of [COOKIE, JWT, PASSWORD, SEED]) assert.equal(output.includes(value), false, `${name}: value printed`);
  }
});

test('check finds a cookie value from the saved login state wherever it appears', () => {
  const dir = folder();
  const saved = write(dir, 'state/auth-state-example.json', state);
  write(dir, 'upload/results.json', JSON.stringify({ note: COOKIE }));
  assert.equal(run(['check', join(dir, 'upload')]).code, 0, 'an unknown string alone is not a finding');
  assert.equal(run(['check', '--state', saved, join(dir, 'upload')]).code, 1);
  assert.equal(run(['check', '--state', join(dir, 'state'), join(dir, 'upload')]).code, 1, 'a folder of saved states');
});

test('check accepts ordinary evidence and sealed files, and fails when a path is missing', () => {
  const dir = folder();
  write(dir, 'upload/test-evidence.json', JSON.stringify({ tests: [{ id: 'a', status: 'passed' }] }));
  write(dir, 'report/data/trace.txt', state);
  assert.equal(run(['seal', '--out', join(dir, 'upload/report.enc'), join(dir, 'report')]).code, 0);
  assert.equal(run(['check', join(dir, 'upload')]).code, 0);
  assert.equal(run(['check', join(dir, 'absent')]).code, 1);
  assert.equal(run(['check', '--optional', join(dir, 'absent')]).code, 0);
});

test('a sealed file hides its content and opens to the same bytes', () => {
  const dir = folder();
  write(dir, 'report/data/trace.zip', state);
  write(dir, 'auth-state-example.json', state);
  const sealed = join(dir, 'out/report.enc');
  assert.equal(run(['seal', '--out', sealed, join(dir, 'report'), join(dir, 'auth-state-example.json')]).code, 0);
  const bytes = readFileSync(sealed);
  for (const value of [COOKIE, 'tenant.session.token', 'auth-state', 'trace.zip']) assert.equal(bytes.includes(value), false);
  const { code, output } = run(['open', '--out', join(dir, 'opened'), sealed]);
  assert.equal(code, 0, output);
  assert.equal(readFileSync(join(dir, 'opened/data/trace.zip'), 'utf8'), state);
  assert.equal(readFileSync(join(dir, 'opened/auth-state-example.json'), 'utf8'), state);
});

test('sealing twice gives different bytes', () => {
  const dir = folder();
  const file = write(dir, 'a.json', state);
  run(['seal', '--out', join(dir, '1.enc'), file]);
  run(['seal', '--out', join(dir, '2.enc'), file]);
  assert.notDeepEqual(readFileSync(join(dir, '1.enc')), readFileSync(join(dir, '2.enc')));
});

test('without a key nothing is written and the message names the cause', () => {
  const dir = folder();
  const file = write(dir, 'a.json', state);
  for (const key of ['', 'short']) {
    const { code, output } = run(['seal', '--out', join(dir, 'a.enc'), file], { E2E_ARTIFACT_KEY: key });
    assert.equal(code, 1);
    assert.match(output, /E2E_ARTIFACT_KEY/);
    assert.equal(existsSync(join(dir, 'a.enc')), false);
    assert.equal(run(['require-key'], { E2E_ARTIFACT_KEY: key }).code, 1);
  }
  assert.equal(run(['require-key']).code, 0);
});

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const WEBM = Buffer.from('1a45dfa3a34286810142f7810142f281', 'hex');
const pair = dir => {
  const names = { private: join(dir, 'private/spot.key'), public: join(dir, 'spot.pub') };
  const result = run(['keygen', '--private-key', names.private, '--out', names.public]);
  assert.equal(result.code, 0, result.output);
  assert.doesNotMatch(result.output, /PRIVATE KEY/);
  return names;
};

test('media sealed to a public key opens only with its private key', () => {
  const dir = folder(), keys = pair(dir), other = pair(folder()), sealed = join(dir, 'out/media.enc');
  write(dir, 'media/a.png', PNG);
  write(dir, 'media/one/video.webm', WEBM);
  const made = run(['seal', '--public-key', keys.public, '--out', sealed, join(dir, 'media')], { E2E_ARTIFACT_KEY: '' });
  assert.equal(made.code, 0, made.output);
  assert.equal(run(['check', join(dir, 'out')]).code, 0);
  assert.equal(readFileSync(sealed).includes('video.webm'), false);
  const opened = run(['open', '--private-key', keys.private, '--out', join(dir, 'opened'), sealed], { E2E_ARTIFACT_KEY: '' });
  assert.equal(opened.code, 0, opened.output);
  assert.deepEqual(readFileSync(join(dir, 'opened/one/video.webm')), WEBM);
  const bytes = readFileSync(sealed);
  const changed = at => { const copy = Buffer.from(bytes); copy[at] ^= 1; return copy; };
  const attempts = [[bytes, other.private], [changed(20), keys.private], [changed(bytes.length - 30), keys.private], [bytes.subarray(0, 100), keys.private]];
  attempts.forEach(([content, key], index) => {
    const out = join(dir, `bad-${index}`);
    const result = run(['open', '--private-key', key, '--out', out, write(dir, `bad-${index}.enc`, content)]);
    assert.equal(result.code, 1, `attempt ${index}`);
    assert.equal(existsSync(out), false, `attempt ${index}`);
  });
});

test('media sealing refuses anything that is not a png or webm', () => {
  const dir = folder(), keys = pair(dir);
  const cases = { 'trace.zip': 'PK', 'auth-state-example.json': state, 'report.html': '<html>', 'renamed.png': state, 'renamed.webm': gzipSync(state) };
  for (const [name, content] of Object.entries(cases)) {
    const media = folder(), out = join(dir, `${name}.enc`);
    write(media, 'ok.png', PNG);
    write(media, `nested/${name}`, content);
    const result = run(['seal', '--public-key', keys.public, '--out', out, media]);
    assert.equal(result.code, 1, name);
    assert.match(result.output, /only png and webm/, name);
    assert.equal(existsSync(out), false, name);
  }
  const linked = folder();
  symlinkSync(write(dir, 'elsewhere.png', PNG), join(linked, 'link.png'));
  assert.equal(run(['seal', '--public-key', keys.public, '--out', join(dir, 'link.enc'), linked]).code, 1);
});

test('keygen keeps an existing private key, readable by its owner only', () => {
  const dir = folder(), keys = pair(dir), before = readFileSync(keys.private);
  assert.equal(statSync(keys.private).mode & 0o777, 0o600);
  const publicKey = readFileSync(keys.public);
  assert.equal(run(['keygen', '--private-key', keys.private, '--out', keys.public]).code, 0);
  assert.deepEqual(readFileSync(keys.private), before);
  assert.deepEqual(readFileSync(keys.public), publicKey);
});

test('a wrong key, a changed byte or a cut file opens nothing', () => {
  const dir = folder();
  const sealed = join(dir, 'a.enc');
  run(['seal', '--out', sealed, write(dir, 'a.json', state)]);
  const bytes = readFileSync(sealed);
  const changed = Buffer.from(bytes); changed[60] ^= 1;
  const attempts = [[bytes, 'another-synthetic-key-0123456789abcdef'], [changed, KEY], [bytes.subarray(0, -20), KEY], [bytes.subarray(0, 10), KEY]];
  attempts.forEach(([content, key], index) => {
    const file = write(dir, `bad-${index}.enc`, content);
    assert.equal(run(['open', '--out', join(dir, `out-${index}`), file], { E2E_ARTIFACT_KEY: key }).code, 1);
    assert.equal(existsSync(join(dir, `out-${index}/a.json`)), false);
  });
});

test('open-state restores a sealed state, masks its cookies in CI, and refuses a plain one', () => {
  const dir = folder();
  mkdirSync(join(dir, 'sealed'));
  run(['seal', '--out', join(dir, 'sealed/auth-state.enc'), write(dir, 'auth-state-example.json', state)]);
  const opened = run(['open-state', '--out', join(dir, 'restored'), join(dir, 'sealed')], { GITHUB_ACTIONS: 'true' });
  assert.equal(opened.code, 0, opened.output);
  assert.equal(readFileSync(join(dir, 'restored/auth-state-example.json'), 'utf8'), state);
  // The runner consumes this command; it is what keeps the value out of the log.
  assert.ok(opened.output.split('\n').includes(`::add-mask::${COOKIE}`));
  assert.equal(run(['open-state', '--out', join(dir, 'local'), join(dir, 'sealed')]).output.includes(COOKIE), false);

  write(dir, 'plain/auth-state-example.json', state);
  const plain = run(['open-state', '--out', join(dir, 'no'), join(dir, 'plain')]);
  assert.equal(plain.code, 1);
  assert.equal(existsSync(join(dir, 'no/auth-state-example.json')), false);
  assert.equal(run(['open-state', '--out', join(dir, 'none'), join(dir, 'missing')]).code, 0, 'no state: the caller logs in');
  const stale = ['open-state', '--discard-unreadable', '--out', join(dir, 'stale'), join(dir, 'sealed')];
  assert.equal(run(stale, { E2E_ARTIFACT_KEY: 'another-synthetic-key-0123456789abcdef' }).code, 0, 'a cache sealed with an older key is a miss');
  assert.equal(existsSync(join(dir, 'stale/auth-state-example.json')), false);
});

const directory = new URL('../../.github/workflows/', import.meta.url);
const workflows = Object.fromEntries(readdirSync(directory).filter(name => name.endsWith('.yml')).map(name => [name, yaml.load(readFileSync(new URL(name, directory), 'utf8'))]));
const jobs = Object.entries(workflows).flatMap(([file, workflow]) => Object.entries(workflow.jobs ?? {}).map(([name, job]) => ({ file, name, job })));
const loggedIn = jobs.filter(({ job }) => /ZENUML_STAGE_PASSWORD|auth-state|blob-reports|sealed/.test(JSON.stringify(job.steps ?? [])));

test('every upload from a job that handles login state is checked first', () => {
  assert.ok(loggedIn.length >= 4, 'auth, shard, merge and version jobs');
  for (const { file, name, job } of loggedIn) {
    job.steps.forEach((step, index) => {
      if (!step.uses?.startsWith('actions/upload-artifact@')) return;
      const label = `${file} ${name}: ${step.with.name}`;
      const paths = String(step.with.path).trim().split('\n').map(path => path.trim());
      const guards = job.steps.slice(0, index).filter(earlier => paths.every(path => new RegExp(`e2e-artifact\\.mjs check [^\\n]*${path.replace(/^\.\//, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(earlier.run ?? '')));
      assert.ok(guards.length, `${label} has no check of the uploaded path`);
      assert.ok(guards.some(guard => guard.id && step.if?.includes(`steps.${guard.id}.outcome == 'success'`)), `${label} must depend on the check`);
    });
  }
});

test('login state reaches artifacts and caches only in sealed form, under new cache keys', () => {
  for (const { file, name, job } of jobs) {
    for (const step of job.steps ?? []) {
      if (!/^actions\/(upload-artifact|cache)/.test(step.uses ?? '')) continue;
      const path = String(step.with?.path ?? '');
      assert.doesNotMatch(path, /auth-state[^\n]*\.json/, `${file} ${name}`);
      if (/((blob|playwright)-report|test-results)\/?$/m.test(path)) assert.ok(['blob-report-preview', 'export-modal-report'].includes(step.with.name), `${file} ${name}`);
      assert.doesNotMatch(String(step.with?.key ?? ''), /^auth-session-\$/, `${file} ${name} uses the old cache key`);
      assert.doesNotMatch(String(step.with?.['restore-keys'] ?? ''), /auth-session/, `${file} ${name}`);
    }
  }
});

test('jobs that need no login get no credentials, so their plain reports hold no login state', () => {
  for (const { file, name, job } of jobs) {
    if (!(job.steps ?? []).some(step => ['blob-report-preview', 'export-modal-report'].includes(step.with?.name))) continue;
    assert.doesNotMatch(JSON.stringify(job), /PASSWORD|ATLASSIAN_OTP|auth-state/, `${file} ${name}`);
  }
});

test('the artifact key reaches every workflow that seals or opens', () => {
  const needs = ['e2e-auth.yml', 'e2e-test.yml'];
  for (const file of needs) assert.equal(workflows[file].on.workflow_call.secrets['artifact-key']?.required, true, file);
  for (const { file, name, job } of jobs) {
    const called = job.uses?.match(/^\.\/\.github\/workflows\/(.+)$/)?.[1];
    if (!called) continue;
    if (needs.includes(called)) assert.match(String(job.secrets?.['artifact-key']), needs.includes(file) ? /secrets\.artifact-key/ : /secrets\.E2E_ARTIFACT_KEY/, `${file} ${name}`);
    else if (/secrets\.E2E_ARTIFACT_KEY/.test(JSON.stringify(workflows[called])) && job.secrets !== 'inherit') assert.equal(job.secrets?.E2E_ARTIFACT_KEY, '${{ secrets.E2E_ARTIFACT_KEY }}', `${file} ${name}`);
  }
});
