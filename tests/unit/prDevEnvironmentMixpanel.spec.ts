import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';

// PR previews report to a dev Mixpanel project, never to the production one
// (docs/ops/pr-preview-mixpanel-token.md).
const workflow = readFileSync('.github/workflows/pr-dev-environment.yml', 'utf8');
const steps = (yaml.load(workflow) as any).jobs.deploy.steps as any[];
const buildEnv = steps.find((step) => step.run === 'pnpm build:lite').env;

// GitHub's ==, != and && / || act like JavaScript's here; an unset variable is ''.
const evaluate = (expression: string, vars: Record<string, string>) =>
  Function('vars', `return ${expression.replace(/^\$\{\{|\}\}$/g, '')}`)({
    VITE_MIXPANEL_TOKEN: '', VITE_MIXPANEL_TOKEN_DEV: '', ...vars,
  });
const build = (vars: Record<string, string>) => ({
  token: evaluate(buildEnv.VITE_MIXPANEL_TOKEN, vars),
  devProject: evaluate(buildEnv.VITE_MIXPANEL_DEV_PROJECT, vars),
});
const silent = { token: 'pr-preview-token-not-set', devProject: 'false' };

describe('pr-dev-environment: Mixpanel project', () => {
  it('builds with the dev project token', () => {
    expect(build({ VITE_MIXPANEL_TOKEN: 'prod', VITE_MIXPANEL_TOKEN_DEV: 'dev' }))
      .toEqual({ token: 'dev', devProject: 'true' });
  });

  it('never falls back to the production token', () => {
    expect(build({ VITE_MIXPANEL_TOKEN: 'prod' })).toEqual(silent);
    expect(build({ VITE_MIXPANEL_TOKEN: 'prod', VITE_MIXPANEL_TOKEN_DEV: 'prod' })).toEqual(silent);
    expect(build({})).toEqual(silent);
  });

  it('keeps the Forge backend of the preview silent', () => {
    expect(workflow).toContain('forge variables set MIXPANEL_DISABLED true -e "$FORGE_ENV"');
    expect(workflow).not.toMatch(/variables set MIXPANEL_TOKEN/);
  });

  it.each([
    'staging-deploy', 'release', 'main-build-preparation', 'deploy-whimet4',
  ])('%s keeps the production project', (name) => {
    const text = readFileSync(`.github/workflows/${name}.yml`, 'utf8');
    expect(text).toContain('${{ vars.VITE_MIXPANEL_TOKEN }}');
    expect(text).not.toMatch(/VITE_MIXPANEL_TOKEN_DEV|VITE_MIXPANEL_DEV_PROJECT/);
  });
});
