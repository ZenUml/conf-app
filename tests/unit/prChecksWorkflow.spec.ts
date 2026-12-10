import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { describe, expect, it } from 'vitest';

const text = (name: string) => readFileSync(`.github/workflows/${name}.yml`, 'utf8');
const structure = (name: string) => load(text(name)) as any;

describe('PR checks that do not touch staging', () => {
  const checks = structure('pr-checks');

  it('holds no staging lock and cancels older runs of the same PR', () => {
    const expression = checks.concurrency.group.match(/\$\{\{([^}]*github\.event\.action[^}]*)\}\}/)[1];
    const group = (action: string, label: string) => Function(`return (${expression.replace(/github\.event\.action/g, JSON.stringify(action)).replace(/github\.event\.label\.name/g, JSON.stringify(label))})`)();
    expect(checks.concurrency['cancel-in-progress']).toBe(true);
    expect(group('opened', '')).toBe('commit');
    expect(group('labeled', 'test:run')).toBe('request');
    expect(group('labeled', 'bug')).toBe('ignored');
    expect(text('pr-checks')).not.toContain('conf-app-staging');
  });

  it('runs lint, unit tests, the AsyncAPI and MCP app builds and the Viewer preview', () => {
    expect(Object.keys(checks.jobs).sort()).toEqual(['asyncapi-build', 'authorize-preview', 'basic-scope', 'build', 'lint', 'mcp-app-build', 'preview-e2e', 'typecheck', 'unit']);
    const guard = checks.jobs['authorize-preview'];
    expect(guard.steps.find((step: any) => step.uses?.startsWith('actions/checkout@')).with.ref).toBe('${{ github.event.repository.default_branch }}');
    // Phase 2b (docs/ops/ci-api-budget.md): the check-run gate, which falls back to the full check itself.
    expect(guard.steps.find((step: any) => step.run?.includes('pr-decision.mjs gate'))).toBeDefined();
    expect(guard.permissions.checks).toBe('read');
    expect(checks.jobs['preview-e2e'].needs).toBe('authorize-preview');
    expect(checks.jobs['preview-e2e'].if).toContain("needs.authorize-preview.result == 'success'");
    expect(checks.jobs.unit.if).toContain("github.event.action != 'labeled'");
    expect(checks.jobs.unit.needs).toBe('basic-scope');
    expect(checks.jobs.unit.if).toContain("needs.basic-scope.outputs.run != 'false'");
    expect(checks.jobs['asyncapi-build'].if).toContain("github.event.action != 'labeled'");
    expect(guard.if).toContain("github.event.label.name == 'test:run'");
    const runs = checks.jobs['asyncapi-build'].steps.map((step: any) => step.run);
    expect(runs).toContain('pnpm build:asyncapi:app');
    // The two halves of `build:asyncapi` run in two jobs; together they are the whole script.
    const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts;
    expect(scripts['build:asyncapi']).toBe('pnpm run build:asyncapi:app && pnpm run build:mcp-app');
    const mcp = checks.jobs['mcp-app-build'];
    expect(mcp.needs).toBe('basic-scope');
    expect(mcp.if).toContain("github.event.action != 'labeled'");
    expect(mcp.if).toContain("needs.basic-scope.outputs.run != 'false'");
    const mcpRuns = mcp.steps.map((step: any) => step.run);
    expect(mcpRuns).toContain('pnpm build:mcp-app');
    expect(mcpRuns).toContain('node --test scripts/ci/*.node-test.mjs scripts/test-selection/tests/*.node-test.mjs');
    expect(JSON.stringify(mcp.steps)).not.toContain('asyncapi-studio');
  });

  it('runs the typecheck ratchet as an advisory job outside the build result', () => {
    const { typecheck, build } = checks.jobs;
    expect(typecheck.needs).toBe('basic-scope');
    expect(typecheck.if).toContain("github.event.action != 'labeled'");
    expect(typecheck.if).toContain("needs.basic-scope.outputs.run != 'false'");
    const run = typecheck.steps.map((step: any) => step.run).filter(Boolean).join('\n');
    expect(run).toContain('pnpm typecheck:ratchet ||');
    expect(run).toContain('pnpm typecheck:functions:ratchet ||');
    expect(build.needs).not.toContain('typecheck');
    const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts;
    expect(scripts.typecheck).toBe('vue-tsc --noEmit -p tsconfig.json');
    expect(scripts['typecheck:ratchet']).toBe('node scripts/ci/typecheck-ratchet.mjs check');
  });

  it('lints with one pinned oxlint, no project install, and a 5 second budget', () => {
    const { lint } = checks.jobs;
    const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(lint.needs).toBe('basic-scope');
    expect(lint.if).toContain("github.event.action != 'labeled'");
    expect(lint.if).toContain("needs.basic-scope.outputs.run != 'false'");
    expect(lint.name).toContain("'Ignored label lint' || 'Lint'");
    expect(lint['runs-on']).toBe('ubuntu-latest');
    expect(lint['timeout-minutes']).toBe(3);
    const runs = lint.steps.map((step: any) => step.run).filter(Boolean).join('\n');
    expect(runs).not.toContain('pnpm install');
    expect(JSON.stringify(lint.steps)).not.toContain('pnpm/action-setup');
    expect(runs).toContain('devDependencies.oxlint');
    expect(runs).toContain('-gt 5000');
    expect(runs).not.toMatch(/retry|--retries/i);
    // The job reads the version from package.json, so it must be an exact pin.
    expect(packageJson.devDependencies.oxlint).toMatch(/^\d+\.\d+\.\d+$/);
    // The job and `pnpm lint` lint the same paths with the same config.
    const paths = 'src/ functions/ scripts/ tests/unit/';
    expect(runs).toContain(`npx --yes "oxlint@$VERSION" -c .oxlintrc.json ${paths}`);
    expect(packageJson.scripts.lint).toBe(`oxlint -c .oxlintrc.json ${paths}`);
  });

  it('installs through the node_modules cache action, and exactly one PR job saves it', () => {
    const installJobs = ['unit', 'asyncapi-build', 'mcp-app-build', 'preview-e2e'];
    for (const name of installJobs) {
      const steps = checks.jobs[name].steps;
      expect(steps.filter((step: any) => step.uses === './.github/actions/install-deps')).toHaveLength(1);
      expect(JSON.stringify(steps)).not.toContain('cache: pnpm');
      expect(steps.map((step: any) => step.run).filter(Boolean).join('\n')).not.toMatch(/^pnpm install --frozen-lockfile --ignore-scripts$/m);
    }
    expect(JSON.stringify(checks.jobs.lint.steps)).not.toContain('install-deps');
    const savers = Object.entries<any>(checks.jobs).filter(([, job]) =>
      (job.steps ?? []).some((step: any) => step.uses === './.github/actions/install-deps' && String(step.with?.save) === 'true'));
    expect(savers.map(([name]) => name)).toEqual(['mcp-app-build']);
  });

  it('keys node_modules on every root install input, with no partial fallback', () => {
    const action = structure('../actions/install-deps/action') as any;
    const steps = action.runs.steps;
    const restore = steps.find((step: any) => step.uses?.startsWith('actions/cache/restore@'));
    expect(restore.with.key).toContain("hashFiles('pnpm-lock.yaml', 'patches/**', '.npmrc', 'pnpm-workspace.yaml', 'package.json', 'forge-console/package.json', 'local-crm/package.json', 'workers/cron-aggregate/package.json', 'workers/agent-link/package.json')");
    expect(restore.with['restore-keys']).toBeUndefined();
    expect(steps.find((step: any) => step.uses?.startsWith('actions/setup-node@')).with).toMatchObject({ 'package-manager-cache': false });
    expect(steps.find((step: any) => step.uses?.startsWith('actions/setup-node@')).with.cache).toBeUndefined();
    const save = steps.find((step: any) => step.uses?.startsWith('actions/cache/save@'));
    expect(save.if).toContain("cache-hit != 'true'");
    expect(save.if).toContain("inputs.save == 'true'");
    expect(save.with.key).toBe(restore.with.key);
    expect(save.with.path).toBe(restore.with.path);
  });

  it('seeds the node_modules cache from main with read-only permissions', () => {
    const seed = structure('seed-dependency-cache');
    expect(seed.on.push.branches).toEqual(['main']);
    expect(seed.on.push.paths).toEqual(expect.arrayContaining(['pnpm-lock.yaml', 'patches/**', '.npmrc', 'pnpm-workspace.yaml', 'package.json', 'forge-console/package.json', 'local-crm/package.json', 'workers/cron-aggregate/package.json', 'workers/agent-link/package.json']));
    expect(seed.on).toHaveProperty('workflow_dispatch');
    expect(seed.permissions).toEqual({ contents: 'read' });
    expect(text('seed-dependency-cache')).not.toContain('secrets.');
    const step = seed.jobs.seed.steps.find((s: any) => s.uses === './.github/actions/install-deps');
    expect(String(step.with.save)).toBe('true');
  });

  it('splits the unit tests into four shards that all run even if one fails', () => {
    const { unit } = checks.jobs;
    expect(unit.strategy.matrix.shard).toEqual([1, 2, 3, 4]);
    expect(unit.strategy['fail-fast']).toBe(false);
    expect(unit.steps.map((step: any) => step.run)).toContain('pnpm test:unit --shard=${{ matrix.shard }}/4');
    expect(JSON.stringify(unit.steps)).not.toContain('asyncapi-studio');
  });

  it('keeps one Build and Unit Test result that fails unless every part succeeded', () => {
    const { build } = checks.jobs;
    expect(build.name).toContain('Build and Unit Test');
    expect(build.needs).toEqual(['basic-scope', 'unit', 'asyncapi-build', 'mcp-app-build', 'lint']);
    expect(build.if).toContain("needs.basic-scope.outputs.run != 'false'");
    expect(build.if).toContain('always()');
    expect(build.if).toContain("github.event.action != 'labeled'");
    const env = build.steps[0].env;
    expect(env.UNIT).toBe('${{ needs.unit.result }}');
    expect(env.ASYNCAPI).toBe('${{ needs.asyncapi-build.result }}');
    expect(env.MCP_APP).toBe('${{ needs.mcp-app-build.result }}');
    expect(env.LINT).toBe('${{ needs.lint.result }}');
    const script = build.steps[0].run;
    const run = (results: string[]) => spawnSync('bash', ['-c', script], { env: { UNIT: results[0], ASYNCAPI: results[1], MCP_APP: results[2], LINT: results[3] } }).status;
    for (const results of [['failure', 'success', 'success', 'success'], ['success', 'failure', 'success', 'success'], ['success', 'success', 'failure', 'success'], ['success', 'success', 'success', 'failure'], ['cancelled', 'success', 'success', 'success'], ['success', 'success', 'success', 'cancelled'], ['skipped', 'success', 'success', 'success'], ['success', 'success', 'skipped', 'success'], ['success', 'success', 'success', 'skipped']]) {
      expect(run(results)).not.toBe(0);
    }
    expect(run(['success', 'success', 'success', 'success'])).toBe(0);
  });

  it('never deploys and receives no staging credentials', () => {
    const yaml = text('pr-checks');
    for (const forbidden of ['staging-deploy', 'forge deploy', 'wrangler pages', 'CLOUDFLARE_', 'secrets.', 'environment:']) {
      expect(yaml).not.toContain(forbidden);
    }
  });

  it('covers the same paths, and does not repeat the commit when a draft is marked ready', () => {
    const validation = structure('pr-validation');
    expect(checks.on.pull_request['paths-ignore']).toEqual(validation.on.pull_request['paths-ignore']);
    expect(checks.on.pull_request.types).toEqual(['opened', 'synchronize', 'reopened', 'labeled']);
    expect(checks.jobs['authorize-preview'].if).toContain("github.event.label.name == 'test:run'");
  });
});

describe('PR validation that owns the PR slot', () => {
  const validation = structure('pr-validation');
  const expectedSha = '${{ steps.gate.outputs.head-sha }}';
  const prNumber = '${{ github.event.pull_request.number || inputs.pr-number }}';

  it('keeps one queued, uncancelled lock across the deploy and the E2E run', () => {
    // PR runs hold the PR slot's lock, not the staging lock of main and daily.
    // Only a label update the gate ignores leaves the slot's queue (GitHub caps a group at 100 pending runs);
    // the full truth table is in scripts/ci/pr-validation-concurrency.node-test.mjs.
    expect(validation.concurrency).toEqual({
      group: "${{ github.event_name == 'pull_request' && github.event.action == 'labeled' && github.event.label.name != 'test:run' && format('conf-app-pr-noop-{0}', github.run_id) || 'conf-app-pr-slot' }}",
      'cancel-in-progress': false, queue: 'max',
    });
    expect(validation.jobs['staging-lite'].with).toMatchObject({
      project: 'conf-stg-lite', environment: 'staging-lite', 'pages-branch': 'pr',
      'forge-environment': 'pr', 'forge-site': 'lite-dev.atlassian.net', 'backend-url': 'https://conf-stg-lite-pr.zenuml.com',
    });
    expect(validation.jobs['e2e-auth-lite'].with).toMatchObject({ app: 'zenuml-lite@dev', 'artifact-name': 'auth-state-pre-lite-dev' });
    const dispatch = validation.jobs['pr-e2e-validation'].steps.find((step: any) => step.env?.CHILD_KIND === 'pr');
    expect(dispatch.env).toMatchObject({
      CHILD_APP: 'zenuml-lite@dev', CHILD_AUTH_ARTIFACT: 'auth-state-pre-lite-dev', CHILD_BACKEND_URL: 'https://conf-stg-lite-pr.zenuml.com',
    });
    expect(validation.jobs['staging-lite'].uses).toBe('./.github/workflows/staging-deploy.yml');
    expect(validation.jobs['pr-e2e-validation'].needs).toContain('staging-lite');
    expect(validation.jobs).not.toHaveProperty('build');
    expect(validation.jobs).not.toHaveProperty('preview-e2e');
    expect(validation.jobs['pr-pipeline-outcome'].needs).not.toContain('build');
    expect(validation.jobs['pr-pipeline-outcome'].needs).not.toContain('preview-e2e');
  });

  it('skips every staging job when the lock arrives after a newer push', () => {
    const { gate } = validation.jobs;
    const current = gate.steps.find((step: any) => step.id === 'current');
    expect(current.run).toBe('node scripts/ci/pr-head-current.mjs');
    expect(current.env).toMatchObject({ PR_NUMBER: prNumber, EXPECTED_SHA: expectedSha });
    expect(gate.permissions['pull-requests']).toBe('read');
    expect(gate.outputs.run).toContain("steps.gate.outputs.run == 'true' && steps.current.outputs.current != 'false'");
    expect(validation.jobs['staging-lite'].if).toContain("needs.gate.outputs.run == 'true'");
  });

  it('deploys to the PR slot only after the test decision is authorized', () => {
    // A blocked decision must not spend the slot on a deploy that no E2E follows.
    const deploy = validation.jobs['staging-lite'];
    expect(deploy.needs).toEqual(['gate', 'select']);
    expect(deploy.if).toContain("needs.select.result == 'success'");
    expect(deploy.if).toContain("needs.gate.outputs.run == 'true'");
  });

  it('skips a run that an earlier run of the same head already covers', () => {
    const { gate } = validation.jobs;
    const covered = gate.steps.find((step: any) => step.id === 'covered');
    expect(covered.run).toBe('node scripts/ci/pr-run-covered.mjs');
    expect(covered.env).toMatchObject({ PR_NUMBER: prNumber, EXPECTED_SHA: expectedSha });
    // Listing earlier runs and their jobs needs the Actions read scope.
    expect(gate.permissions.actions).toBe('read');
    expect(gate.outputs.run).toBe("${{ steps.gate.outputs.run == 'true' && steps.current.outputs.current != 'false' && steps.covered.outputs.covered-by == '' }}");
    expect(gate.outputs['covered-by']).toBe('${{ steps.covered.outputs.covered-by }}');
    // The lookup comes after the cheaper head check and only when that passed.
    const ids = gate.steps.map((step: any) => step.id);
    expect(ids.indexOf('covered')).toBeGreaterThan(ids.indexOf('current'));
    expect(covered.if).toContain("steps.current.outputs.current != 'false'");
  });

  it('a skipped E2E job cannot replace the earlier run\'s passed check of the same name', () => {
    // GitHub shows a skipped job with an expression name as the raw expression,
    // so only a job that really ran is called "E2E validation" or "Pipeline outcome".
    for (const id of ['pr-e2e-validation', 'pr-pipeline-outcome']) {
      const name = validation.jobs[id].name;
      expect(name).toMatch(/^\$\{\{.*\}\}$/);
    }
    expect(validation.jobs['pr-e2e-validation'].name).toContain("'E2E validation'");
    expect(validation.jobs['pr-pipeline-outcome'].name).toContain("'Pipeline outcome'");
  });

  it('skips the E2E run when a newer push lands during the deploy, and still closes the child', () => {
    const job = validation.jobs['pr-e2e-validation'];
    const names = job.steps.map((step: any) => step.id ?? step.name);
    const current = job.steps.find((step: any) => step.id === 'current');
    expect(current.run).toBe('node scripts/ci/pr-head-current.mjs');
    expect(current.env).toMatchObject({ PR_NUMBER: prNumber, EXPECTED_SHA: '${{ needs.gate.outputs.head-sha }}' });
    expect(job.permissions['pull-requests']).toBe('read');
    expect(names.indexOf('current')).toBeLessThan(names.indexOf('Dispatch and wait for E2E'));
    const dispatch = job.steps.find((step: any) => step.name === 'Dispatch and wait for E2E');
    expect(dispatch.if).toBe("${{ !cancelled() && steps.current.outputs.current != 'false' }}");
    expect(job.steps.find((step: any) => step.name === 'Close any active child run').if).toBe('${{ always() }}');
  });
});
