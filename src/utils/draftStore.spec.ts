import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@forge/bridge', () => ({
  view: {
    getContext: vi.fn(async () => ({
      cloudId: 'cloud-A',
      extension: { config: { updatedAt: '2026-08-18T02:33:07.199Z' }, content: { id: 'page-7' } },
    })),
  },
}));

import {
  saveDraft,
  loadDraft,
  clearDraft,
  saveDraftSync,
  primeCloudId,
  getCachedCloudId,
  getCachedSavedVersionUpdatedAt,
  makeDebouncedDraftSaver,
  newDraftScope,
  draftContentSignature,
  flushDraftForSaveFailure,
  setLocalFirstDraftRules,
} from './draftStore';

beforeEach(() => {
  localStorage.clear();
  setLocalFirstDraftRules(false);
  // Reset the module-level cloudId cache by re-importing — we can't reset
  // the closure, but priming again simulates a fresh editor mount.
});

describe('draftStore', () => {
  it('saveDraft + loadDraft round-trips with cloudId namespacing', async () => {
    await saveDraft('new:sequence', { code: 'A->B: hi', title: 'My Diagram' });
    const got = await loadDraft('new:sequence');
    expect(got?.code).toBe('A->B: hi');
    expect(got?.title).toBe('My Diagram');
    expect(typeof got?.savedAt).toBe('number');

    // Storage key should include cloudId.
    const keys = Object.keys(localStorage);
    expect(keys.some(k => k === 'zenuml.draft.cloud-A.new:sequence')).toBe(true);
  });

  it('loadDraft returns null when no draft exists', async () => {
    const got = await loadDraft('new:sequence');
    expect(got).toBeNull();
  });

  // ADR-0013 batch 1 (B2 / P5): age no longer deletes a draft — it may be
  // the only copy of the work (a gated author never reaches Publish).
  it('keeps a draft older than 30 days (local-first-sync-enabled ON)', async () => {
    setLocalFirstDraftRules(true);
    const key = 'zenuml.draft.cloud-A.new:sequence';
    localStorage.setItem(key, JSON.stringify({
      code: 'month-old work',
      title: 'Old draft',
      savedAt: Date.now() - (31 * 24 * 60 * 60 * 1000),
    }));

    expect((await loadDraft('new:sequence'))?.code).toBe('month-old work');
    expect(localStorage.getItem(key)).not.toBeNull();
  });

  // Flag OFF = release 2 (division decision 2026-12-05): the assertion #1434 replaced.
  it('expires drafts after 30 days instead of surprising a later editing session (flag OFF)', async () => {
    const key = 'zenuml.draft.cloud-A.new:sequence';
    localStorage.setItem(key, JSON.stringify({
      code: 'month-old work',
      title: 'Old draft',
      savedAt: Date.now() - (31 * 24 * 60 * 60 * 1000),
    }));

    expect(await loadDraft('new:sequence')).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('clearDraft removes the entry', async () => {
    await saveDraft('edit:42', { code: 'x', title: 't' });
    expect(await loadDraft('edit:42')).not.toBeNull();
    await clearDraft('edit:42');
    expect(await loadDraft('edit:42')).toBeNull();
  });

  it('saveDraftSync writes synchronously after primeCloudId', async () => {
    const cloudId = await primeCloudId();
    expect(getCachedCloudId()).toBe(cloudId);
    saveDraftSync('new:graph', cloudId, { code: '<mxgraph/>', title: '' });
    const got = await loadDraft('new:graph');
    expect(got?.code).toBe('<mxgraph/>');
  });

  it('caches the saved-version timestamp from the Forge macro context', async () => {
    await primeCloudId();
    expect(getCachedSavedVersionUpdatedAt()).toBe('2026-08-18T02:33:07.199Z');
  });

  it('scopes a new-macro draft to the page from the Forge context', async () => {
    await primeCloudId();
    expect(newDraftScope('diagram')).toBe('new:diagram:page:page-7');
  });

  it('draftContentSignature ignores the title and trailing whitespace', () => {
    expect(draftContentSignature({ code: 'A.m()\n', buffers: { mermaid: 'x \n' } }))
      .toBe(draftContentSignature({ code: 'A.m()', buffers: { mermaid: 'x' } }));
    expect(draftContentSignature({ code: 'A.m()' })).not.toBe(draftContentSignature({ code: 'A.n()' }));
  });

  describe('makeDebouncedDraftSaver', () => {
    afterEach(() => vi.useRealTimers());

    it('debounces multiple saves into the latest one', async () => {
      vi.useFakeTimers();
      const { save } = makeDebouncedDraftSaver('edit:7', 200);
      save({ code: 'one', title: '' });
      save({ code: 'two', title: '' });
      save({ code: 'three', title: '' });

      // Nothing written yet.
      expect(localStorage.getItem('zenuml.draft.cloud-A.edit:7')).toBeNull();

      vi.advanceTimersByTime(200);
      // Allow microtasks to settle (saveDraft awaits getCloudId).
      await vi.runAllTimersAsync();

      const got = await loadDraft('edit:7');
      expect(got?.code).toBe('three');
    });

    it('flush() writes immediately without waiting for the timer', async () => {
      const { save, flush } = makeDebouncedDraftSaver('edit:8', 5_000);
      save({ code: 'pending', title: '' });
      flush();
      // saveDraft is async (awaits getCloudId) so we wait a tick.
      await Promise.resolve();
      await Promise.resolve();
      const got = await loadDraft('edit:8');
      expect(got?.code).toBe('pending');
    });

    it('cancel() drops the pending write', async () => {
      vi.useFakeTimers();
      const { save, cancel } = makeDebouncedDraftSaver('edit:9', 200);
      save({ code: 'will-be-dropped', title: '' });
      cancel();
      vi.advanceTimersByTime(500);
      await vi.runAllTimersAsync();
      expect(await loadDraft('edit:9')).toBeNull();
    });
  });
});

// The transient save-failure message may only say "kept as a draft" after the
// draft provably sits where the next editor mount reads it.
describe('flushDraftForSaveFailure', () => {
  it('writes the draft synchronously, reads it back and reports it restorable', async () => {
    await primeCloudId();
    const kept = flushDraftForSaveFailure('new:diagram:page:page-7', { code: 'A->B: kept', title: 'T' });
    expect(kept).toBe(true);
    const got = await loadDraft('new:diagram:page:page-7');
    expect(got?.code).toBe('A->B: kept');
    expect(got?.title).toBe('T');
  });

  it('reports false when localStorage refuses the write', async () => {
    await primeCloudId();
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceeded'); });
    try {
      expect(flushDraftForSaveFailure('edit:42', { code: 'x', title: '' })).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('reports false for the site-wide new-macro scope, which no editor mount restores', async () => {
    await primeCloudId();
    expect(flushDraftForSaveFailure('new:diagram', { code: 'x', title: '' })).toBe(false);
  });

  it('reports false with no cached cloudId and no scope', () => {
    expect(flushDraftForSaveFailure('', { code: 'x', title: '' })).toBe(false);
  });
});
