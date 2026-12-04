import { describe, it, expect, vi, beforeEach } from 'vitest';

// A flagged (option D) macro opened in the editor or the viewer keys its
// local draft by the macro's draftKey, so the right draft comes back whatever
// page or position it sits on.
vi.mock('@forge/bridge', () => ({
  view: {
    getContext: vi.fn(async () => ({
      cloudId: 'cloud-P',
      extension: { content: { id: '555' }, config: { contentNotSaved: 'true', draftKey: 'abcdef0123456789abcd' } },
    })),
  },
}));

import { primeCloudId, newDraftScope, flushDraftForSaveFailure, readDraftSync } from './draftStore';

describe('draftStore for a flagged macro', () => {
  beforeEach(() => localStorage.clear());

  it('scopes new-diagram drafts by the draftKey instead of the page', async () => {
    await primeCloudId();
    expect(newDraftScope('diagram')).toBe('pending:abcdef0123456789abcd');
    expect(newDraftScope('graph')).toBe('pending:abcdef0123456789abcd');
  });

  it('treats the pending scope as restorable and reads it back synchronously', async () => {
    await primeCloudId();
    expect(flushDraftForSaveFailure('pending:abcdef0123456789abcd', { code: 'A->B', title: 'T' })).toBe(true);
    expect(readDraftSync('pending:abcdef0123456789abcd')?.code).toBe('A->B');
    expect(readDraftSync('pending:missing00000000000000')).toBeNull();
  });
});
