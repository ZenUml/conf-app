import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  transientSaveFailureCopy,
  showTransientSaveFailureNotice,
  dismissTransientSaveFailureNotice,
  isTransientSaveFailureNoticeShowing,
  copyCodeAction,
} from './saveFailureNotice';

// Final copy and behaviour: Conf App Figma, frame 03.07 (node 803-349), B.
const base = { attempts: 3, kind: 'code' as const };

describe('transientSaveFailureCopy', () => {
  it('says the retries ran and the safe way out', () => {
    const c = transientSaveFailureCopy({ ...base, draftKept: true, isNew: true });
    expect(c.headline).toBe('Not saved to this page yet.');
    expect(c.body).toBe('We tried 3 times, but Confluence did not confirm your access to this page. Click Publish to try again in a minute, or close this editor: the page is not changed.');
  });

  it('tells a new diagram to choose Restore next time a diagram is added on this page', () => {
    expect(transientSaveFailureCopy({ ...base, draftKept: true, isNew: true }).note)
      .toBe('Your diagram is kept in this browser only, for this page. Next time you add a diagram on this page, choose Restore.');
  });

  it('tells an edit to choose Restore next time the diagram is opened', () => {
    expect(transientSaveFailureCopy({ ...base, draftKept: true, isNew: false }).note)
      .toBe('Your changes are kept in this browser only. Next time you open this diagram, choose Restore.');
  });

  it('never claims a draft it could not write, and names the take-away per editor', () => {
    const code = transientSaveFailureCopy({ ...base, draftKept: false, isNew: true });
    expect(`${code.body} ${code.note}`).not.toMatch(/kept|restore/i);
    expect(code.note).toBe('Copy your code before you close this editor.');
    expect(transientSaveFailureCopy({ ...base, kind: 'graph', draftKept: false, isNew: false }).note)
      .toBe('Download the diagram before you close this editor.');
  });

  it('never tells the user to publish the page', () => {
    for (const draftKept of [true, false]) for (const isNew of [true, false]) {
      const c = transientSaveFailureCopy({ ...base, draftKept, isNew });
      expect(`${c.headline} ${c.body} ${c.note}`).not.toMatch(/publish (it|the page)/i);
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
  const labels = () => [...document.querySelectorAll('[data-testid="save-failure-notice"] button')].map((b) => b.textContent);
  const button = (name: string) => [...document.querySelectorAll('[data-testid="save-failure-notice"] button')]
    .find((b) => b.textContent === name) as HTMLButtonElement | undefined;

  it('stays until dismissed: no timer removes it', () => {
    vi.useFakeTimers();
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: true });
    vi.advanceTimersByTime(10 * 60_000);
    expect(notice()).toHaveLength(1);
    expect(isTransientSaveFailureNoticeShowing()).toBe(true);
    expect(notice()[0].getAttribute('role')).toBe('alert');
  });

  it('shows one notice however often it is raised', () => {
    for (let i = 0; i < 5; i++) showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: true });
    expect(notice()).toHaveLength(1);
  });

  it('has no Try again button; Dismiss closes it', () => {
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: true });
    expect(labels()).toEqual(['Dismiss']);
    button('Dismiss')!.click();
    expect(isTransientSaveFailureNoticeShowing()).toBe(false);
  });

  it('Copy code copies the current source and keeps the notice open', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    showTransientSaveFailureNotice({ ...base, draftKept: false, isNew: true, action: copyCodeAction(() => 'sequenceDiagram\nA->>B: hi') });
    expect(labels()).toEqual(['Copy code', 'Dismiss']);
    button('Copy code')!.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('sequenceDiagram\nA->>B: hi'));
    await vi.waitFor(() => expect(button('Copied')).toBeDefined());
    expect(notice()).toHaveLength(1);
  });

  it('renders the final copy', () => {
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: true });
    const text = notice()[0].textContent!;
    expect(text).toContain('Not saved to this page yet.');
    expect(text).toContain('We tried 3 times');
    expect(text).toContain('choose Restore');
  });
});
