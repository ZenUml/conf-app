import { describe, it, expect, vi } from 'vitest';
import { keepOnPage } from './pendingCommit';

// Owner invariant 2026-12-05: the custom-content write (with its retries) has
// already reached its final failure when this runs. Here the local draft is
// written synchronously and verified BEFORE view.submit, and nothing runs
// after view.submit: it can close the dialog and destroy the iframe.
describe('keepOnPage', () => {
  it('writes and verifies the draft, then submits the flagged macro last', async () => {
    const calls: string[] = [];
    const writeDraft = vi.fn(() => { calls.push('draft'); return true; });
    const submit = vi.fn(async (config: any) => { calls.push('submit'); expect(config.contentNotSaved).toBe('true'); });
    const request = vi.fn(() => { calls.push('request'); });
    const result = await keepOnPage({ draftKey: 'abcdef0123456789abcd', addedBy: 'acc-1', writeDraft, submit });
    expect(result).toBe('submitted');
    expect(calls).toEqual(['draft', 'submit']);
    expect(request).not.toHaveBeenCalled();
    const config = submit.mock.calls[0][0];
    expect(config).toMatchObject({ contentNotSaved: 'true', draftKey: 'abcdef0123456789abcd', addedBy: 'acc-1' });
    expect(typeof config.addedAt).toBe('string');
    expect(config).not.toHaveProperty('customContentId');
    expect(config).not.toHaveProperty('uuid');
    expect(writeDraft).toHaveBeenCalledWith('abcdef0123456789abcd');
  });

  it('never submits when the draft could not be kept', async () => {
    const submit = vi.fn();
    expect(await keepOnPage({ draftKey: 'abcdef0123456789abcd', writeDraft: () => false, submit })).toBe('draft-failed');
    expect(submit).not.toHaveBeenCalled();
  });

  it('reports a failed submit and keeps the editor open', async () => {
    const submit = vi.fn(async () => { throw new Error("this resource's view is not submittable"); });
    expect(await keepOnPage({ draftKey: 'abcdef0123456789abcd', writeDraft: () => true, submit })).toBe('submit-failed');
  });

  it('carries extra config such as the graph editor mode', async () => {
    const submit = vi.fn(async () => {});
    await keepOnPage({ draftKey: 'abcdef0123456789abcd', writeDraft: () => true, submit, extraConfig: { graphEditorMode: 'board' } });
    expect((submit.mock.calls[0] as any)[0].graphEditorMode).toBe('board');
  });
});
