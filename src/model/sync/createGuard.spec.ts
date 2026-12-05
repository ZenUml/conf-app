import { describe, expect, it, vi } from 'vitest';
import { guardCreateRetries, DraftKeyLookupFailedError, DraftKeyFoundDifferentError } from './createGuard';

const KEY = 'abcdef0123456789abcd';
const base = (o: any = {}) => ({
  isCreate: () => true,
  draftKey: () => KEY,
  pageId: () => '100',
  body: () => ({ code: 'mine', draftKey: KEY }),
  findByDraftKey: vi.fn(async () => ({ status: 'not_found' as const })),
  ...o,
});

// ADR-0013 5.5 + review items 6 and 10: look up by draftKey before EVERY
// create attempt, including the first; never create blind.
describe('guardCreateRetries', () => {
  it('looks up before the first create too, and creates when nothing carries the key', async () => {
    const save = vi.fn(async () => '1');
    const g = base();
    expect(await guardCreateRetries(save, g)()).toBe('1');
    expect(g.findByDraftKey).toHaveBeenCalledWith('100', KEY);
  });

  it('reuses content carrying the key when it is the same diagram (an earlier attempt landed)', async () => {
    const save = vi.fn(async () => '2');
    const g = base({ findByDraftKey: vi.fn(async () => ({ status: 'found', matchCount: 1, match: { id: '77', value: { code: 'mine', draftKey: KEY }, raw: {} } })) });
    expect(await guardCreateRetries(save, g)()).toBe('77');
    expect(save).not.toHaveBeenCalled();
  });

  it('never overwrites different content carrying the key: throws so Publish keeps a copy (conflict)', async () => {
    const save = vi.fn(async () => '2');
    const g = base({ findByDraftKey: vi.fn(async () => ({ status: 'found', matchCount: 1, match: { id: '77', value: { code: 'theirs', draftKey: KEY }, raw: {} } })) });
    await expect(guardCreateRetries(save, g)()).rejects.toBeInstanceOf(DraftKeyFoundDifferentError);
    expect(save).not.toHaveBeenCalled();
  });

  it('a failed lookup never creates blind: throws so Publish commits a local copy (item 10)', async () => {
    const save = vi.fn(async () => '3');
    const g = base({ findByDraftKey: vi.fn(async () => ({ status: 'failed', error: '503' })) });
    await expect(guardCreateRetries(save, g)()).rejects.toBeInstanceOf(DraftKeyLookupFailedError);
    expect(save).not.toHaveBeenCalled();
  });

  it('does not look up for an edit, or when there is no draftKey', async () => {
    const save = vi.fn(async () => '4');
    const edit = base({ isCreate: () => false });
    await guardCreateRetries(save, edit)();
    expect(edit.findByDraftKey).not.toHaveBeenCalled();
    const none = base({ draftKey: () => undefined });
    await guardCreateRetries(save, none)();
    expect(none.findByDraftKey).not.toHaveBeenCalled();
  });
});

describe('a failed pre-create lookup is transient', () => {
  it('is retried in the silent window like a 5xx', async () => {
    const { isTransientServerOrNetworkFailure } = await import('@/model/saveFailureDiagnosis');
    expect(isTransientServerOrNetworkFailure(new DraftKeyLookupFailedError('503'))).toBe(true);
  });
});
