import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  transientSaveFailureCopy,
  showTransientSaveFailureNotice,
  dismissTransientSaveFailureNotice,
  isTransientSaveFailureNoticeShowing,
  copyCodeAction,
  SAVE_DRAFT_AND_CLOSE_TOOLTIP,
  KEEP_ON_PAGE_TOOLTIP,
  primaryActionLabel,
} from './saveFailureNotice';

// Final copy and behaviour: Conf App Figma, frame 03.07 (node 803-349), B.
const base = { kind: 'code' as const };

describe('transientSaveFailureCopy', () => {
  it('new diagram (option D): one generic line for every cause, then offers to keep it on the page', () => {
    const c = transientSaveFailureCopy({ ...base, draftKept: true, isNew: true });
    expect(c.headline).toBe("Couldn't save to this page");
    expect(c.body).toBe('Confluence did not save this diagram.');
    expect(c.note).toBe('Choose "Keep on page" to leave the diagram on this page, saved only in this browser. Other people see a placeholder until you open it and publish again.');
  });

  it('uses the edit wording for an existing diagram', () => {
    expect(transientSaveFailureCopy({ ...base, draftKept: true, isNew: false }).note)
      .toBe('Your changes are not lost. Choose "Save draft and close", then come back later and open this diagram. We will offer to restore them.');
  });

  it('explains the draft tooltips', () => {
    expect(SAVE_DRAFT_AND_CLOSE_TOOLTIP).toBe('Saved in this browser only, not in Confluence. You can restore it only from this browser.');
    expect(KEEP_ON_PAGE_TOOLTIP).toBe('Saved in this browser only, not in Confluence. Only this browser can finish publishing it.');
  });

  it('labels the action by variant', () => {
    expect(primaryActionLabel(true)).toBe('Keep on page');
    expect(primaryActionLabel(false)).toBe('Save draft and close');
  });

  it('never claims a draft it could not write, and names the take-away per editor', () => {
    const code = transientSaveFailureCopy({ ...base, draftKept: false, isNew: true });
    expect(code.headline).toBe("Couldn't save to this page");
    expect(code.note).toBe('This browser could not keep a draft. Copy your code before you close this editor.');
    expect(transientSaveFailureCopy({ ...base, kind: 'graph', draftKept: false, isNew: false }).note)
      .toBe('This browser could not keep a draft. Download the diagram before you close this editor.');
  });

  it('drops the retry count, the Publish hint, "yet" and publish-the-page wording', () => {
    for (const draftKept of [true, false]) for (const isNew of [true, false]) {
      const c = transientSaveFailureCopy({ ...base, draftKept, isNew });
      const all = `${c.headline} ${c.body} ${c.note}`;
      expect(all).not.toMatch(/tried|Publish|\byet\b|confirm your access/);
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
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: false, saveDraftAndClose: () => true });
    vi.advanceTimersByTime(10 * 60_000);
    expect(notice()).toHaveLength(1);
    expect(isTransientSaveFailureNoticeShowing()).toBe(true);
    expect(notice()[0].getAttribute('role')).toBe('alert');
  });

  it('shows one notice however often it is raised', () => {
    for (let i = 0; i < 5; i++) showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: false, saveDraftAndClose: () => true });
    expect(notice()).toHaveLength(1);
  });

  it('has no Try again button; Keep editing closes it', () => {
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: false, saveDraftAndClose: () => true });
    expect(labels()).toEqual(['Save draft and close', 'Keep editing']);
    button('Keep editing')!.click();
    expect(isTransientSaveFailureNoticeShowing()).toBe(false);
  });

  it('Copy code copies the current source and keeps the notice open', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: false, saveDraftAndClose: () => true, action: copyCodeAction(() => 'sequenceDiagram\nA->>B: hi') });
    expect(labels()).toEqual(['Save draft and close', 'Copy code', 'Keep editing']);
    button('Copy code')!.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('sequenceDiagram\nA->>B: hi'));
    await vi.waitFor(() => expect(button('Copied')).toBeDefined());
    expect(notice()).toHaveLength(1);
  });

  it('renders the final copy', () => {
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: false, saveDraftAndClose: () => true });
    const text = notice()[0].textContent!;
    expect(text).toContain("Couldn't save to this page");
    expect(text).toContain('This is usually temporary.');
    expect(text).toContain('We will offer to restore them.');
    expect(button('Save draft and close')!.title).toBe(SAVE_DRAFT_AND_CLOSE_TOOLTIP);
  });

  it('Save draft and close calls the handler, which closes the editor when the draft is kept', () => {
    const saveDraftAndClose = vi.fn(() => true);
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: false, saveDraftAndClose });
    button('Save draft and close')!.click();
    expect(saveDraftAndClose).toHaveBeenCalledTimes(1);
  });

  it('stays open and says the draft could not be kept when the write fails', () => {
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: false, saveDraftAndClose: () => false, action: copyCodeAction(() => 'x') });
    button('Save draft and close')!.click();
    expect(notice()).toHaveLength(1);
    expect(notice()[0].textContent).toContain('This browser could not keep a draft. Copy your code before you close this editor.');
    expect(notice()[0].textContent).not.toContain('restore');
    expect(button('Save draft and close')).toBeUndefined();
  });

  it('does not offer Save draft and close when the draft write at failure time failed', () => {
    showTransientSaveFailureNotice({ ...base, draftKept: false, isNew: false, saveDraftAndClose: () => true, action: copyCodeAction(() => 'x') });
    expect(labels()).toEqual(['Copy code', 'Keep editing']);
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
    showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: false, saveDraftAndClose: () => true });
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
    const root = showTransientSaveFailureNotice({ ...base, draftKept: true, isNew: false, saveDraftAndClose: () => true });
    for (const el of [root, ...root.querySelectorAll('*')] as HTMLElement[]) {
      expect(el.style.color).toBe('');
      expect(el.style.backgroundColor).toBe('');
    }
  });
});

describe('new-diagram notice (option D)', () => {
  afterEach(() => { dismissTransientSaveFailureNotice(); document.body.innerHTML = ''; });

  it('offers Keep on page with its tooltip, then Copy code and Keep editing', () => {
    showTransientSaveFailureNotice({ kind: 'code', draftKept: true, isNew: true, saveDraftAndClose: () => true, action: copyCodeAction(() => 'x') });
    const buttons = [...document.querySelectorAll('[data-testid="save-failure-notice"] button')] as HTMLButtonElement[];
    expect(buttons.map((b) => b.textContent)).toEqual(['Keep on page', 'Copy code', 'Keep editing']);
    expect(buttons[0].title).toBe(KEEP_ON_PAGE_TOOLTIP);
  });

  it('switches to the not-kept line when keeping it fails', async () => {
    showTransientSaveFailureNotice({ kind: 'code', draftKept: true, isNew: true, saveDraftAndClose: async () => false, action: copyCodeAction(() => 'x') });
    const keep = [...document.querySelectorAll('[data-testid="save-failure-notice"] button')].find((b) => b.textContent === 'Keep on page') as HTMLButtonElement;
    keep.click();
    await vi.waitFor(() => expect(document.querySelector('[data-testid="save-failure-notice"]')!.textContent)
      .toContain('This browser could not keep a draft. Copy your code before you close this editor.'));
  });
});
