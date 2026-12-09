import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { localScope, ignoredPath, pathsFromNameStatus } from './pr-basic-scope.mjs';

const ns = lines => lines.join('\n') + '\n';
const decide = (text, parents = 'a b c') => localScope(args => args[0] === 'rev-list' ? `${parents}\n` : text);

test('docs and ignored tooling skip basic checks', () => {
  const paths = ['README.md', 'src/README.md', 'docs/example.json', '.claude/foo.js', '.cursor/x', 'packages/pr-agent-panel/a.ts', 'workers/render-mcp/index.js', '.github/workflows/render-mcp-deploy.yml', 'scripts/ci/check-render-mcp.mjs', 'scripts/ci/wait-for-render-mcp.node-test.mjs'];
  assert.ok(paths.every(ignoredPath));
  assert.equal(decide(ns(paths.map(p => `M\t${p}`))).run, false);
});
test('mixed documentation and code runs basic checks', () => {
  assert.equal(decide(ns(['M\tdocs/readme.md', 'M\tsrc/app.ts'])).run, true);
});
test('renames and copies check both paths', () => {
  assert.deepEqual(pathsFromNameStatus(ns(['R087\tsrc/old.ts\tdocs/old.md', 'C100\ta.md\tb.md', 'D\tgone.md'])), ['src/old.ts', 'docs/old.md', 'a.md', 'b.md', 'gone.md']);
  assert.equal(decide(ns(['R087\tsrc/old.ts\tdocs/old.md'])).run, true);
  assert.equal(decide(ns(['R100\tdocs/old.md\tsrc/new.ts'])).run, true);
  assert.equal(decide(ns(['R100\tdocs/old.md\tdocs/new.md'])).run, false);
});
test('a checkout that is not the PR merge commit, an empty or unreadable diff runs basic checks', () => {
  assert.equal(decide(ns(['M\tdocs/a.md']), 'a b').run, true, 'one parent');
  assert.equal(decide('').run, true, 'empty diff');
  assert.equal(decide('garbage line\n').run, true, 'malformed');
  assert.equal(localScope(() => { throw new Error('no git'); }).run, true);
});

// GitHub API budget (docs/ops/ci-api-budget.md, phase 1d): the file list comes
// from the checked-out merge commit, not from 3 REST calls per push.
test('the CLI decides from the local merge commit with zero GitHub API calls', () => {
  const repo = mkdtempSync(join(tmpdir(), 'basic-scope-'));
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  const write = (path, text) => { mkdirSync(dirname(join(repo, path)), { recursive: true }); writeFileSync(join(repo, path), text); };
  try {
    git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@example.test'); git('config', 'user.name', 't');
    write('src/app.ts', '1'); git('add', '.'); git('commit', '-qm', 'base');
    git('checkout', '-qb', 'pr'); write('docs/a.md', 'doc'); git('add', '.'); git('commit', '-qm', 'docs');
    git('checkout', '-q', 'main'); write('src/other.ts', 'x'); git('add', '.'); git('commit', '-qm', 'main moved');
    git('merge', '-q', '--no-ff', '-m', 'merge', 'pr');
    const output = join(repo, 'out.txt');
    const trap = `data:text/javascript,globalThis.fetch=()=>{throw new Error('GitHub API called')}`;
    const result = spawnSync(process.execPath, ['--import', trap, new URL('./pr-basic-scope.mjs', import.meta.url).pathname], { cwd: repo, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: output, GH_TOKEN: '' } });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Basic checks: skip/);
    assert.doesNotMatch(result.stdout + result.stderr, /GitHub API called/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});
