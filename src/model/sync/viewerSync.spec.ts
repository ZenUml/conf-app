import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runViewerSync } from './viewerSync';
import { writeLocalCopySync, readLocalCopy, type LocalCopy } from './localCopy';
import { syncStatus, setSyncStatus } from './syncStatus';

const KEY = 'abcdef0123456789abcd';
const context = { cloudId: 'c1', accountId: 'me', extension: { content: { id: '100', type: 'page' } } };

function copy(o: Partial<LocalCopy> = {}): LocalCopy {
  return {
    v: 1, operation: 'create', draftKey: KEY, accountId: 'me', pageId: '100', macroType: 'sequence', title: 'T',
    body: { code: 'A->B', diagramType: 'sequence', draftKey: KEY }, keptAt: 1, attemptCount: 0, state: 'not_synced', ...o,
  };
}

function api(o: any = {}) {
  return {
    request: vi.fn(async () => ({ results: [] })),
    getMacroContentTypes: () => ['ac:x:zenuml-content-sequence'],
    createCustomContentV2: vi.fn(async () => ({ id: '901' })),
    getCustomContentRawById: vi.fn(async () => ({ id: '42', version: { number: 3 }, type: 't', pageId: '100' })),
    putCustomContentAtVersion: vi.fn(async () => ({ id: '42' })),
    diagnoseCreateNotFound: vi.fn(async () => ({ probe_status: 'page_unreachable' })),
    ...o,
  };
}

describe('runViewerSync', () => {
  beforeEach(() => { localStorage.clear(); setSyncStatus(null, null); });

  it('shows nothing and does nothing without this account\'s local copy (P4)', async () => {
    writeLocalCopySync('c1', copy({ accountId: 'someone-else' }));
    const a = api();
    expect(await runViewerSync({ context, apWrapper: a as any, target: { draftKey: KEY }, track: vi.fn() })).toBeNull();
    expect(syncStatus.state).toBeNull();
    expect(a.request).not.toHaveBeenCalled();
  });

  it('creates with the draftKey in the body, clears the copy and the icon', async () => {
    writeLocalCopySync('c1', copy());
    const a = api();
    const onCreated = vi.fn();
    const r = await runViewerSync({ context, apWrapper: a as any, target: { draftKey: KEY }, track: vi.fn(), onCreated });
    expect(r?.state).toBe('synced');
    expect(a.createCustomContentV2).toHaveBeenCalledWith(expect.objectContaining({ draftKey: KEY, title: 'T' }));
    expect(onCreated).toHaveBeenCalledWith('901', expect.anything());
    expect(syncStatus.state).toBeNull();
    expect(readLocalCopy('c1', { draftKey: KEY }, 'me')).toBeNull();
  });

  it('marks Failed only on a proven missing create permission (E1)', async () => {
    writeLocalCopySync('c1', copy());
    const err = Object.assign(new Error('x'), { status: 404, errorShape: 'bare_not_found' });
    const a = api({
      createCustomContentV2: vi.fn(async () => { throw err; }),
      diagnoseCreateNotFound: vi.fn(async () => ({ probe_status: 'ok', can_create_cc_type: false })),
    });
    await runViewerSync({ context, apWrapper: a as any, target: { draftKey: KEY }, track: vi.fn() });
    expect(syncStatus.state).toBe('failed');
  });

  it('PUTs an edit at the next version of the same content', async () => {
    writeLocalCopySync('c1', copy({ operation: 'update', contentId: '42', baseVersion: 3, draftKey: undefined }));
    const a = api();
    const r = await runViewerSync({ context, apWrapper: a as any, target: { contentId: '42' }, track: vi.fn() });
    expect(r?.outcome).toBe('updated');
    expect(a.putCustomContentAtVersion).toHaveBeenCalledWith(expect.objectContaining({ id: '42' }), expect.objectContaining({ code: 'A->B' }), 4);
  });

  it('keeps Not synced yet when the content cannot be read', async () => {
    writeLocalCopySync('c1', copy({ operation: 'update', contentId: '42', baseVersion: 3, draftKey: undefined }));
    const a = api({ getCustomContentRawById: vi.fn(async () => ({ errors: [{ status: 503 }] })) });
    await runViewerSync({ context, apWrapper: a as any, target: { contentId: '42' }, track: vi.fn() });
    expect(syncStatus).toMatchObject({ state: 'not_synced', operation: 'update' });
  });

  it('looks up and creates under the page the macro is viewed on, not the editor\'s sentinel "0"', async () => {
    writeLocalCopySync('c1', copy({ pageId: '0' }));
    const a = api();
    await runViewerSync({ context, apWrapper: a as any, target: { draftKey: KEY }, track: vi.fn() });
    expect(a.request.mock.calls[0][0]).toMatch(/^\/api\/v2\/pages\/100\/custom-content\?/);
  });

  it('tells the viewer once an edit was PUT, so it can show the new version', async () => {
    writeLocalCopySync('c1', copy({ operation: 'update', contentId: '42', baseVersion: 3, draftKey: undefined }));
    const onSynced = vi.fn();
    await runViewerSync({ context, apWrapper: api() as any, target: { contentId: '42' }, track: vi.fn(), onSynced });
    expect(onSynced).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'updated' }));
  });
});

// Review item 6: two iframes of the same macro in one browser (a pasted copy,
// a view tab plus an editor tab) must not both create.
describe('runViewerSync: one attempt at a time across tabs', () => {
  beforeEach(() => { localStorage.clear(); setSyncStatus(null, null); });

  it('two concurrent syncs of the same copy create once (localStorage lock fallback)', async () => {
    writeLocalCopySync('c1', copy());
    let release!: (v: any) => void;
    const a = api({ createCustomContentV2: vi.fn(() => new Promise((r) => { release = r; })) });
    const first = runViewerSync({ context, apWrapper: a as any, target: { draftKey: KEY }, track: vi.fn() });
    await new Promise((r) => setTimeout(r, 0));
    const second = await runViewerSync({ context, apWrapper: a as any, target: { draftKey: KEY }, track: vi.fn() });
    release({ id: '901' });
    await first;
    expect(a.createCustomContentV2).toHaveBeenCalledTimes(1);
    expect(second?.outcome).toMatch(/locked|throttled/);
  });

  it('uses navigator.locks when available', async () => {
    writeLocalCopySync('c1', copy());
    const held = new Set<string>();
    const request = vi.fn(async (name: string, opts: any, cb: any) => {
      if (held.has(name)) return cb(null);
      held.add(name);
      try { return await cb({ name }); } finally { held.delete(name); }
    });
    (globalThis.navigator as any).locks = { request };
    try {
      const a = api();
      await runViewerSync({ context, apWrapper: a as any, target: { draftKey: KEY }, track: vi.fn() });
      expect(request).toHaveBeenCalledWith(`zenuml-sync:c1.dk:${KEY}`, { ifAvailable: true }, expect.any(Function));
    } finally {
      delete (globalThis.navigator as any).locks;
    }
  });
});

describe('withSyncLock fallback', () => {
  it('falls back to the storage lock when navigator.locks.request rejects', async () => {
    const { withSyncLock } = await import('./syncLock');
    (globalThis.navigator as any).locks = { request: vi.fn(async () => { throw new DOMException('SecurityError'); }) };
    try {
      expect(await withSyncLock('n', async () => 'ran')).toBe('ran');
    } finally {
      delete (globalThis.navigator as any).locks;
    }
  });
});

describe('runViewerSync: no page edit permission (#1604)', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); setSyncStatus(null, null); });

  it('a cached "no" for the page blocks the copy with no request, and the status carries the source to copy', async () => {
    const { canEditPageCached } = await import('@/features/titleDraft/canEdit');
    await canEditPageCached('100', 'me', { ask: async () => 'no' });
    writeLocalCopySync('c1', copy({ operation: 'update', contentId: '42', baseVersion: 3, draftKey: undefined, lastAttemptAt: 0 }));
    const a = api();
    const r = await runViewerSync({ context, apWrapper: a as any, target: { contentId: '42' }, track: vi.fn() });
    expect(r?.state).toBe('no_edit_permission');
    expect(syncStatus).toMatchObject({ state: 'no_edit_permission', source: 'A->B' });
    expect(a.request).not.toHaveBeenCalled();
    expect(a.getCustomContentRawById).not.toHaveBeenCalled();
    expect(a.putCustomContentAtVersion).not.toHaveBeenCalled();
    expect(readLocalCopy('c1', { contentId: '42' }, 'me')).toMatchObject({ state: 'no_edit_permission' });
  });

  it('a write refused by the gate keeps the copy and shows no_edit_permission, not "will retry"', async () => {
    const { NoPageEditPermissionError } = await import('@/features/titleDraft/canEdit');
    writeLocalCopySync('c1', copy({ operation: 'update', contentId: '42', baseVersion: 3, draftKey: undefined }));
    const a = api({ putCustomContentAtVersion: vi.fn(async () => { throw new NoPageEditPermissionError(); }) });
    await runViewerSync({ context, apWrapper: a as any, target: { contentId: '42' }, track: vi.fn() });
    expect(syncStatus.state).toBe('no_edit_permission');
    expect(readLocalCopy('c1', { contentId: '42' }, 'me')).not.toBeNull();
  });
});
