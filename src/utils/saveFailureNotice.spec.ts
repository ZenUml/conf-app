import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  transientSaveFailureCopy,
  showTransientSaveFailureNotice,
  dismissTransientSaveFailureNotice,
  isTransientSaveFailureNoticeShowing,
} from './saveFailureNotice';

// Final copy and behaviour: Conf App Figma, frame 03.07 (node 803-349), B.
describe('transientSaveFailureCopy', () => {
  it('says the diagram is kept as a draft in this browser only when the draft was written', () => {
    const c = transientSaveFailureCopy(true);
    expect(c.headline).toBe('Not saved to this page yet.');
    expect(c.body).toBe('Confluence did not confirm your access to this page just now. Your diagram is kept as a draft and will be offered again when you reopen this editor. Try again in a minute.');
    expect(c.note).toBe('The draft is stored in this browser only. Other browsers and devices will not see it.');
  });

  it('never claims a draft it could not write', () => {
    const c = transientSaveFailureCopy(false);
    expect(c.body).not.toMatch(/draft/i);
    expect(c.body).toContain('Copy your code before you close this editor.');
    expect(c.note).toBeUndefined();
  });

  it('never tells the user to publish the page', () => {
    for (const kept of [true, false]) {
      const c = transientSaveFailureCopy(kept);
      expect(`${c.headline} ${c.body} ${c.note ?? ''}`).not.toMatch(/publish/i);
    }
  });
});

describe('showTransientSaveFailureNotice', () => {
  afterEach(() => {
    dismissTransientSaveFailureNotice();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  const notice = () => document.querySelectorAll('[data-testid="save-failure-notice"]');
  const button = (name: string) => [...document.querySelectorAll('[data-testid="save-failure-notice"] button')]
    .find((b) => b.textContent === name) as HTMLButtonElement | undefined;

  it('stays until dismissed: no timer removes it', () => {
    vi.useFakeTimers();
    showTransientSaveFailureNotice({ draftKept: true, onTryAgain: vi.fn(), copyCode: () => 'A->B' });
    vi.advanceTimersByTime(10 * 60_000);
    expect(notice()).toHaveLength(1);
    expect(isTransientSaveFailureNoticeShowing()).toBe(true);
    expect(notice()[0].getAttribute('role')).toBe('alert');
  });

  it('shows one notice however often it is raised', () => {
    for (let i = 0; i < 5; i++) {
      showTransientSaveFailureNotice({ draftKept: true, onTryAgain: vi.fn(), copyCode: () => 'A->B' });
    }
    expect(notice()).toHaveLength(1);
  });

  it('Try again closes the notice and calls the handler once', () => {
    const onTryAgain = vi.fn();
    showTransientSaveFailureNotice({ draftKept: true, onTryAgain, copyCode: () => 'A->B' });
    button('Try again')!.click();
    expect(onTryAgain).toHaveBeenCalledTimes(1);
    expect(notice()).toHaveLength(0);
  });

  it('Dismiss closes the notice without saving', () => {
    const onTryAgain = vi.fn();
    showTransientSaveFailureNotice({ draftKept: true, onTryAgain });
    button('Dismiss')!.click();
    expect(onTryAgain).not.toHaveBeenCalled();
    expect(isTransientSaveFailureNoticeShowing()).toBe(false);
  });

  it('Copy code copies the current source and keeps the notice open', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    showTransientSaveFailureNotice({ draftKept: false, onTryAgain: vi.fn(), copyCode: () => 'sequenceDiagram\nA->>B: hi' });
    button('Copy code')!.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('sequenceDiagram\nA->>B: hi'));
    await vi.waitFor(() => expect(button('Copied')).toBeDefined());
    expect(notice()).toHaveLength(1);
  });

  it('offers no Copy code button when the editor has no pasteable source', () => {
    showTransientSaveFailureNotice({ draftKept: true, onTryAgain: vi.fn() });
    expect(button('Copy code')).toBeUndefined();
    expect(button('Try again')).toBeDefined();
  });

  it('renders the final copy', () => {
    showTransientSaveFailureNotice({ draftKept: true, onTryAgain: vi.fn() });
    const text = notice()[0].textContent!;
    expect(text).toContain('Not saved to this page yet.');
    expect(text).toContain('kept as a draft');
    expect(text).toContain('this browser only');
  });
});
