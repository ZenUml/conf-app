import { beforeEach, describe, expect, it } from 'vitest';
import EventBus from '@/EventBus';
import { offerLocalCopyThroughRestoreBanner } from './restoreOffer';
import { readLocalCopy, writeLocalCopySync, type LocalCopy } from './localCopy';

const copy: LocalCopy = {
  v: 1, operation: 'update', contentId: '42', baseVersion: 3, accountId: 'me', macroType: 'sequence', title: 'Mine',
  body: { code: 'mine', diagramType: 'sequence' }, keptAt: 1, attemptCount: 0, state: 'conflict',
};

describe('conflict offered through the restore banner', () => {
  beforeEach(() => localStorage.clear());

  it('puts the copy in the editor draft slot', () => {
    offerLocalCopyThroughRestoreBanner('edit:42', 'c1', copy);
    expect(JSON.parse(localStorage.getItem('zenuml.draft.c1.edit:42')!)).toMatchObject({ code: 'mine', title: 'Mine' });
  });

  it.each(['draft-discard', 'draft-restore'])('%s settles the conflict: the local copy (and its icon) clears', (event) => {
    writeLocalCopySync('c1', copy);
    offerLocalCopyThroughRestoreBanner('edit:42', 'c1', copy);
    EventBus.$emit(event, { scope: 'edit:other' });
    expect(readLocalCopy('c1', { contentId: '42' }, 'me')).not.toBeNull();
    EventBus.$emit(event, { scope: 'edit:42' });
    expect(readLocalCopy('c1', { contentId: '42' }, 'me')).toBeNull();
  });
});
