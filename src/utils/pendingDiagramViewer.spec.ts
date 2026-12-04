import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const forgeRequest = vi.fn();
vi.mock('@/utils/requestUtil', () => ({ forgeRequest: (...a: any[]) => forgeRequest(...a) }));
const readDraftSync = vi.fn();
vi.mock('@/utils/draftStore', () => ({
  primeCloudId: vi.fn(async () => 'cloud'),
  readDraftSync: (...a: any[]) => readDraftSync(...a),
}));

import { pendingPlaceholderCopy, mountPendingViewerIfFlagged, PENDING_AUTHOR_LINE } from './pendingDiagramViewer';

const ADDED_AT = '2026-12-05T01:02:03.000Z';
const DATE = new Date(ADDED_AT).toLocaleDateString();
const flagged = (extra: Record<string, string> = {}) => ({
  accountId: 'viewer-1',
  extension: { config: { contentNotSaved: 'true', draftKey: 'abcdef0123456789abcd', addedBy: 'author-1', addedAt: ADDED_AT, ...extra } },
});

// Owner 2026-12-05: the placeholder states facts only and offers no action.
describe('pendingPlaceholderCopy', () => {
  it('names who added it and when', () => {
    expect(pendingPlaceholderCopy({ addedAt: ADDED_AT, authorName: 'Alex Example', })).toEqual({
      title: 'Diagram not saved yet',
      body: `Added by Alex Example on ${DATE}. Its content was kept only in the browser where it was added.`,
    });
  });

  it('falls back to the date alone when the name is unknown', () => {
    expect(pendingPlaceholderCopy({ addedAt: ADDED_AT, authorName: null, }).body)
      .toBe(`Added on ${DATE}. Its content was kept only in the browser where it was added.`);
  });

  it('never suggests an action', () => {
    const c = pendingPlaceholderCopy({ addedAt: ADDED_AT, authorName: 'A' });
    expect(`${c.title} ${c.body}`).not.toMatch(/open|finish|contact|remove|support|permission/i);
  });
});

describe('mountPendingViewerIfFlagged', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    forgeRequest.mockReset();
    readDraftSync.mockReset();
  });
  afterEach(() => { document.body.innerHTML = ''; });

  it('does nothing for an ordinary macro', async () => {
    expect(await mountPendingViewerIfFlagged({ extension: { config: { customContentId: '1' } } }, 'pending:x')).toBeNull();
    expect(document.querySelector('[data-testid="pending-diagram"]')).toBeNull();
  });

  it('mounts the facts-only placeholder when the draft is not in this browser, without waiting for the name', async () => {
    readDraftSync.mockReturnValue(null);
    let resolveName: (v: any) => void = () => {};
    forgeRequest.mockReturnValue(new Promise((r) => { resolveName = r; }));
    const result = await mountPendingViewerIfFlagged(flagged(), 'pending:abcdef0123456789abcd');
    expect(result).toEqual({ handled: true });
    const card = document.querySelector('[data-testid="pending-diagram"]')!;
    expect(card.textContent).toContain('Diagram not saved yet');
    expect(card.textContent).toContain(`Added on ${DATE}.`);
    expect(card.querySelectorAll('button')).toHaveLength(0);
    resolveName({ displayName: 'Alex Example' });
    await vi.waitFor(() => expect(card.textContent).toContain(`Added by Alex Example on ${DATE}.`));
    expect(forgeRequest).toHaveBeenCalledWith('/wiki/rest/api/user?accountId=author-1');
  });

  it('shows the same placeholder to the author when the draft is not in this browser', async () => {
    readDraftSync.mockReturnValue(null);
    forgeRequest.mockResolvedValue({ displayName: 'Alex' });
    await mountPendingViewerIfFlagged({ ...flagged(), accountId: 'author-1' }, 'pending:abcdef0123456789abcd');
    await vi.waitFor(() => expect(document.querySelector('[data-testid="pending-diagram"]')!.textContent)
      .toContain(`Added by Alex on ${DATE}. Its content was kept only in the browser where it was added.`));
  });

  it('returns the draft and shows the author strip when the draft is in this browser', async () => {
    const draft = { code: 'A->B', title: 'T', savedAt: 1 };
    readDraftSync.mockReturnValue(draft);
    const onEditPage = vi.fn();
    const result = await mountPendingViewerIfFlagged({ ...flagged(), accountId: 'author-1' }, 'pending:abcdef0123456789abcd', { onEditPage });
    expect(result).toEqual({ draft });
    const strip = document.querySelector('[data-testid="pending-diagram-strip"]')!;
    expect(strip.textContent).toContain(PENDING_AUTHOR_LINE);
    const button = strip.querySelector('button')!;
    expect(button.textContent).toBe('Open and publish');
    button.click();
    expect(onEditPage).toHaveBeenCalledTimes(1);
  });

});
