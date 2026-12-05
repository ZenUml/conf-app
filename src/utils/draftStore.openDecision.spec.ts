import { beforeEach, describe, expect, it } from 'vitest';
import { decideDraftOnOpen, loadDraft, primeCloudId, onDraftWriteFailed, resetDraftWriteFailureNotice, saveDraft, saveDraftSync, setDraftBaseVersion, setLocalFirstDraftRules, DRAFT_MAX_AGE_MS } from './draftStore';

// ADR-0013 batch 1 (G2 / B3): a draft is no longer deleted just because it is
// older than the saved version. It records the version it was based on; a
// newer publish by someone else marks a conflict and the draft is kept and
// offered. Only a draft identical to the saved content is discarded.
describe('decideDraftOnOpen', () => {
  it.each([
    ['differs, newer than saved', { savedAt: 2_000 }, { differs: true, savedUpdatedAt: 1_000 }, { action: 'offer', conflict: false }],
    ['differs, OLDER than saved (was deleted before)', { savedAt: 1_000 }, { differs: true, savedUpdatedAt: 2_000 }, { action: 'offer', conflict: true }],
    ['same content', { savedAt: 2_000 }, { differs: false, savedUpdatedAt: 1_000 }, { action: 'discard', conflict: false }],
    ['someone published after the draft\'s base', { savedAt: 1_000, baseVersion: 3 }, { differs: true, currentVersion: 5 }, { action: 'offer', conflict: true }],
    ['same base version', { savedAt: 1_000, baseVersion: 5 }, { differs: true, currentVersion: 5 }, { action: 'offer', conflict: false }],
    // Review item 8: a draft from before release 3 has no base version; when it
    // is older than the saved version it is offered WITH the conflict mark.
    ['pre-release draft older than saved, no base', { savedAt: 1_000 }, { differs: true, savedUpdatedAt: 2_000 }, { action: 'offer', conflict: true }],
    ['a local copy offered as a conflict keeps the mark', { savedAt: 9_000, conflict: true }, { differs: true, savedUpdatedAt: 2_000 }, { action: 'offer', conflict: true }],
    ['pre-release draft newer than saved, no base', { savedAt: 3_000 }, { differs: true, savedUpdatedAt: 2_000 }, { action: 'offer', conflict: false }],
  ] as const)('%s', (_label, draft, opts, expected) => {
    expect(decideDraftOnOpen({ code: '', title: '', ...draft } as any, opts as any)).toEqual(expected);
  });
});

describe('draft base version', () => {
  beforeEach(() => { localStorage.clear(); setDraftBaseVersion(undefined); });

  it('stamps the base version onto every draft written', () => {
    setDraftBaseVersion(7);
    saveDraftSync('edit:1', 'c1', { code: 'x', title: '' });
    expect(JSON.parse(localStorage.getItem('zenuml.draft.c1.edit:1')!).baseVersion).toBe(7);
  });
});

describe('draft expiry (P5)', () => {
  beforeEach(() => localStorage.clear());

  // ADR-0013 batch 1 (B2 / G2 / F57×E3): the draft may be the only copy of
  // the work — a gated (paywall) author never reaches Publish — so age never
  // deletes it.
  it('never deletes a draft for its age, however old (local-first-sync-enabled ON)', async () => {
    setLocalFirstDraftRules(true);
    const key = `zenuml.draft.${await primeCloudId()}.edit:9`;
    localStorage.setItem(key, JSON.stringify({ code: 'x', title: '', savedAt: Date.now() - DRAFT_MAX_AGE_MS - 1 }));
    expect((await loadDraft('edit:9'))?.code).toBe('x');
    expect(localStorage.getItem(key)).not.toBeNull();
  });
});

describe('draft write failure (G1)', () => {
  beforeEach(() => { localStorage.clear(); resetDraftWriteFailureNotice(); });

  it('reports a failed keystroke draft write once per editor session', async () => {
    const seen: number[] = [];
    onDraftWriteFailed(() => seen.push(1));
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException('quota'); };
    try {
      await saveDraft('edit:1', { code: 'a', title: '' });
      await saveDraft('edit:1', { code: 'b', title: '' });
    } finally {
      Storage.prototype.setItem = original;
    }
    expect(seen).toEqual([1]);
  });
});
