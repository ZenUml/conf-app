// @vitest-environment node
// .github/workflows/spot-check-cloud.yml: manual only, our sites only, no input
// in shell text, sealed artifacts, and turns with the production smoke.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import yaml from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { SPOT_APPS } from '../e2e-tests/spot/request.mjs';

const load = (name: string) => yaml.load(readFileSync(resolve(__dirname, '../../.github/workflows', name), 'utf8')) as any;
const spot = load('spot-check-cloud.yml');
const steps = Object.values<any>(spot.jobs).flatMap((job) => job.steps ?? []);

describe('cloud spot check workflow', () => {
  it('starts by hand only and offers only the profiles the runner accepts', () => {
    expect(Object.keys(spot.on ?? spot[String(true)])).toEqual(['workflow_dispatch']);
    const { inputs } = (spot.on ?? spot[String(true)]).workflow_dispatch;
    expect(inputs.app.options.sort()).toEqual(Object.keys(SPOT_APPS).sort());
    expect(inputs['expected-version'].required).toBe(true);
  });

  it('puts no expression into shell text', () => {
    for (const step of steps) expect(step.run ?? '').not.toContain('${{');
  });

  it('uploads only sealed files', () => {
    const uploads = steps.filter((step) => step.uses?.startsWith('actions/upload-artifact@'));
    expect(uploads.map((step) => step.with.path)).toEqual(['sealed/', 'sealed-media/']);
    expect(uploads[0].if).toContain("steps.sealed.outcome == 'success'");
    expect(uploads[1].if).toContain("steps.media.outcome == 'success'");
  });

  it('checks the media for login state, then seals it to the public key', () => {
    const run: string = steps.find((step) => step.id === 'media').run;
    expect(run).toContain('check --optional --state tests/e2e-tests tests/e2e-tests/spot-media');
    expect(run).toContain('seal --optional --public-key scripts/ci/spot-evidence.pub');
    expect(JSON.stringify(steps.find((step) => step.id === 'media').env)).not.toContain('E2E_ARTIFACT_KEY');
  });

  it('takes turns with the production smoke on the one robot account', () => {
    const turn = { group: 'conf-app-prod-robot', 'cancel-in-progress': false, queue: 'max' };
    expect(load('smoke-test.yml').concurrency).toEqual(turn);
    expect(load('release.yml').jobs['smoke-test'].concurrency).toEqual(turn);
    expect(spot.concurrency.group).toContain("endsWith(inputs.app, '@prod') && 'conf-app-prod-robot'");
    expect(spot.concurrency.queue).toBe('max');
  });
});
