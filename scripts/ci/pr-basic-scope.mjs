import { appendFileSync, existsSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Equivalent to the former PR workflow paths-ignore list. A rename includes
// both paths so moving code to an ignored path cannot hide the old code.
export function ignoredPath(path) {
  return typeof path === 'string' && (path.endsWith('.md')
    || /^(docs|\.claude|\.cursor|packages\/pr-agent-panel|workers\/render-mcp)\//.test(path)
    || path === '.github/workflows/render-mcp-deploy.yml'
    || path === 'scripts/ci/check-render-mcp.mjs'
    || /^scripts\/ci\/wait-for-render-mcp[^/]*$/.test(path));
}

// Paths that cannot change what pr-dev-environment.yml deploys: a PR that
// touches only these gets no Forge environment of its own. That workflow
// publishes no Cloudflare Pages, so `functions/` changes are not in it either.
// Not the list above: `*.md` also matches public/*.md, which ships in dist/, and
// ink-display/ still needs the basic checks. Before adding a path, build Lite
// with and without it and compare dist/ (docs/reference/dev-connect-key.md).
const OUTSIDE_APP = /^(ink-display|docs|\.claude|\.github|functions|scripts|tests)\//;
// The files under those folders that the build or this environment's deploy reads.
const APP_INPUTS = /^(functions\/agent-link\/detectDiagramType\.ts$|scripts\/(build\/|build-studio\.sh$|forgex$|forge-wizard\.mjs$|welcome-previews\/|ci\/(manifest-edits|pr-basic-scope|pr-dev-env)[^/]*$)|\.github\/workflows\/pr-dev-environment\.yml$)/;

export function outsideForgeApp(path) {
  return typeof path === 'string' && OUTSIDE_APP.test(path) && !APP_INPUTS.test(path);
}

// `git diff --name-status` lines: "M\tpath", "D\tpath", "R087\told\tnew", "C100\tsrc\tdst".
export function pathsFromNameStatus(text) {
  const lines = String(text).split('\n').filter(Boolean);
  return lines.flatMap(line => {
    const [status, ...paths] = line.split('\t');
    const expected = /^[RC]\d*$/.test(status) ? 2 : /^[AMDT]$/.test(status) ? 1 : 0;
    if (!expected || paths.length !== expected || paths.some(path => !path)) throw new Error(`invalid diff line: ${line}`);
    return paths;
  });
}

// The pull_request checkout is the PR's merge commit: first parent = target tip,
// second parent = PR head. Its first-parent diff is what the PR changes on the
// target, read locally instead of with 3 REST calls (docs/ops/ci-api-budget.md, 1d).
// Anything unexpected runs the checks and builds the environment.
export function localScope(git) {
  try {
    const parents = git(['rev-list', '--parents', '-n', '1', 'HEAD']).trim().split(/\s+/);
    if (parents.length !== 3) throw new Error('HEAD is not a merge commit');
    const paths = pathsFromNameStatus(git(['diff', '--name-status', '-M', 'HEAD^1', 'HEAD']));
    if (!paths.length) throw new Error('empty diff');
    return {
      run: paths.some(path => !ignoredPath(path)),
      devEnvironment: paths.some(path => !outsideForgeApp(path)),
      reason: 'merge commit diff',
    };
  } catch (error) {
    return { run: true, devEnvironment: true, reason: `file discovery failed: ${error.message}` };
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const result = localScope(args => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  console.log(`Basic checks: ${result.run ? 'run' : 'skip'} (${result.reason})`);
  console.log(`PR Forge environment: ${result.devEnvironment ? 'build' : 'skip'} (${result.reason})`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${result.run}\ndev-environment=${result.devEnvironment}\n`);
}
