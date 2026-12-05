import { describe, expect, it, vi } from 'vitest';
import { guardCreateRetries } from './createGuard';

const KEY = 'abcdef0123456789abcd';
const base = (o: any = {}) => ({
  isCreate: () => true,
  draftKey: () => KEY,
  pageId: () => '100',
  findByDraftKey: vi.fn(async () => ({ status: 'not_found' as const })),
  ...o,
});

describe('guardCreateRetries', () => {
  it('creates directly on the first attempt (no lookup)', async () => {
    const save = vi.fn(async () => '1');
    const g = base();
    expect(await guardCreateRetries(save, g)()).toBe('1');
    expect(g.findByDraftKey).not.toHaveBeenCalled();
  });

  it('reuses content an earlier attempt created when its answer was lost', async () => {
    const save = vi.fn(async () => '2');
    const g = base({ findByDraftKey: vi.fn(async () => ({ status: 'found', matchCount: 1, match: { id: '77', value: {}, raw: {} } })) });
    const guarded = guardCreateRetries(save, g);
    await guarded();
    expect(await guarded()).toBe('77');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('creates on a retry when nothing carries the draftKey yet, and never looks up for an edit', async () => {
    const save = vi.fn(async () => '3');
    const g = base();
    const guarded = guardCreateRetries(save, g);
    await guarded();
    expect(await guarded()).toBe('3');
    expect(g.findByDraftKey).toHaveBeenCalledWith('100', KEY);
    const edit = base({ isCreate: () => false });
    const ge = guardCreateRetries(save, edit);
    await ge(); await ge();
    expect(edit.findByDraftKey).not.toHaveBeenCalled();
  });
});
