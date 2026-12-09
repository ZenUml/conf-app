/**
 * dismissPaywallGate (tests/e2e-tests/helpers/paywallGate.ts) separates three
 * outcomes. Callers ignore its boolean, so a gate that never closes must throw:
 * otherwise the test carries on behind the overlay and fails later on an
 * unrelated locator timeout.
 */
import { describe, expect, it } from 'vitest';
import { dismissPaywallGate } from '../e2e-tests/helpers/paywallGate';

type Behaviour = { appears: boolean; closesAfterClicks: number };

function fakeGate({ appears, closesAfterClicks }: Behaviour) {
  let clicks = 0;
  const visible = () => appears && clicks < closesAfterClicks;
  const button = {
    waitFor: async ({ state }: { state: string }) => {
      if (state === 'visible' && !visible()) throw new Error('timeout');
      if (state === 'detached' && visible()) throw new Error('timeout');
    },
    isVisible: async () => visible(),
    click: async () => {
      clicks += 1;
    },
  };
  const frame = { locator: () => button };
  const page = { waitForTimeout: async () => {} };
  return { frame, page, clicks: () => clicks };
}

describe('dismissPaywallGate', () => {
  it('returns false and clicks nothing when no gate appears', async () => {
    const g = fakeGate({ appears: false, closesAfterClicks: 0 });
    await expect(dismissPaywallGate(g.page as never, g.frame as never, { appearTimeout: 1 })).resolves.toBe(false);
    expect(g.clicks()).toBe(0);
  });

  it('returns true once the gate closes, retrying until it does', async () => {
    const g = fakeGate({ appears: true, closesAfterClicks: 2 });
    await expect(dismissPaywallGate(g.page as never, g.frame as never, { appearTimeout: 1 })).resolves.toBe(true);
    expect(g.clicks()).toBe(2);
  });

  it('throws when an observed gate is still up after every attempt', async () => {
    const g = fakeGate({ appears: true, closesAfterClicks: Infinity });
    await expect(
      dismissPaywallGate(g.page as never, g.frame as never, { appearTimeout: 1, attempts: 3 }),
    ).rejects.toThrow(/paywall gate/i);
    expect(g.clicks()).toBe(3);
  });
});
