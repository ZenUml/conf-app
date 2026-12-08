import { describe, expect, it, vi } from 'vitest';
import { findContentByDraftKey } from './draftKeyLookup';

const KEY = 'abcdef0123456789abcd';
const TYPES = ['ac:app:zenuml-content-sequence', 'ac:app:zenuml-content-graph'];

function child(id: string, body: any, createdAt = '2026-12-05T00:00:00Z', version = 1) {
  return { id, title: `t${id}`, version: { number: version, createdAt }, body: { raw: { value: JSON.stringify(body) } } };
}

describe('findContentByDraftKey (host page only)', () => {
  it('finds the content whose body carries the draftKey, on the host page only', async () => {
    const request = vi.fn(async (url: string) => {
      if (url.includes('zenuml-content-sequence')) {
        return { results: [child('1', { code: 'x' }), child('2', { code: 'y', draftKey: KEY })] };
      }
      return { results: [] };
    });
    const r = await findContentByDraftKey('100', KEY, { request, contentTypes: TYPES });
    expect(r).toMatchObject({ status: 'found', matchCount: 1, match: { id: '2' } });
    expect(request.mock.calls.every(([u]) => u.startsWith('/api/v2/pages/100/custom-content?'))).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('uses the newest of two matches (duplicates go to orphan cleanup)', async () => {
    const request = vi.fn(async (url: string) => url.includes('sequence')
      ? { results: [child('5', { draftKey: KEY }, '2026-12-05T01:00:00Z'), child('6', { draftKey: KEY }, '2026-12-05T02:00:00Z')] }
      : { results: [] });
    const r = await findContentByDraftKey('100', KEY, { request, contentTypes: TYPES });
    expect(r).toMatchObject({ status: 'found', matchCount: 2, match: { id: '6' } });
  });

  it('follows pagination', async () => {
    const request = vi.fn(async (url: string) => {
      if (!url.includes('sequence')) return { results: [] };
      if (url.includes('cursor=abc')) return { results: [child('9', { draftKey: KEY })] };
      return { results: [child('8', {})], _links: { next: '/wiki/api/v2/pages/100/custom-content?type=zenuml-content-sequence&cursor=abc' } };
    });
    const r = await findContentByDraftKey('100', KEY, { request, contentTypes: TYPES });
    expect(r).toMatchObject({ status: 'found', match: { id: '9' } });
    expect(request).toHaveBeenCalledWith('/api/v2/pages/100/custom-content?type=zenuml-content-sequence&cursor=abc');
  });

  it('searches a blog post host under /blogposts', async () => {
    const request = vi.fn(async () => ({ results: [] }));
    await findContentByDraftKey('7', KEY, { request, contentTypes: TYPES, hostCollection: 'blogposts' });
    expect(request.mock.calls[0][0]).toMatch(/^\/api\/v2\/blogposts\/7\/custom-content\?/);
  });

  it('reports not_found and failed distinctly', async () => {
    expect(await findContentByDraftKey('1', KEY, { request: async () => ({ results: [] }), contentTypes: TYPES }))
      .toEqual({ status: 'not_found' });
    expect((await findContentByDraftKey('1', KEY, { request: async () => ({ errors: [{ status: 403 }] }), contentTypes: TYPES })).status)
      .toBe('failed');
    expect((await findContentByDraftKey('1', KEY, { request: async () => { throw new Error('net'); }, contentTypes: TYPES })).status)
      .toBe('failed');
  });

  it('does not match a body that merely mentions the key in its code', async () => {
    const request = vi.fn(async (url: string) => url.includes('sequence')
      ? { results: [child('3', { code: `note ${KEY}` })] }
      : { results: [] });
    expect(await findContentByDraftKey('100', KEY, { request, contentTypes: TYPES })).toEqual({ status: 'not_found' });
  });
});

// Review item 7: reaching the page cap without an answer is "failed", never
// "not found" (that would hide content that exists, or create a duplicate).
describe('findContentByDraftKey page cap', () => {
  it('reports failed when pages remain after the cap', async () => {
    const request = vi.fn(async (url: string) => ({ results: [child('1', {})], _links: { next: `/wiki/api/v2/pages/100/custom-content?${url.includes('graph') ? 'type=g' : 'type=s'}&cursor=n${Math.random()}` } }));
    const r = await findContentByDraftKey('100', KEY, { request, contentTypes: TYPES, maxPages: 3 });
    expect(r.status).toBe('failed');
  });

  it('still answers found when the match appears before the cap', async () => {
    const request = vi.fn(async () => ({ results: [child('5', { draftKey: KEY })], _links: { next: '/wiki/api/v2/pages/100/custom-content?cursor=x' } }));
    const r = await findContentByDraftKey('100', KEY, { request, contentTypes: TYPES, maxPages: 2 });
    expect(r.status).toBe('found');
  });
});
