import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../architecture-tokens/service', () => ({
  relatedDiagrams: vi.fn(async () => ({ indexedAt: 't', contentVersion: 1, participants: [] })),
  confluencePageResolver: vi.fn(() => async () => []),
  confluenceContentResolver: vi.fn(() => async () => new Map()),
}));

import { onRequest } from './related';
import {
  confluenceContentResolver,
  confluencePageResolver,
  relatedDiagrams,
} from '../../architecture-tokens/service';

const ctx = (url: string, extra: Partial<any> = {}) => ({
  request: new Request(url, { method: extra.method ?? 'GET', headers: { 'x-forge-oauth-user': 'tok' } }),
  env: { DB: {} },
  data: { forgeContext: { cloudId: 'cid', apiBaseUrl: 'https://api.atlassian.com/ex/confluence/cid' } },
} as any);

describe('GET /api/architecture-tokens/related', () => {
  // Call history from one test must not satisfy or break another's assertions.
  beforeEach(() => vi.clearAllMocks());

  it('scopes by the authenticated cloudId and resolves pages as the user', async () => {
    const res = await onRequest(ctx('https://x/api/architecture-tokens/related?customContentId=42'));
    expect(res.status).toBe(200);
    expect(relatedDiagrams).toHaveBeenCalledWith(
      {}, 'cid', '42', expect.any(Function), expect.any(Function), undefined,
      { heal: expect.any(Function) },
    );
    expect(confluencePageResolver).toHaveBeenCalledWith('https://api.atlassian.com/ex/confluence/cid', 'tok');
    expect(confluenceContentResolver).toHaveBeenCalledWith('https://api.atlassian.com/ex/confluence/cid', 'tok');
    expect(await res.json()).toEqual({ indexedAt: 't', contentVersion: 1, participants: [] });
  });

  it('passes the reader\'s page through so the nearest position survives the slice', async () => {
    await onRequest(ctx('https://x/api/architecture-tokens/related?customContentId=42&pageId=77'));
    expect(relatedDiagrams).toHaveBeenCalledWith(
      {}, 'cid', '42', expect.any(Function), expect.any(Function), '77',
      { heal: expect.any(Function) },
    );
  });

  it('ignores a non-numeric pageId rather than failing the lookup', async () => {
    await onRequest(ctx('https://x/api/architecture-tokens/related?customContentId=42&pageId=abc'));
    expect(relatedDiagrams).toHaveBeenCalledWith(
      {}, 'cid', '42', expect.any(Function), expect.any(Function), undefined,
      { heal: expect.any(Function) },
    );
  });

  it('rejects a non-numeric id', async () => {
    const res = await onRequest(ctx('https://x/api/architecture-tokens/related?customContentId=abc'));
    expect(res.status).toBe(400);
  });

  it('405 on POST', async () => {
    const res = await onRequest(ctx('https://x/api/architecture-tokens/related?customContentId=1', { method: 'POST' }));
    expect(res.status).toBe(405);
  });

  it('missing forge context → 401', async () => {
    const c = ctx('https://x/api/architecture-tokens/related?customContentId=1');
    c.data = {};
    expect((await onRequest(c)).status).toBe(401);
  });

  it('valid context and system token but no user token → 403 no_user_credential', async () => {
    const c = ctx('https://x/api/architecture-tokens/related?customContentId=1');
    c.request = new Request('https://x/api/architecture-tokens/related?customContentId=1', {
      headers: { 'x-forge-oauth-system': 'sys' },
    });
    const callsBefore = (relatedDiagrams as any).mock.calls.length;
    const res = await onRequest(c);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'no_user_credential' });
    // No lookup, and so no read-path index write, runs for a viewer without a user token.
    expect((relatedDiagrams as any).mock.calls.length).toBe(callsBefore);
  });

  it('service throw → 200 with error_kind, never 500', async () => {
    (relatedDiagrams as any).mockRejectedValueOnce(new Error('d1 down'));
    const res = await onRequest(ctx('https://x/api/architecture-tokens/related?customContentId=1'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ indexedAt: null, contentVersion: null, participants: [], error_kind: 'lookup_failed' });
  });

  it('a stale lookup reaches the viewer with its reason, both versions and the index source', async () => {
    const stale = {
      indexedAt: 't',
      contentVersion: 3,
      participants: [],
      error_kind: 'stale_index',
      stale_reason: 'version_mismatch',
      live_version: 4,
      index_source: 'save',
    };
    (relatedDiagrams as any).mockResolvedValueOnce(stale);
    const res = await onRequest(ctx('https://x/api/architecture-tokens/related?customContentId=1'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(stale);
  });
});
