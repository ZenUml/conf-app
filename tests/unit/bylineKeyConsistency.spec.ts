/**
 * Pins the Lite byline's display conditions (manifest.yml) to the writers they
 * depend on.
 *
 * zenuml-byline-diagrams has two opt-out legs: `zenuml-full-active` on the
 * space, written by src/full-presence.ts from the Full app, and
 * `zenuml-byline-off` on the app, written by functions/api/byline-visibility.ts
 * when a Confluence admin turns the site switch off. zenuml-byline-newuser
 * carries the second leg too. A rename on either side errors nowhere — the
 * entries would just stop hiding — hence the pin.
 *
 * It also pins the ABSENCE of an opt-in enrolment leg. Until 2026-10 the
 * condition ANDed a fail-closed `zenuml-byline${LITE_KEY_SUFFIX}` property
 * that only an hourly sweep of every space could satisfy, and that sweep was
 * the largest Forge Functions cost. Re-adding an opt-in leg without a writer
 * hides the byline everywhere, so it must be a deliberate edit to this test.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { load } from 'js-yaml';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/api', () => ({
  default: { asApp: vi.fn() },
  route: (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (result, fragment, index) =>
        result + fragment + (index < values.length ? String(values[index]) : ''),
      '',
    ),
}));

import { FULL_PRESENCE_KEY } from '../../src/full-presence';
import { BYLINE_OFF_PROPERTY_KEY } from '../../src/lib/bylineOff';

const manifest = load(readFileSync(resolve(__dirname, '../../manifest.yml'), 'utf8')) as {
  modules: Record<string, Array<{ key: string; displayConditions?: unknown }>>;
};

describe('Lite byline display condition', () => {
  const conditionsOf = (key: string) =>
    manifest.modules['confluence:contentBylineItem'].find((m) => m.key === key)?.displayConditions;
  const siteSwitchOff = { entityPropertyExists: { entity: 'app', propertyKey: BYLINE_OFF_PROPERTY_KEY } };

  it('hides the diagram index where the Full presence marker or the site switch property exists', () => {
    expect(conditionsOf('zenuml-byline-diagrams')).toEqual({
      not: { entityPropertyExists: { entity: 'space', propertyKey: FULL_PRESENCE_KEY } },
      and: { not: siteSwitchOff },
    });
  });

  it('hides "View as diagram" with the same site switch', () => {
    expect(conditionsOf('zenuml-byline-newuser')).toEqual({
      entityPropertyExists: { entity: 'content', propertyKey: 'zenuml-prepared-diagram' },
      not: siteSwitchOff,
    });
  });

  it('leaves no enrolment sweep behind', () => {
    const fns = manifest.modules.function.map((m) => m.key);
    const triggers = manifest.modules.scheduledTrigger.map((m) => m.key);
    expect(fns).not.toContain('bylineVisibilityFn');
    expect(triggers).not.toContain('byline-visibility-hourly');
  });
});
