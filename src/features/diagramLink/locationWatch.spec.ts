import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchPageLocation } from './locationWatch';

// F1 (PR #1575 user test): a same-tab click on a link to this page is an in-app
// Confluence navigation. The macro iframe is not reloaded and gets no event;
// only getContext() returns the new location. So the macro reads it again.
describe('watchPageLocation', () => {
  let visibility: DocumentVisibilityState;
  beforeEach(() => {
    vi.useFakeTimers();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('calls back once when the location changes, not for the same location', async () => {
    let location = 'https://x/wiki/p/1';
    const changed = vi.fn();
    const stop = watchPageLocation(location, async () => location, changed);
    await vi.advanceTimersByTimeAsync(3000);
    expect(changed).not.toHaveBeenCalled();
    location = 'https://x/wiki/p/1?zenumlDiagram=9&zenumlLocal=L1&zn=n7';
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(3000);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledWith(location);
    stop();
  });

  it('reads nothing while the tab is hidden', async () => {
    visibility = 'hidden';
    const read = vi.fn(async () => 'https://x/other');
    const stop = watchPageLocation('https://x/start', read, vi.fn());
    await vi.advanceTimersByTimeAsync(5000);
    expect(read).not.toHaveBeenCalled();
    stop();
  });

  it('a failed read is ignored and the next one still runs', async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error('bridge gone')).mockResolvedValue('https://x/next');
    const changed = vi.fn();
    const stop = watchPageLocation('https://x/start', read, changed);
    await vi.advanceTimersByTimeAsync(2000);
    expect(changed).toHaveBeenCalledWith('https://x/next');
    stop();
  });

  it('stops reading after stop()', async () => {
    const read = vi.fn(async () => 'https://x/start');
    const stop = watchPageLocation('https://x/start', read, vi.fn());
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(read).not.toHaveBeenCalled();
  });
});
