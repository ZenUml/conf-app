import { beforeEach, describe, expect, it } from 'vitest';
import { seedEditorDocFromLocalCopy } from './editorSeed';
import { writeLocalCopySync, type LocalCopy } from './localCopy';

const context = { cloudId: 'c1', accountId: 'me' };
const copy = (o: Partial<LocalCopy> = {}): LocalCopy => ({
  v: 1, operation: 'update', contentId: '42', baseVersion: 3, accountId: 'me', macroType: 'sequence', title: 'Mine',
  body: { code: 'mine', diagramType: 'sequence', id: '999' }, keptAt: 1, attemptCount: 0, state: 'not_synced', ...o,
});
const doc = { id: '42', code: 'theirs', title: 'Old', source: 'custom-content' };

describe('seedEditorDocFromLocalCopy', () => {
  beforeEach(() => localStorage.clear());

  it('opens on the author\'s unsynced edit when nobody published meanwhile', () => {
    writeLocalCopySync('c1', copy());
    const r = seedEditorDocFromLocalCopy({ context, doc, contentId: '42', draftKey: null, loadedVersion: 3 });
    expect(r.seeded).toBe('auto');
    expect(r.doc).toMatchObject({ id: '42', code: 'mine', title: 'Mine', source: 'custom-content' });
  });

  it('never overwrites a newer version: conflict, doc untouched', () => {
    writeLocalCopySync('c1', copy());
    const r = seedEditorDocFromLocalCopy({ context, doc, contentId: '42', draftKey: null, loadedVersion: 5 });
    expect(r.seeded).toBe('conflict');
    expect(r.doc).toBe(doc);
  });

  it('ignores another account\'s copy', () => {
    writeLocalCopySync('c1', copy({ accountId: 'other' }));
    expect(seedEditorDocFromLocalCopy({ context, doc, contentId: '42', draftKey: null, loadedVersion: 3 }).seeded).toBeNull();
  });
});

describe('seedEditorDocFromLocalCopy: flagged macro found by draftKey', () => {
  const KEY = 'abcdef0123456789abcd';
  const created = (body: any): LocalCopy => ({
    v: 1, operation: 'create', draftKey: KEY, accountId: 'me', macroType: 'sequence', title: 'T',
    body, keptAt: 1, attemptCount: 0, state: 'not_synced',
  });
  beforeEach(() => localStorage.clear());

  it('clears the kept create when the found content is the same', () => {
    writeLocalCopySync('c1', created({ code: 'same', draftKey: KEY }));
    const r = seedEditorDocFromLocalCopy({ context, doc: { id: '9', code: 'same', draftKey: KEY }, contentId: '9', draftKey: KEY, loadedVersion: 1 });
    expect(r.seeded).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('offers a different kept create as a conflict', () => {
    writeLocalCopySync('c1', created({ code: 'mine', draftKey: KEY }));
    const r = seedEditorDocFromLocalCopy({ context, doc: { id: '9', code: 'theirs', draftKey: KEY }, contentId: '9', draftKey: KEY, loadedVersion: 2 });
    expect(r.seeded).toBe('conflict');
  });
});
