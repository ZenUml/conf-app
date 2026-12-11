import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// PAGE_CAPTURE_SECRET authenticates the public /forge-page-capture endpoint.
// It used to be a GitHub Actions *Variable*: every step that put it in `env`
// printed it in plain text in the public deploy log. It is now two Secrets,
// one per environment, which GitHub masks in logs.

const workflowDir = '.github/workflows';
const actionDir = '.github/actions';

const yamlFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return yamlFiles(path);
    return /\.ya?ml$/.test(entry.name) ? [path] : [];
  });

const staging = readFileSync(join(workflowDir, 'staging-deploy.yml'), 'utf8');
const release = readFileSync(join(workflowDir, 'release.yml'), 'utf8');

const step = (text: string, name: string) => {
  const start = text.indexOf(`- name: ${name}`);
  expect(start).toBeGreaterThan(-1);
  const lineStart = text.lastIndexOf('\n', start) + 1;
  const indent = ' '.repeat(start - lineStart);
  const end = text.indexOf(`\n${indent}- `, start + 1);
  return text.slice(start, end === -1 ? undefined : end);
};

describe('PAGE_CAPTURE_SECRET comes from GitHub Secrets, never Variables', () => {
  it('no workflow or action reads vars.PAGE_CAPTURE_SECRET', () => {
    const offenders = [...yamlFiles(workflowDir), ...yamlFiles(actionDir)].filter((file) =>
      /vars\.PAGE_CAPTURE_SECRET\b/.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });

  it.each([
    { file: 'staging-deploy.yml', text: staging, secretName: 'PAGE_CAPTURE_SECRET_STG', forgeStep: 'Set PAGE_CAPTURE_SECRET in Forge Staging' },
    { file: 'release.yml', text: release, secretName: 'PAGE_CAPTURE_SECRET_PROD', forgeStep: 'Set PAGE_CAPTURE_SECRET in Forge Production' },
  ])('$file uses secrets.$secretName for Pages and Forge', ({ text, secretName, forgeStep }) => {
    expect(text).toContain(`page-capture-secret: \${{ secrets.${secretName} }}`);
    const run = step(text, forgeStep);
    expect(run).toContain(`PAGE_CAPTURE_SECRET: \${{ secrets.${secretName} }}`);
    // `secrets` is not allowed in a step `if:`; the empty check runs in the shell
    // and still skips the step when no secret is configured.
    expect(run).not.toMatch(/^\s+if:/m);
    expect(run).toContain('if [ -z "$PAGE_CAPTURE_SECRET" ]; then');
    // The value goes only to `--encrypt`; nothing echoes it.
    expect(run).not.toMatch(/echo[^\n]*\$PAGE_CAPTURE_SECRET/);
    expect(run.match(/forge variables set PAGE_CAPTURE_SECRET "\$PAGE_CAPTURE_SECRET" --encrypt/g)).toHaveLength(4);
  });

  // `forge variables set` takes effect only on the next `forge deploy`. Set
  // after the deploy, the function keeps the old secret until the following
  // release while Pages already has the new one, and page capture answers 401.
  it.each([
    { file: 'staging-deploy.yml', text: staging, forgeStep: 'Set PAGE_CAPTURE_SECRET in Forge Staging', firstDeploy: /- name: Deploy to Forge Staging/ },
    { file: 'release.yml', text: release, forgeStep: 'Set PAGE_CAPTURE_SECRET in Forge Production', firstDeploy: /- name: Deploy ".*" to Forge Production/ },
  ])('$file sets PAGE_CAPTURE_SECRET before the first Forge deploy', ({ text, forgeStep, firstDeploy }) => {
    const setAt = text.indexOf(`- name: ${forgeStep}`);
    const deployAt = text.search(firstDeploy);
    expect(setAt).toBeGreaterThan(-1);
    expect(deployAt).toBeGreaterThan(-1);
    expect(setAt).toBeLessThan(deployAt);
    // As the first Forge CLI call in the job, it turns analytics off itself.
    expect(step(text, forgeStep)).toContain('pnpm forge:deploy:disable-analytics');
  });

  it('staging uses only the staging secret and release only the production secret', () => {
    expect(staging).not.toContain('PAGE_CAPTURE_SECRET_PROD');
    expect(release).not.toContain('PAGE_CAPTURE_SECRET_STG');
  });
});
