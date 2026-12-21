import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// A PR dev environment (Forge environment pr-N on whimet6) is a DEVELOPMENT
// environment that calls the staging backend conf-stg-lite. That backend's
// metrics-cache accepts only STAGING FITs (wrangler-stg.toml
// EXPECTED_FORGE_ENVIRONMENT_TYPE), and that check must stay. So the PR dev
// build switches the metrics cache off in the frontend instead
// (src/services/MacroMetrics.ts). Every other build keeps it on.
const prDev = readFileSync('.github/workflows/pr-dev-environment.yml', 'utf8');

const step = (text: string, name: string) => {
  const start = text.indexOf(`- name: ${name}`);
  expect(start).toBeGreaterThan(-1);
  const lineStart = text.lastIndexOf('\n', start) + 1;
  const indent = ' '.repeat(start - lineStart);
  const end = text.indexOf(`\n${indent}- `, start + 1);
  return text.slice(start, end === -1 ? undefined : end);
};

describe('pr-dev-environment: metrics cache', () => {
  it('builds the PR frontend with the metrics cache disabled', () => {
    expect(step(prDev, "Build Lite frontend with the PR's Connect key")).toMatch(/\n\s+VITE_METRICS_CACHE_DISABLED: "true"\n/);
  });

  it('still calls the staging backend (no backend change)', () => {
    expect(prDev).not.toMatch(/BACKEND_API_BASE_URL|VITE_REMOTE_BASE_URL_OVERRIDE/);
  });

  it.each([
    '.github/workflows/staging-deploy.yml',
    '.github/workflows/release.yml',
    '.github/workflows/pr-validation.yml',
    '.github/workflows/main-build-preparation.yml',
    '.github/workflows/deploy-whimet4.yml',
  ])('%s does not disable the metrics cache', (file) => {
    expect(readFileSync(file, 'utf8')).not.toContain('VITE_METRICS_CACHE_DISABLED');
  });
});
