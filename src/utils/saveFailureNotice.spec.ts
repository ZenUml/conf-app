import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  transientSaveFailureCopy,
  showTransientSaveFailureNotice,
  dismissTransientSaveFailureNotice,
  isTransientSaveFailureNoticeShowing,
  copyCodeAction,
  SAVE_DRAFT_AND_CLOSE_TOOLTIP,
} from './saveFailureNotice';

// Final copy and behaviour: Conf App Figma, frame 03.07 (node 803-349), B.
const base = { attempts: 3, kind: 'code' as const };

describe('transientSaveFailureCopy', () => {
  it('says the retries ran and the safe way out', () => {
    const c = transientSaveFailureCopy({ ...base, draftKept: true, isNew: true });
    expect(c.headline).toBe('Not saved to this page yet.');
    expect(c.body).toBe('We tried 3 times, but Confluence did not confirm your access to this page. Click Publish to try again in a minute.');
  });

  it('tells a new diagram that adding a diagram on this page again offers Restore', () => {
    expect(transientSaveFailureCopy({ ...base, draftKept: true, isNew: true }).note)
      .toBe('Adding a diagram on this page again offers Restore.');
  });

  it('tells an edit that opening the diagram again offers Restore', () => {
    expect(transientSaveFailureCopy({ ...base, draftKept: true, isNew: false }).note)
      .toBe('Opening this diagram again offers Restore.');
  });

  it('explains the draft tooltip', () => {
    expect(SAVE_DRAFT_AND_CLOSE_TOOLTIP).toBe('The draft is saved in this browser only, not in Confluence. It is available only from this browser.');
  });

  it('never claims a draft it could not write, and names the take-away per editor', () => {
    const code = transientSaveFailureCopy({ ...base, draftKept: false, isNew: true });
    expect(`${code.body} ${code.note}`).not.toMatch(/kept|restore/i);
    expect(code.note).toBe('This browser could not keep a draft. Copy your code before you close this editor.');
    expect(transientSaveFailureCopy({ ...base, kind: 'graph', draftKept: false, isNew: false }).note)
      .toBe('This browser could not keep a draft. Download the diagram before you close this editor.');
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
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: true, saveDraftAndClose: () => true });
    vi.advanceTimersByTime(10 * 60_000);
    expect(notice()).toHaveLength(1);
    expect(isTransientSaveFailureNoticeShowing()).toBe(true);
    expect(notice()[0].getAttribute('role')).toBe('alert');
  });

  it('shows one notice however often it is raised', () => {
    for (let i = 0; i < 5; i++) showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: true, saveDraftAndClose: () => true });
    expect(notice()).toHaveLength(1);
  });

  it('has no Try again button; Dismiss closes it', () => {
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: true, saveDraftAndClose: () => true });
    expect(labels()).toEqual(['Save draft and close', 'Dismiss']);
    button('Dismiss')!.click();
    expect(isTransientSaveFailureNoticeShowing()).toBe(false);
  });

  it('Copy code copies the current source and keeps the notice open', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    showTransientSaveFailureNotice({ ...base, draftKept: false, isNew: true, saveDraftAndClose: () => true, action: copyCodeAction(() => 'sequenceDiagram\nA->>B: hi') });
    expect(labels()).toEqual(['Save draft and close', 'Copy code', 'Dismiss']);
    button('Copy code')!.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('sequenceDiagram\nA->>B: hi'));
    await vi.waitFor(() => expect(button('Copied')).toBeDefined());
    expect(notice()).toHaveLength(1);
  });

  it('renders the final copy', () => {
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: true, saveDraftAndClose: () => true });
    const text = notice()[0].textContent!;
    expect(text).toContain('Not saved to this page yet.');
    expect(text).toContain('We tried 3 times');
    expect(text).toContain('offers Restore');
    expect(button('Save draft and close')!.title).toBe(SAVE_DRAFT_AND_CLOSE_TOOLTIP);
  });

  it('Save draft and close calls the handler, which closes the editor when the draft is kept', () => {
    const saveDraftAndClose = vi.fn(() => true);
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: true, saveDraftAndClose });
    button('Save draft and close')!.click();
    expect(saveDraftAndClose).toHaveBeenCalledTimes(1);
  });

  it('stays open and says the draft could not be kept when the write fails', () => {
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: true, saveDraftAndClose: () => false, action: copyCodeAction(() => 'x') });
    button('Save draft and close')!.click();
    expect(notice()).toHaveLength(1);
    expect(notice()[0].textContent).toContain('This browser could not keep a draft. Copy your code before you close this editor.');
    expect(notice()[0].textContent).not.toContain('offers Restore');
  });
});

// Owner 2026-12-05: the notice follows the product's design tokens (Atlassian
// Design System `--ds-*`, as LicenseNoticeStrip.vue does), never raw colours.
describe('saveFailureNotice styling', () => {
  afterEach(() => {
    dismissTransientSaveFailureNotice();
    document.head.querySelectorAll('style[data-save-failure-notice]').forEach((n) => n.remove());
    document.body.innerHTML = '';
  });

  it('uses only ADS token colours, each with its ADS default as the fallback', () => {
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: true, saveDraftAndClose: () => true });
    const css = document.head.querySelector('style[data-save-failure-notice]')!.textContent!;
    for (const token of [
      '--ds-background-warning', '--ds-border-warning', '--ds-text', '--ds-text-subtle',
      '--ds-background-brand-bold', '--ds-text-inverse', '--ds-background-neutral',
    ]) {
      expect(css).toContain(`var(${token},`);
    }
    // Every colour literal sits inside a var() fallback.
    const bare = css.replace(/var\(--ds-[a-z-]+,\s*[^)]+\)/g, '').match(/#[0-9a-f]{3,8}\b|rgba?\(/gi);
    expect(bare).toBeNull();
  });

  it('sets no inline colours on the notice', () => {
    const root = showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: true, saveDraftAndClose: () => true });
    for (const el of [root, ...root.querySelectorAll('*')] as HTMLElement[]) {
      expect(el.style.color).toBe('');
      expect(el.style.backgroundColor).toBe('');
    }
  });
});
