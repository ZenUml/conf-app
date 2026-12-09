import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTimeout } from './mcpProtocol';

describe('mcpProtocol withTimeout (analytics bound)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('resolves when the work resolves and leaves no timer running (#952)', async () => {
    await expect(withTimeout(Promise.resolve('ok'))).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('swallows a rejection of the work and leaves no timer running', async () => {
    await expect(withTimeout(Promise.reject(new Error('mixpanel down')))).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('resolves after 2 s when the work hangs', async () => {
    let settled = false;
    const pending = withTimeout(new Promise(() => undefined)).then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(settled).toBe(true);
  });
});
