/**
 * Ratchet for fixed sleeps in the shared E2E page objects and helpers (#944).
 *
 * A literal `waitForTimeout(500)` in a shared helper is paid by every spec that
 * uses it, and is too short on a slow staging run. Wait on a state instead
 * (locator `waitFor`, `expect(...)`, `expect.poll`). Where the product exposes
 * no state, keep the sleep but pass a named constant whose comment says what it
 * stands for, as `utils/login.ts` does with `OTP_RETRY_DELAY_MS`.
 *
 * The counts below are the literal sleeps left today. They may only go down:
 * lower the number when you remove one. A new shared file starts at zero.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const E2E_ROOT = path.resolve(__dirname, '../e2e-tests');
const SHARED_DIRS = ['pages', 'helpers', 'utils'];

const LITERAL_SLEEP = /waitForTimeout\(\s*[\d_]+\s*\)/g;

const ALLOWED_LITERAL_SLEEPS: Record<string, number> = {
  'helpers/MacroFlowHelper.ts': 2,
  'helpers/ViewerActionsHelper.ts': 3,
  'helpers/agentLink.ts': 3,
  'helpers/byline.ts': 5,
  'helpers/editorFocus.ts': 2,
  'helpers/embedDeeplink.ts': 4,
  'helpers/pageBanner.ts': 2,
  'helpers/paywallGate.ts': 1,
  'helpers/starterGallery.ts': 1,
  'pages/MacroPage.ts': 3,
};

function sharedFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|mts|js|mjs)$/.test(entry.name)) out.push(full);
    }
  };
  for (const d of SHARED_DIRS) walk(path.join(E2E_ROOT, d));
  return out;
}

function literalSleepCounts(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const file of sharedFiles()) {
    const n = (fs.readFileSync(file, 'utf8').match(LITERAL_SLEEP) ?? []).length;
    if (n > 0) counts[path.relative(E2E_ROOT, file).split(path.sep).join('/')] = n;
  }
  return counts;
}

describe('E2E shared helpers: fixed sleeps', () => {
  it('adds no literal waitForTimeout beyond the recorded count per file', () => {
    const over = Object.entries(literalSleepCounts())
      .filter(([file, n]) => n > (ALLOWED_LITERAL_SLEEPS[file] ?? 0))
      .map(([file, n]) => `${file}: ${n} literal sleeps, allowed ${ALLOWED_LITERAL_SLEEPS[file] ?? 0}`);
    expect(over, 'wait on a state, or use a named constant with a reason').toEqual([]);
  });

  it('keeps the recorded counts exact, so a removed sleep lowers the allowance', () => {
    const counts = literalSleepCounts();
    const stale = Object.entries(ALLOWED_LITERAL_SLEEPS)
      .filter(([file, allowed]) => (counts[file] ?? 0) < allowed)
      .map(([file, allowed]) => `${file}: allowed ${allowed}, now ${counts[file] ?? 0}`);
    expect(stale, 'lower ALLOWED_LITERAL_SLEEPS to the new count').toEqual([]);
  });

  it('matches literal sleeps but not named constants', () => {
    expect('await page.waitForTimeout(500);'.match(LITERAL_SLEEP)).toHaveLength(1);
    expect('await page.waitForTimeout(6_000);'.match(LITERAL_SLEEP)).toHaveLength(1);
    expect('await page.waitForTimeout(EDITOR_KEY_PACING_MS);'.match(LITERAL_SLEEP)).toBeNull();
  });
});
