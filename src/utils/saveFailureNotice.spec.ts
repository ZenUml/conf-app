import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EventBus from '@/EventBus';
import { dismissSaveFailureNotice, showLoadFailedNotice, showSaveFailureNotice } from './saveFailureNotice';

// ADR-0013 release 3, owner decision 2026-12-06: the rare save failures use
// the four states of Figma 03.09 (node 823-1181), not one generic line. Three
// of them are this editor notice: R1 refused at Publish, P3a no local copy at
// Publish, P3b typing draft not kept. Exact copy from the board.

function notice(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[data-zenuml-save-failure-notice]');
  if (!el) throw new Error('notice not mounted');
  return el;
}
const labels = () => [...notice().querySelectorAll('button')].map((b) => b.textContent);
const button = (text: string) => {
  const b = [...notice().querySelectorAll('button')].find((x) => x.textContent === text);
  if (!b) throw new Error(`button "${text}" not found`);
  return b as HTMLButtonElement;
};
const part = (name: string) => notice().querySelector(`[data-part="${name}"]`)?.textContent;

function installFeedbackHost() {
  const host = document.createElement('div');
  host.id = 'zenuml-feedback-host';
  document.body.appendChild(host);
}

beforeEach(() => {
  dismissSaveFailureNotice();
  document.getElementById('zenuml-feedback-host')?.remove();
});
afterEach(() => vi.restoreAllMocks());

describe('R1 · refused at Publish', () => {
  it('shows the 03.09 copy with Copy code, Send feedback, Keep editing', () => {
    installFeedbackHost();
    showSaveFailureNotice('refused', { copyCode: () => 'A->B: hi', publish: vi.fn() });
    expect(notice().getAttribute('data-kind')).toBe('refused');
    expect(part('title')).toBe("Confluence didn't accept this version");
    expect(part('body')).toBe("It isn't saved to Confluence. Your changes are kept in this browser, and this editor stays open.");
    expect(part('line')).toBe('Publishing the same version again will not help. Change the diagram and publish, or copy your code and send us feedback so we can see what Confluence refused.');
    expect(labels()).toEqual(['Copy code', 'Send feedback', 'Keep editing']);
  });

  it('leaves out Copy code where there is no code pane (Graph editor)', () => {
    installFeedbackHost();
    showSaveFailureNotice('refused', { publish: vi.fn() });
    expect(labels()).toEqual(['Send feedback', 'Keep editing']);
  });

  it('leaves out Send feedback where the feedback host is not installed', () => {
    showSaveFailureNotice('refused', { copyCode: () => 'x', publish: vi.fn() });
    expect(labels()).toEqual(['Copy code', 'Keep editing']);
  });

  it('Send feedback opens the feedback dialog and keeps the notice', () => {
    installFeedbackHost();
    const opened = vi.fn();
    EventBus.$on('open-feedback', opened);
    showSaveFailureNotice('refused', { publish: vi.fn() });
    button('Send feedback').click();
    expect(opened).toHaveBeenCalledTimes(1);
    expect(notice()).toBeTruthy();
    EventBus.$off('open-feedback', opened);
  });

  it('Keep editing closes it', () => {
    showSaveFailureNotice('refused', { publish: vi.fn() });
    button('Keep editing').click();
    expect(document.querySelector('[data-zenuml-save-failure-notice]')).toBeNull();
  });
});

describe('P3a · Publish failed and no local copy could be kept', () => {
  it('shows the 03.09 copy with Publish again, Copy code, Keep editing', () => {
    showSaveFailureNotice('local-copy-failed', { copyCode: () => 'x', publish: vi.fn() });
    expect(part('title')).toBe('Not saved anywhere yet');
    expect(part('body')).toBe("Your changes didn't reach Confluence, and this browser can't keep a copy (its storage is full or blocked).");
    expect(part('line')).toBe("Keep this editor open and publish again, or copy your code so you don't lose it. Closing the editor now loses your changes.");
    expect(labels()).toEqual(['Publish again', 'Copy code', 'Keep editing']);
  });

  it('stays until the author acts (not a timed toast)', () => {
    vi.useFakeTimers();
    try {
      showSaveFailureNotice('local-copy-failed', { publish: vi.fn() });
      vi.advanceTimersByTime(120_000);
      expect(notice()).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('Publish again closes the notice and publishes', () => {
    const publish = vi.fn();
    showSaveFailureNotice('local-copy-failed', { publish });
    button('Publish again').click();
    expect(publish).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-zenuml-save-failure-notice]')).toBeNull();
  });

  it('Copy code copies the current code and keeps the notice', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    showSaveFailureNotice('local-copy-failed', { copyCode: () => 'A->B: latest', publish: vi.fn() });
    button('Copy code').click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('A->B: latest'));
    expect(notice()).toBeTruthy();
  });
});

describe('P3b · typing draft not kept', () => {
  it('shows the 03.09 copy with Publish, Copy code, Dismiss', () => {
    showSaveFailureNotice('draft-write-failed', { copyCode: () => 'x', publish: vi.fn() });
    expect(part('title')).toBe("This browser isn't keeping a backup");
    expect(part('body')).toBe('Its storage is full or blocked, so your changes exist only in this editor until you publish.');
    expect(part('line')).toBe('Publish to save them to Confluence. If you close the editor first, your changes are lost.');
    expect(labels()).toEqual(['Publish', 'Copy code', 'Dismiss']);
  });
});

describe('one notice at a time', () => {
  it('a new notice replaces the visible one', () => {
    showSaveFailureNotice('draft-write-failed', { publish: vi.fn() });
    showSaveFailureNotice('refused', { publish: vi.fn() });
    expect(document.querySelectorAll('[data-zenuml-save-failure-notice]')).toHaveLength(1);
    expect(notice().getAttribute('data-kind')).toBe('refused');
  });

  it('dismissSaveFailureNotice removes it (a new Publish starts)', () => {
    showSaveFailureNotice('refused', { publish: vi.fn() });
    dismissSaveFailureNotice();
    expect(document.querySelector('[data-zenuml-save-failure-notice]')).toBeNull();
  });
});

// Owner decision 2026-12-10: Figma Conf App 01.05 (node 854-1190). The editor
// opened an existing macro whose saved diagram could not be loaded. One
// message for every cause (404, 403, 5xx, network); the cause is not shown.
describe('01.05 · the saved diagram could not be loaded', () => {
  it('shows the 01.05 copy with Close editor and Try again, and no Publish', () => {
    installFeedbackHost();
    showLoadFailedNotice({ closeEditor: vi.fn(), retry: vi.fn() });
    expect(notice().getAttribute('data-kind')).toBe('load-failed');
    expect(part('title')).toBe("Couldn't open the saved diagram");
    expect(part('body')).toBe('This diagram was saved before, but it could not be loaded now.');
    expect(part('line')).toBe('Publish is turned off, so the saved diagram is not replaced with an empty one. The page keeps the diagram it has. Close the editor and try again later.');
    expect(labels()).toEqual(['Close editor', 'Try again']);
  });

  it('Close editor and Try again call their handlers', () => {
    const closeEditor = vi.fn();
    const retry = vi.fn();
    showLoadFailedNotice({ closeEditor, retry });
    button('Close editor').click();
    expect(closeEditor).toHaveBeenCalledTimes(1);
    button('Try again').click();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  // Review F5/F6 (PR #1595): nothing in the failed editor can be kept, so the
  // editor surface (#app: code pane, title, type switch, Templates, AI Chat,
  // AI Repair, DrawIO) is inert while the warning is up, and keyboard focus
  // starts on its first action.
  describe('read-only editor and keyboard focus', () => {
    let app: HTMLElement;
    beforeEach(() => {
      app = document.createElement('div');
      app.id = 'app';
      app.innerHTML = '<input id="title" /><button id="publish">Publish</button>';
      document.body.appendChild(app);
      (app.querySelector('#title') as HTMLInputElement).focus();
    });
    afterEach(() => app.remove());

    it('makes the editor inert and focuses Close editor', () => {
      showLoadFailedNotice({ closeEditor: vi.fn(), retry: vi.fn() });
      expect(app.hasAttribute('inert')).toBe(true);
      expect(notice().closest('[inert]')).toBeNull();
      expect(document.activeElement).toBe(button('Close editor'));
    });

    it('gives the editor back when the warning is removed (Try again reloads into a working editor)', () => {
      showLoadFailedNotice({ closeEditor: vi.fn(), retry: vi.fn() });
      dismissSaveFailureNotice();
      expect(app.hasAttribute('inert')).toBe(false);
    });

    it('control: a save-failure notice leaves the editor usable and focus where it was', () => {
      showSaveFailureNotice('refused', { publish: vi.fn() });
      expect(app.hasAttribute('inert')).toBe(false);
      expect(document.activeElement?.id).toBe('title');
    });
  });
});
