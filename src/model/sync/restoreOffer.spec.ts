import { beforeEach, describe, expect, it } from 'vitest';
import EventBus from '@/EventBus';
import { offerLocalCopyThroughRestoreBanner } from './restoreOffer';
import { readLocalCopy, writeLocalCopySync, type LocalCopy } from './localCopy';

const copy: LocalCopy = {
  v: 1, operation: 'update', contentId: '42', baseVersion: 3, accountId: 'me', macroType: 'sequence', title: 'Mine',
  body: { code: 'mine', diagramType: 'sequence' }, keptAt: 1, attemptCount: 0, state: 'conflict',
};
const slot = 'zenuml.draft.c1.edit:42';

describe('conflict offered through the restore banner', () => {
  beforeEach(() => localStorage.clear());

  it('puts the copy in the empty editor draft slot, with its base version (so the banner marks the conflict)', () => {
    expect(offerLocalCopyThroughRestoreBanner('edit:42', 'c1', copy)).toBe(true);
    expect(JSON.parse(localStorage.getItem(slot)!)).toMatchObject({ code: 'mine', title: 'Mine', baseVersion: 3, conflict: true });
  });

  // Review item 4: never overwrite what the author was typing.
  it('leaves an existing different typing draft alone and keeps the copy for later', () => {
    localStorage.setItem(slot, JSON.stringify({ code: 'typing in progress', title: '', savedAt: 5 }));
    writeLocalCopySync('c1', copy);
    expect(offerLocalCopyThroughRestoreBanner('edit:42', 'c1', copy)).toBe(false);
    expect(JSON.parse(localStorage.getItem(slot)!).code).toBe('typing in progress');
    expect(readLocalCopy('c1', { contentId: '42' }, 'me')).not.toBeNull();
  });

  it('Discard settles the conflict: the local copy (and its icon) clears', () => {
    writeLocalCopySync('c1', copy);
    offerLocalCopyThroughRestoreBanner('edit:42', 'c1', copy);
    EventBus.$emit('draft-discard', { scope: 'edit:other', draft: { code: '', title: '', savedAt: 0 } });
    expect(readLocalCopy('c1', { contentId: '42' }, 'me')).not.toBeNull();
    EventBus.$emit('draft-discard', { scope: 'edit:42', draft: { code: '', title: '', savedAt: 0 } });
    expect(readLocalCopy('c1', { contentId: '42' }, 'me')).toBeNull();
  });

  it('Restore keeps the local copy until a Publish succeeds (closing the editor loses nothing)', () => {
    writeLocalCopySync('c1', copy);
    offerLocalCopyThroughRestoreBanner('edit:42', 'c1', copy);
    EventBus.$emit('draft-restore', { scope: 'edit:42', draft: { code: 'mine', title: 'Mine', savedAt: 1 } });
    expect(readLocalCopy('c1', { contentId: '42' }, 'me')).not.toBeNull();
  });
});
