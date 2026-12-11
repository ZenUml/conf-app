import { beforeEach, describe, expect, it, vi } from 'vitest';
import { claimCsatReturn, csatFollowupTransport } from './csatFollowupTransport';
import { callRemote } from '@/utils/requestUtil';

vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: { cloudId: 'csat-cloud', accountId: 'csat-viewer' } },
}));
vi.mock('@/utils/requestUtil', () => ({ callRemote: vi.fn() }));

const remote = vi.mocked(callRemote);
const endpoint = '/api/csat-followup';
const candidate = { reference: 'CSF-0123456789AB', product: 'lite' };

describe('return CSAT transport', () => {
  beforeEach(() => {
    remote.mockReset();
    sessionStorage.clear();
  });

  it('expires an unanswered claim on the next mount in the same tab', async () => {
    remote.mockResolvedValueOnce({ pending: true }).mockResolvedValueOnce({ followup: candidate });
    expect(await claimCsatReturn()).toEqual(candidate);

    remote.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ pending: false });
    expect(await claimCsatReturn()).toBeNull();
    expect(remote.mock.calls.slice(2)).toEqual([
      [endpoint, 'PATCH', { reference: candidate.reference, stage: 'return', action: 'expire' }],
      [endpoint, 'GET'],
    ]);
  });

  it('clears the claim after a successful answer', async () => {
    remote.mockResolvedValueOnce({ pending: true }).mockResolvedValueOnce({ followup: candidate });
    await claimCsatReturn();

    remote.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ pending: false });
    await csatFollowupTransport.answer(candidate.reference, 'return', { action: 'decline' });
    expect(await claimCsatReturn()).toBeNull();
    expect(remote.mock.calls.slice(2)).toEqual([
      [endpoint, 'PATCH', { reference: candidate.reference, stage: 'return', action: 'decline' }],
      [endpoint, 'GET'],
    ]);
  });
});
