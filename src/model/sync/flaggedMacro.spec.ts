import { beforeEach, describe, expect, it, vi } from 'vitest';
import { editorBlockForFlaggedLookup, resolveFlaggedMacro, resetFlaggedMacroResolution } from './flaggedMacro';

const KEY = 'abcdef0123456789abcd';
const types = () => ['ac:x:zenuml-content-sequence'];
const ctx = (config: any, extra: any = {}) => ({ extension: { config, content: { id: '100', type: 'page' }, ...extra } });

describe('resolveFlaggedMacro', () => {
  beforeEach(() => resetFlaggedMacroResolution());

  it('skips the lookup for a bound macro (content id present)', async () => {
    const request = vi.fn();
    const r = await resolveFlaggedMacro(ctx({ draftKey: KEY, customContentId: '5' }), { request, contentTypes: types });
    expect(r).toMatchObject({ flagged: false, lookup: 'skipped', draftKey: KEY });
    expect(request).not.toHaveBeenCalled();
  });

  it('finds a flagged macro by draftKey on the host page', async () => {
    const request = vi.fn(async () => ({ results: [{ id: '77', version: { number: 1 }, body: { raw: { value: JSON.stringify({ draftKey: KEY }) } } }] }));
    const r = await resolveFlaggedMacro(ctx({ draftKey: KEY }), { request, contentTypes: types });
    expect(r).toMatchObject({ flagged: true, lookup: 'found', foundId: '77' });
    expect(request.mock.calls[0][0]).toMatch(/^\/api\/v2\/pages\/100\/custom-content\?/);
  });

  it('reads a draftKey forwarded in the modal context (in-viewer Edit)', async () => {
    const request = vi.fn(async () => ({ results: [] }));
    const r = await resolveFlaggedMacro({ extension: { content: { id: '100' }, modal: { draftKey: KEY } } }, { request, contentTypes: types });
    expect(r).toMatchObject({ flagged: true, lookup: 'not_found' });
  });

  it('asks Confluence once per iframe', async () => {
    const request = vi.fn(async () => ({ results: [] }));
    await resolveFlaggedMacro(ctx({ draftKey: KEY }), { request, contentTypes: types });
    await resolveFlaggedMacro(ctx({ draftKey: KEY }), { request, contentTypes: types });
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('resolveFlaggedMacro: a failed lookup', () => {
  beforeEach(() => resetFlaggedMacroResolution());
  it('is retried once, and stays "failed" (never "not found") when Confluence keeps failing', async () => {
    const request = vi.fn(async () => ({ errors: [{ status: 503 }] }));
    const r = await resolveFlaggedMacro(ctx({ draftKey: KEY }), { request, contentTypes: types });
    expect(r.lookup).toBe('failed');
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('recovers when the retry succeeds', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({ errors: [{ status: 503 }] })
      .mockResolvedValueOnce({ results: [{ id: '77', version: { number: 1 }, body: { raw: { value: JSON.stringify({ draftKey: KEY }) } } }] });
    const r = await resolveFlaggedMacro(ctx({ draftKey: KEY }), { request, contentTypes: types });
    expect(r).toMatchObject({ lookup: 'found', foundId: '77' });
  });
});

describe('editorBlockForFlaggedLookup', () => {
  it.each([
    [{ flagged: true, lookup: 'failed' }, false, 'draft-key-lookup-failed'],
    [{ flagged: true, lookup: 'failed' }, true, null],
    [{ flagged: true, lookup: 'not_found' }, false, null],
    [{ flagged: false, lookup: 'skipped' }, false, null],
  ] as const)('%j, own copy %s -> %s', (r, hasCopy, expected) => {
    expect(editorBlockForFlaggedLookup(r as any, hasCopy)).toBe(expected);
  });
});
