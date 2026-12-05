import { describe, it, expect, vi, afterEach } from 'vitest';
import { SYNC_FAILED_LINE, showSyncFailedLine, resetSyncFailedLine } from './syncFailedLine';

// Owner 2026-12-05 (release 2): when the automatic retries give up, one
// neutral line in the existing toast slot. No cause, no instruction, and
// repeated failures do not stack.
describe('showSyncFailedLine', () => {
  afterEach(() => {
    resetSyncFailedLine();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  const toasts = () => [...document.querySelectorAll('[data-testid="toast"]')];

  it('shows exactly the neutral line', () => {
    expect(SYNC_FAILED_LINE).toBe("Couldn't sync to Confluence right now. Your changes are kept in this browser.");
    showSyncFailedLine();
    expect(toasts().map((t) => t.textContent)).toEqual([SYNC_FAILED_LINE]);
    expect(SYNC_FAILED_LINE).not.toMatch(/publish|permission|admin|page first/i);
  });

  it('does not stack while it is still showing', () => {
    vi.useFakeTimers();
    showSyncFailedLine();
    showSyncFailedLine();
    showSyncFailedLine();
    expect(toasts()).toHaveLength(1);
  });

  it('can show again after the previous one has gone', () => {
    vi.useFakeTimers();
    showSyncFailedLine();
    vi.advanceTimersByTime(20_000);
    expect(toasts()).toHaveLength(0);
    showSyncFailedLine();
    expect(toasts()).toHaveLength(1);
  });
});
