import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withDeadline, withTimeout } from './withTimeout';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const never = <T>() => new Promise<T>(() => undefined);

describe('withTimeout', () => {
  it('resolves with the work value and clears its timer', async () => {
    await expect(withTimeout(Promise.resolve(7), 1_000, () => new Error('t'))).resolves.toBe(7);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('propagates a rejection of the work and clears its timer', async () => {
    const boom = new Error('boom');
    await expect(withTimeout(Promise.reject(boom), 1_000, () => new Error('t'))).rejects.toBe(boom);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects with onTimeout() once ms elapses, not before', async () => {
    const timeoutError = new Error('timed out');
    const onTimeout = vi.fn(() => timeoutError);
    const pending = withTimeout(never<number>(), 1_000, onTimeout);
    const assertion = expect(pending).rejects.toBe(timeoutError);
    await vi.advanceTimersByTimeAsync(999);
    expect(onTimeout).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    expect(onTimeout).toHaveBeenCalledOnce();
  });

  it('ignores a late rejection of the work after the timeout won (no unhandled rejection)', async () => {
    let rejectWork!: (e: Error) => void;
    const work = new Promise<number>((_, reject) => { rejectWork = reject; });
    const pending = withTimeout(work, 10, () => new Error('t'));
    const assertion = expect(pending).rejects.toThrow('t');
    await vi.advanceTimersByTimeAsync(10);
    await assertion;
    rejectWork(new Error('late'));
    await vi.advanceTimersByTimeAsync(0);
  });
});

describe('withTimeout when the timeout error factory throws', () => {
  it('rejects with the thrown value instead of hanging on never-settling work', async () => {
    const boom = new Error('factory failed');
    const pending = withTimeout(new Promise(() => {}), 100, () => { throw boom; });
    const result = expect(pending).rejects.toBe(boom);
    await vi.advanceTimersByTimeAsync(100);
    await result;
  });
});

describe('withDeadline', () => {
  it('resolves with the work value and clears its timer', async () => {
    await expect(withDeadline(Promise.resolve('done'), 1_000, 'fallback')).resolves.toBe('done');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('propagates a rejection of the work and clears its timer', async () => {
    const boom = new Error('boom');
    await expect(withDeadline(Promise.reject(boom), 1_000, null)).rejects.toBe(boom);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('resolves with the fallback once ms elapses, not before', async () => {
    let result: unknown = 'pending';
    const pending = withDeadline(never<string>(), 1_000, undefined).then((v) => { result = v; });
    await vi.advanceTimersByTimeAsync(999);
    expect(result).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(result).toBeUndefined();
  });

  it('ignores a late rejection of the work after the deadline won', async () => {
    let rejectWork!: (e: Error) => void;
    const work = new Promise<string>((_, reject) => { rejectWork = reject; });
    const pending = withDeadline(work, 10, 'fallback');
    await vi.advanceTimersByTimeAsync(10);
    await expect(pending).resolves.toBe('fallback');
    rejectWork(new Error('late'));
    await vi.advanceTimersByTimeAsync(0);
  });
});
