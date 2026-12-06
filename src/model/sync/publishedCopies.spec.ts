import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }));
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { clearCopiesAfterPublish } from './publishedCopies';
import { readLocalCopy, writeLocalCopySync, type LocalCopy } from './localCopy';

const copy = (o: Partial<LocalCopy> = {}): LocalCopy => ({
  v: 1, operation: 'update', contentId: '42', baseVersion: 3, accountId: 'me', macroType: 'sequence', title: 'T',
  body: { code: 'x' }, keptAt: 1, attemptCount: 0, state: 'conflict', ...o,
});

describe('clearCopiesAfterPublish (review F3)', () => {
  beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); });

  it('clears the copy and records Synced (published) and the conflict resolved', () => {
    writeLocalCopySync('c1', copy());
    expect(clearCopiesAfterPublish({ cloudId: 'c1', accountId: 'me', contentId: '42', draftKey: undefined, macroType: 'sequence' })).toBe(1);
    expect(readLocalCopy('c1', { contentId: '42' }, 'me')).toBeNull();
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('diagram_sync_succeeded', expect.objectContaining({ sync_outcome: 'published', from_sync_state: 'conflict' }));
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('diagram_sync_conflict_resolved', expect.objectContaining({ conflict_resolution: 'published' }));
  });

  it('records nothing when there was no copy', () => {
    clearCopiesAfterPublish({ cloudId: 'c1', accountId: 'me', contentId: '42', draftKey: undefined, macroType: 'sequence' });
    expect(trackAnalyticsEvent).not.toHaveBeenCalled();
  });
});
