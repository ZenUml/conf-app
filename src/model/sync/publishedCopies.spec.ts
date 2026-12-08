import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackBeforeCommit: vi.fn(async () => undefined) }));
import { trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent';
import { clearCopiesAfterPublish } from './publishedCopies';
import { readLocalCopy, writeLocalCopySync, type LocalCopy } from './localCopy';

const copy = (o: Partial<LocalCopy> = {}): LocalCopy => ({
  v: 1, operation: 'update', contentId: '42', baseVersion: 3, accountId: 'me', macroType: 'sequence', title: 'T',
  body: { code: 'x' }, keptAt: 1, attemptCount: 0, state: 'conflict', ...o,
});

describe('clearCopiesAfterPublish (review F3)', () => {
  beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); });

  it('clears the copy and records Synced (published) and the conflict resolved', async () => {
    writeLocalCopySync('c1', copy());
    expect(await clearCopiesAfterPublish({ cloudId: 'c1', accountId: 'me', contentId: '42', draftKey: undefined, macroType: 'sequence' })).toBe(1);
    expect(readLocalCopy('c1', { contentId: '42' }, 'me')).toBeNull();
    expect(trackBeforeCommit).toHaveBeenCalledWith('diagram_sync_succeeded', expect.objectContaining({ sync_outcome: 'published', from_sync_state: 'conflict' }));
    expect(trackBeforeCommit).toHaveBeenCalledWith('diagram_sync_conflict_resolved', expect.objectContaining({ conflict_resolution: 'published' }));
  });

  it('records nothing when there was no copy', async () => {
    await clearCopiesAfterPublish({ cloudId: 'c1', accountId: 'me', contentId: '42', draftKey: undefined, macroType: 'sequence' });
    expect(trackBeforeCommit).not.toHaveBeenCalled();
  });

  // #112: the caller submits right after; view.submit destroys the iframe, so
  // an event still in Mixpanel's batch queue (or still being enriched) is lost.
  it('clears at once but resolves only after the events are handed to the transport', async () => {
    writeLocalCopySync('c1', copy({ state: 'not_synced' }));
    let release!: () => void;
    (trackBeforeCommit as any).mockImplementationOnce(() => new Promise<void>((r) => { release = r; }));
    let resolved = false;
    const p = clearCopiesAfterPublish({ cloudId: 'c1', accountId: 'me', contentId: '42', draftKey: undefined, macroType: 'sequence' })
      .then(() => { resolved = true; });
    await new Promise((r) => setTimeout(r, 0));
    expect(readLocalCopy('c1', { contentId: '42' }, 'me')).toBeNull();
    expect(resolved).toBe(false);
    release();
    await p;
    expect(resolved).toBe(true);
  });
});
