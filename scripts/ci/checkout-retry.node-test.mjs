import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';

// A checkout normally takes about 5 s but has taken 227 s (run 52005671701), more than
// the whole limit of a short job. Every short job the main pipeline needs bounds the
// first checkout, tries once more, and keeps room in its own limit for both.
const shortJobs = [
  ['e2e-auth', 'auth', 4],
  ['build-test-deploy', 'version', 3],
  ['e2e-test', 'plan', 5],
  ['main-build-preparation', 'deploy-cron-worker', 5],
  ['e2e-rerun', 'rerun', 3],
];

for (const [workflow, id, workBudget] of shortJobs) {
  test(`${workflow} ${id} retries a slow checkout without spending its own time budget`, () => {
    const job = yaml.load(readFileSync(new URL(`../../.github/workflows/${workflow}.yml`, import.meta.url), 'utf8')).jobs[id];
    const index = job.steps.findIndex(step => step.uses?.startsWith('actions/checkout@'));
    const [first, retry] = job.steps.slice(index, index + 2);
    assert.equal(first.id, 'checkout');
    assert.equal(first['continue-on-error'], true);
    assert.equal(retry.uses, first.uses);
    assert.equal(retry.if, "steps.checkout.outcome == 'failure'");
    assert.equal(retry['continue-on-error'], undefined, 'a second failure must fail the job');
    assert.deepEqual(retry.with, first.with);
    // A step limit ends as \`failure\`, which recovery already understands; a job limit ends as \`cancelled\`.
    assert.ok(job['timeout-minutes'] >= first['timeout-minutes'] + retry['timeout-minutes'] + Math.min(workBudget, 3));
  });
}
