import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearLocalCopy,
  isSyncDue,
  localCopyStorageKey,
  readLocalCopy,
  SYNC_INTERVAL_MS,
  writeLocalCopySync,
  type LocalCopy,
} from './localCopy';

const CLOUD = 'cloud-1';
const KEY = 'abcdef0123456789abcd';

function copy(overrides: Partial<LocalCopy> = {}): LocalCopy {
  return {
    v: 1,
    operation: 'create',
    draftKey: KEY,
    accountId: 'acc-author',
    pageId: '100',
    macroType: 'sequence',
    title: 'Checkout',
    body: { code: 'A->B: hi', diagramType: 'sequence', draftKey: KEY },
    keptAt: Date.parse('2026-12-05T00:00:00Z'),
    attemptCount: 0,
    state: 'not_synced',
    ...overrides,
  };
}

describe('local copy (ADR-0013 Kept locally)', () => {
  beforeEach(() => localStorage.clear());

  it('writes synchronously and proves the write by reading it back', () => {
    expect(writeLocalCopySync(CLOUD, copy())).toBe(true);
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'acc-author')?.body.code).toBe('A->B: hi');
  });

  it('keys a create by draftKey and an edit by content id, never the editor draft slot', () => {
    expect(localCopyStorageKey(CLOUD, { draftKey: KEY })).toBe(`zenuml.sync.${CLOUD}.dk:${KEY}`);
    expect(localCopyStorageKey(CLOUD, { contentId: '42' })).toBe(`zenuml.sync.${CLOUD}.cc:42`);
    writeLocalCopySync(CLOUD, copy({ operation: 'update', contentId: '42', baseVersion: 3 }));
    expect(readLocalCopy(CLOUD, { contentId: '42' }, 'acc-author')?.baseVersion).toBe(3);
  });

  it('reports a failed write (P3: the only case that may interrupt)', () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException('QuotaExceededError'); };
    try {
      expect(writeLocalCopySync(CLOUD, copy())).toBe(false);
    } finally {
      Storage.prototype.setItem = original;
    }
  });

  it('never shows one account the copy kept by another (P4)', () => {
    writeLocalCopySync(CLOUD, copy());
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'acc-other')).toBeNull();
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, undefined)).toBeNull();
    // and reading it as someone else does not delete it
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'acc-author')).not.toBeNull();
  });

  it('never expires an unsynced copy (P5), however old', () => {
    writeLocalCopySync(CLOUD, copy({ keptAt: Date.parse('2020-01-01T00:00:00Z') }));
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'acc-author')).not.toBeNull();
  });

  it('is removed only by an explicit clear', () => {
    writeLocalCopySync(CLOUD, copy());
    clearLocalCopy(CLOUD, { draftKey: KEY });
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'acc-author')).toBeNull();
  });

  it.each([
    [undefined, 0, true],
    [1_000, 1_000 + SYNC_INTERVAL_MS - 1, false],
    [1_000, 1_000 + SYNC_INTERVAL_MS, true],
  ])('sync due: last %s, now %s -> %s (at most once per 5 minutes)', (last, now, due) => {
    expect(isSyncDue({ lastAttemptAt: last }, now)).toBe(due);
  });
});
