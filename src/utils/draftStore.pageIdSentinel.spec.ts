import { describe, it, expect, vi, beforeEach } from 'vitest';

// conf-app#523: an unpublished page can report its content id as the sentinel
// "0". Keyed as `new:<kind>:page:0`, every such page on the site would share
// one draft slot and a Restore could offer another page's diagram. The
// sentinel must count as "no page", like ApWrapper2.createCustomContentV2's
// isUsablePageId check.
vi.mock('@forge/bridge', () => ({
  view: {
    getContext: vi.fn(async () => ({ cloudId: 'cloud-Z', extension: { content: { id: '0' } } })),
  },
}));

import { primeCloudId, newDraftScope, flushDraftForSaveFailure } from './draftStore';

describe('draftStore with the page-id sentinel "0"', () => {
  beforeEach(() => localStorage.clear());

  it('does not key new-diagram drafts by page 0', async () => {
    await primeCloudId();
    expect(newDraftScope('diagram')).toBe('new:diagram');
    expect(newDraftScope('graph')).toBe('new:graph');
  });

  it('therefore never promises a restore there', async () => {
    await primeCloudId();
    expect(flushDraftForSaveFailure(newDraftScope('diagram'), { code: 'x', title: '' })).toBe(false);
  });
});
