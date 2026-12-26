import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { localScope, ignoredPath, outsideForgeApp, pathsFromNameStatus } from './pr-basic-scope.mjs';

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

// A PR's own Forge environment (pr-dev-environment.yml). The app allows 25
// environments, so a PR that cannot change the app must not take one.
const environmentCases = [
  { name: 'ink-display only', diff: ['M\tink-display/board/layout.py', 'M\tink-display/board/forge-cli/package.json'], devEnvironment: false },
  { name: 'skills only', diff: ['M\t.claude/skills/forge-installs/scripts/check.py'], devEnvironment: false },
  { name: 'docs folder only', diff: ['A\tdocs/ops/x.md'], devEnvironment: false },
  { name: 'app only', diff: ['M\tsrc/app.ts'], devEnvironment: true },
  { name: 'ink-display and app', diff: ['M\tink-display/board/layout.py', 'M\tsrc/app.ts'], devEnvironment: true },
  { name: 'app file moved into ink-display', diff: ['R100\tsrc/app.ts\tink-display/app.ts'], devEnvironment: true },
  { name: 'Markdown that ships in dist/', diff: ['M\tpublic/EULA.md'], devEnvironment: true },
  { name: 'folder that only starts with the same name', diff: ['M\tink-display-2/a.ts'], devEnvironment: true },
  // 2026-12-26: 8 of the 16 open PR environments held an app identical to main.
  { name: 'Cloudflare Pages backend only', diff: ['M\tfunctions/agent-link/mcp.ts', 'M\tfunctions/service/bundleCheckout.ts'], devEnvironment: false },
  { name: 'tests only', diff: ['M\ttests/e2e-tests/tests/byline.spec.ts'], devEnvironment: false },
  { name: 'other workflows and tooling', diff: ['M\t.github/workflows/client-usage-radar.yml', 'M\tscripts/find-diagram-owners.mjs', 'M\tscripts/ci/flake-download.mjs'], devEnvironment: false },
  { name: 'backend file the MCP app imports', diff: ['M\tfunctions/agent-link/detectDiagramType.ts'], devEnvironment: true },
  { name: 'vite plugin', diff: ['M\tscripts/build/zenumlCoreClosureGuard.mjs'], devEnvironment: true },
  { name: 'Studio build script', diff: ['M\tscripts/build-studio.sh'], devEnvironment: true },
  { name: 'welcome preview check', diff: ['M\tscripts/welcome-previews/check.mjs'], devEnvironment: true },
  { name: 'Forge CLI wrapper', diff: ['M\tscripts/forgex'], devEnvironment: true },
  { name: 'manifest edits', diff: ['M\tscripts/ci/manifest-edits.mjs'], devEnvironment: true },
  { name: 'this environment workflow', diff: ['M\t.github/workflows/pr-dev-environment.yml'], devEnvironment: true },
  // manifest-edits.mjs imports getAppConfig from it to rewrite manifest.yml.
  { name: 'app config the manifest edits read', diff: ['M\tscripts/forge-wizard.mjs'], devEnvironment: true },
  { name: 'environment creation script', diff: ['M\tscripts/ci/pr-dev-env-create.mjs'], devEnvironment: true },
];
for (const { name, diff, devEnvironment } of environmentCases) {
  test(`PR environment: ${name} -> ${devEnvironment ? 'build' : 'skip'}`, () => {
    assert.equal(decide(ns(diff)).devEnvironment, devEnvironment);
  });
}
test('PR environment: an empty or unreadable file list builds it', () => {
  assert.equal(decide('').devEnvironment, true, 'empty diff');
  assert.equal(decide('garbage line\n').devEnvironment, true, 'malformed');
  assert.equal(decide(ns(['M\tink-display/a.py']), 'a b').devEnvironment, true, 'not the merge commit');
  assert.equal(localScope(() => { throw new Error('no git'); }).devEnvironment, true);
});
test('ink-display keeps its basic checks: only the environment is skipped', () => {
  assert.equal(outsideForgeApp('ink-display/board/layout.py'), true);
  assert.equal(decide(ns(['M\tink-display/board/layout.py'])).run, true);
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
    assert.equal(readFileSync(output, 'utf8'), 'run=false\ndev-environment=false\n');
    assert.doesNotMatch(result.stdout + result.stderr, /GitHub API called/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

// A folder on the skip list must not hide a file the build reads: every relative
// import that leaves src/, or that the Vite configs make, stays on the build side.
test('files the build imports from skipped folders build the environment', () => {
  const root = new URL('../../', import.meta.url);
  const files = execFileSync('git', ['ls-files', 'src', 'vite.config.mjs', 'vite.mcp-app.config.mjs'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(f => /\.(m?[jt]sx?|vue)$/.test(f) && !/\.(spec|test|stories)\./.test(f));
  const imported = [];
  for (const file of files) {
    for (const [, spec] of readFileSync(new URL(file, root), 'utf8').matchAll(/^(?:import|export)\s[^'"]*?from\s+['"](\.[^'"]+)['"]/gm)) {
      const path = posix.join(posix.dirname(file), spec);
      if (/^(functions|scripts|tests)\//.test(path)) imported.push(path);
    }
  }
  assert.ok(imported.length >= 2, `expected the known imports, found ${imported}`);
  for (const path of imported) {
    const file = ['', '.ts', '.js', '.mjs'].map(ext => path + ext).find(candidate => existsSync(new URL(candidate, root)));
    assert.equal(outsideForgeApp(file), false, `${file} is imported by the build`);
  }
});

// The same for the scripts the deploy runs: each one the workflow or
// `build:lite` names, and everything it imports by a relative path.
test('scripts the deploy runs, and what they import, build the environment', () => {
  const root = new URL('../../', import.meta.url);
  const read = path => readFileSync(new URL(path, root), 'utf8');
  const { scripts } = JSON.parse(read('package.json'));
  const commands = [read('.github/workflows/pr-dev-environment.yml').replace(/^\s*#.*$/gm, '')];
  const queue = ['build:lite'];
  for (const name of queue) {
    commands.push(scripts[name]);
    queue.push(...[...scripts[name].matchAll(/pnpm (?:run )?(build:[\w:-]+)/g)].map(match => match[1]));
  }
  const files = new Set(commands.join('\n').match(/\bscripts\/[\w./-]*[\w-]/g));
  for (const file of files) {
    assert.equal(outsideForgeApp(file), false, `${file} is part of the deploy`);
    if (!/\.m?[jt]s$/.test(file)) continue;
    for (const [, spec] of read(file).matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*)['"](\.[^'"]+)['"]/g)) {
      files.add(posix.join(posix.dirname(file), spec));
    }
  }
  assert.ok(files.has('scripts/forge-wizard.mjs'), `imports were not followed: ${[...files]}`);
});
