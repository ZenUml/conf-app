import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planApiLanes, verifyApiManifest, githubCandidateFiles } from '../api-plan.mjs';
import { API_LANES } from '../../../tests/e2e-tests/config/api-lanes.mjs';

const selection = scenarios => ({ decision_source: 'agent', mode: 'selected', scenarios });
const manifest = 'tests/integration/oauth-token/scenarios.json', spec = 'tests/integration/oauth-token/oauth.test.ts', config = 'vitest.oauth-integration.config.ts';
const command = 'vitest run --config vitest.oauth-integration.config.ts';
const absent = { 'package.json': JSON.stringify({ scripts: {} }), [manifest]: null, [spec]: null, [config]: null };
const complete = { ...absent, 'package.json': JSON.stringify({ scripts: { 'test:oauth-integration': command } }), [manifest]: JSON.stringify({scenarios: API_LANES[0].scenarios}), [spec]: 'test', [config]: 'config' };
test('selected API pairs require the complete candidate suite; full mode skips only an absent suite', () => {
  for (const pair of API_LANES[0].scenarios) {
    assert.deepEqual(planApiLanes(selection([pair]), complete), ['oauth-token']);
    assert.throws(() => planApiLanes(selection([pair]), absent), /unavailable/);
  }
  assert.deepEqual(planApiLanes(selection([]), absent), []);
  assert.deepEqual(planApiLanes({ ...selection([]), mode: 'all' }, absent), []);
  assert.deepEqual(planApiLanes({ ...selection([]), mode: 'all' }, complete), ['oauth-token']);
  for (const path of [manifest, spec, config]) assert.throws(() => planApiLanes({ ...selection([]), mode: 'all' }, { ...complete, [path]: null }), /incomplete/);
  assert.throws(() => planApiLanes({ ...selection([]), mode: 'all' }, { ...absent, [spec]: 'test' }), /incomplete/);
  assert.throws(() => planApiLanes({ ...selection([]), mode: 'all' }, { ...complete, 'package.json': '{}' }), /incomplete/);
  assert.throws(() => planApiLanes(selection(API_LANES[0].scenarios), { ...complete, [manifest]: JSON.stringify({ scenarios: [API_LANES[0].scenarios[0]] }) }), /differs/);
  assert.throws(() => planApiLanes({ mode: 'all', scenarios: [] }, complete));
});
test('candidate manifest must match the trusted registry exactly', () => {
  const root = mkdtempSync(join(tmpdir(), 'api-lane-'));
  try {
    const dir = join(root, 'tests/integration/oauth-token'); mkdirSync(dir, { recursive: true });
    const file = join(dir, 'scenarios.json');
    assert.throws(() => verifyApiManifest('oauth-token', root));
    writeFileSync(file, complete[manifest]);
    assert.equal(verifyApiManifest('oauth-token', root).scenarios.length, 2);
    writeFileSync(file, JSON.stringify({ scenarios: [API_LANES[0].scenarios[0]] }));
    assert.throws(() => verifyApiManifest('oauth-token', root));
    assert.throws(() => verifyApiManifest('unknown', root));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test('candidate discovery uses the exact commit tree and rejects incomplete inventory', () => {
  const sha = 'a'.repeat(40), tree = 'b'.repeat(40), calls = [];
  const api = path => { calls.push(path); if (path.includes('/commits/')) return {tree:{sha:tree}}; if (path.includes('/trees/')) return {truncated:false,tree:Object.keys(complete).map((path,i)=>({path,type:'blob',sha:String(i)}))}; const key=Object.keys(complete)[Number(path.split('/').at(-1))]; return {encoding:'base64',content:Buffer.from(complete[key]).toString('base64')}; };
  assert.deepEqual(planApiLanes(selection(API_LANES[0].scenarios), githubCandidateFiles('owner/repo', sha, api)), ['oauth-token']);
  assert.match(calls[0], new RegExp(sha)); assert.match(calls[1], new RegExp(tree));
  assert.throws(() => githubCandidateFiles('owner/repo', sha, path => path.includes('/commits/') ? {tree:{sha:tree}} : {truncated:true,tree:[]}), /incomplete/);
});

// GitHub API budget (docs/ops/ci-api-budget.md, phase 1f): the candidate files come
// from git objects of the same immutable commit, not 6 REST calls per PR E2E.
test('the plan CLI reads the candidate commit through git with zero GitHub API calls', async () => {
  const { execFileSync, spawnSync } = await import('node:child_process');
  const { chmodSync, readFileSync } = await import('node:fs');
  const { dirname, delimiter } = await import('node:path');
  const root = mkdtempSync(join(tmpdir(), 'api-plan-git-'));
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  try {
    const source = join(root, 'source'), work = join(root, 'work'), bin = join(root, 'bin');
    mkdirSync(source); mkdirSync(bin);
    git(source, 'init', '-q', '-b', 'main'); git(source, 'config', 'user.email', 't@example.test'); git(source, 'config', 'user.name', 't');
    for (const [path, content] of Object.entries(complete)) {
      if (content === null) continue;
      mkdirSync(dirname(join(source, path)), { recursive: true }); writeFileSync(join(source, path), content);
    }
    git(source, 'add', '.'); git(source, 'commit', '-qm', 'candidate');
    const sha = git(source, 'rev-parse', 'HEAD');
    git(source, 'checkout', '-q', '--orphan', 'other'); git(source, 'rm', '-rqf', '.'); writeFileSync(join(source, 'x'), 'x'); git(source, 'add', '.'); git(source, 'commit', '-qm', 'tip');
    git(root, 'clone', '-q', '--depth', '1', '--branch', 'other', `file://${source}`, work);
    git(source, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "gh called: $*" >&2\nexit 1\n'); chmodSync(join(bin, 'gh'), 0o755);
    writeFileSync(join(work, 'selection.json'), JSON.stringify(selection(API_LANES[0].scenarios)));
    const output = join(root, 'output'); writeFileSync(output, '');
    const result = spawnSync(process.execPath, [new URL('../api-plan.mjs', import.meta.url).pathname, 'plan', 'selection.json', sha], { cwd: work, encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, GITHUB_REPOSITORY: 'owner/repo', GITHUB_OUTPUT: output } });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /gh called/);
    assert.match(readFileSync(output, 'utf8'), /oauth-token=true/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('git candidate discovery fails closed on a missing commit', async () => {
  const { gitCandidateFiles } = await import('../api-plan.mjs');
  assert.throws(() => gitCandidateFiles('a'.repeat(40), () => { throw new Error('fatal: remote error'); }), /blocked/);
  assert.throws(() => gitCandidateFiles('not-a-sha', () => ''), /invalid candidate/);
});
