import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runBackgroundSync, sameDiagramContent, type SyncDeps } from './backgroundSync';
import { readLocalCopy, SYNC_INTERVAL_MS, writeLocalCopySync, type LocalCopy } from './localCopy';

const CLOUD = 'c1';
const KEY = 'abcdef0123456789abcd';
const T0 = Date.parse('2026-12-05T10:00:00Z');

function createCopy(o: Partial<LocalCopy> = {}): LocalCopy {
  return {
    v: 1, operation: 'create', draftKey: KEY, accountId: 'me', pageId: '100', macroType: 'sequence',
    title: 'T', body: { code: 'A->B', diagramType: 'sequence', draftKey: KEY }, keptAt: T0,
    attemptCount: 0, state: 'not_synced', ...o,
  };
}
function editCopy(o: Partial<LocalCopy> = {}): LocalCopy {
  return createCopy({ operation: 'update', contentId: '42', baseVersion: 3, draftKey: undefined, ...o });
}

function deps(o: Partial<SyncDeps> = {}): SyncDeps & { track: any; onState: any } {
  return {
    cloudId: CLOUD,
    now: () => T0 + SYNC_INTERVAL_MS,
    findByDraftKey: vi.fn(async () => ({ status: 'not_found' as const })),
    createContent: vi.fn(async () => '555'),
    getVersion: vi.fn(async () => 3),
    updateContent: vi.fn(async () => undefined),
    provesNoCreatePermission: vi.fn(async () => false),
    track: vi.fn(),
    onState: vi.fn(),
    ...o,
  } as any;
}

const events = (d: any) => d.track.mock.calls.map((c: any[]) => c[0]);
const states = (d: any) => d.onState.mock.calls.map((c: any[]) => c[0]);

describe('background sync (ADR-0013 5.3)', () => {
  beforeEach(() => localStorage.clear());

  it('creates after a draftKey lookup misses, then clears the local copy', async () => {
    const copy = createCopy();
    writeLocalCopySync(CLOUD, copy);
    const d = deps();
    const r = await runBackgroundSync(copy, d);
    expect(d.findByDraftKey).toHaveBeenCalledWith('100', KEY);
    expect(d.createContent).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ outcome: 'created', state: 'synced', contentId: '555' });
    expect(states(d)).toEqual(['syncing', 'synced']);
    expect(events(d)).toEqual(['diagram_sync_started', 'diagram_sync_succeeded']);
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'me')).toBeNull();
  });

  it('does not create a duplicate when the content already exists with the same body', async () => {
    const copy = createCopy();
    writeLocalCopySync(CLOUD, copy);
    const d = deps({
      findByDraftKey: vi.fn(async () => ({ status: 'found' as const, matchCount: 1, match: { id: '9', value: { ...copy.body, id: '9' }, raw: {} } })),
    });
    const r = await runBackgroundSync(copy, d);
    expect(d.createContent).not.toHaveBeenCalled();
    expect(r).toMatchObject({ outcome: 'found_existing', contentId: '9', state: 'synced' });
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'me')).toBeNull();
  });

  it('keeps the copy when the found content differs (conflict, nothing overwritten)', async () => {
    const copy = createCopy();
    writeLocalCopySync(CLOUD, copy);
    const d = deps({
      findByDraftKey: vi.fn(async () => ({ status: 'found' as const, matchCount: 1, match: { id: '9', value: { code: 'other' }, raw: {} } })),
    });
    const r = await runBackgroundSync(copy, d);
    expect(r.state).toBe('conflict');
    expect(d.createContent).not.toHaveBeenCalled();
    expect(d.updateContent).not.toHaveBeenCalled();
    expect(events(d)).toContain('diagram_sync_conflict_detected');
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'me')?.state).toBe('conflict');
  });

  it('runs at most once per 5 minutes, and stores the attempt time before the request', async () => {
    const copy = createCopy({ lastAttemptAt: T0 });
    writeLocalCopySync(CLOUD, copy);
    const early = deps({ now: () => T0 + SYNC_INTERVAL_MS - 1 });
    expect((await runBackgroundSync(copy, early)).outcome).toBe('throttled');
    expect(early.findByDraftKey).not.toHaveBeenCalled();
    expect(early.track).not.toHaveBeenCalled();

    let storedAtRequest: number | undefined;
    const due = deps({
      findByDraftKey: vi.fn(async () => {
        storedAtRequest = readLocalCopy(CLOUD, { draftKey: KEY }, 'me')?.lastAttemptAt;
        return { status: 'not_found' as const };
      }),
    });
    await runBackgroundSync(copy, due);
    expect(storedAtRequest).toBe(T0 + SYNC_INTERVAL_MS);
  });

  it('has no give-up limit: the 50th attempt still runs', async () => {
    const copy = createCopy({ attemptCount: 49, lastAttemptAt: T0 - SYNC_INTERVAL_MS });
    writeLocalCopySync(CLOUD, copy);
    const d = deps();
    expect((await runBackgroundSync(copy, d)).outcome).toBe('created');
  });

  it('stays Not synced yet on an unproven failure, and records it', async () => {
    const copy = createCopy();
    writeLocalCopySync(CLOUD, copy);
    const err = Object.assign(new Error('Not Found'), { status: 404, errorShape: 'bare_not_found' });
    const d = deps({ createContent: vi.fn(async () => { throw err; }) });
    const r = await runBackgroundSync(copy, d);
    expect(r.state).toBe('not_synced');
    expect(states(d)).toEqual(['syncing', 'not_synced']);
    const failed = d.track.mock.calls.find((c: any[]) => c[0] === 'diagram_sync_failed')[1];
    expect(failed).toMatchObject({ sync_state: 'not_synced', http_status: 404, error_shape: 'bare_not_found' });
    expect(failed.failure_reason).toBeUndefined();
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'me')).toMatchObject({ state: 'not_synced', attemptCount: 1 });
  });

  it('is Failed only when the probe proves the create permission is missing (E1)', async () => {
    const copy = createCopy();
    writeLocalCopySync(CLOUD, copy);
    const d = deps({
      createContent: vi.fn(async () => { throw Object.assign(new Error('x'), { status: 404 }); }),
      provesNoCreatePermission: vi.fn(async () => true),
    });
    const r = await runBackgroundSync(copy, d);
    expect(r.state).toBe('failed');
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'me')).toMatchObject({ state: 'failed', failure: 'no_create_permission' });
  });

  it('retries a Failed (E1) copy after 5 minutes, so it clears once permission is granted', async () => {
    const copy = createCopy({ state: 'failed', failure: 'no_create_permission', lastAttemptAt: T0 });
    writeLocalCopySync(CLOUD, copy);
    const d = deps({ now: () => T0 + SYNC_INTERVAL_MS });
    expect((await runBackgroundSync(copy, d)).state).toBe('synced');
  });

  it('PUTs an edit to the same content at the next version when nobody published meanwhile', async () => {
    const copy = editCopy();
    writeLocalCopySync(CLOUD, copy);
    const d = deps({ getVersion: vi.fn(async () => 3) });
    const r = await runBackgroundSync(copy, d);
    expect(d.updateContent).toHaveBeenCalledWith(expect.objectContaining({ contentId: '42' }), 4);
    expect(d.createContent).not.toHaveBeenCalled();
    expect(r).toMatchObject({ outcome: 'updated', state: 'synced', contentId: '42' });
    expect(readLocalCopy(CLOUD, { contentId: '42' }, 'me')).toBeNull();
  });

  it('never overwrites a newer version published by someone else (conflict, copy kept)', async () => {
    const copy = editCopy({ baseVersion: 3 });
    writeLocalCopySync(CLOUD, copy);
    const d = deps({ getVersion: vi.fn(async () => 5) });
    const r = await runBackgroundSync(copy, d);
    expect(d.updateContent).not.toHaveBeenCalled();
    expect(r.state).toBe('conflict');
    expect(readLocalCopy(CLOUD, { contentId: '42' }, 'me')?.state).toBe('conflict');
  });

  it('does not run again for a conflict copy (no background PUT on conflict)', async () => {
    const copy = editCopy({ state: 'conflict' });
    const d = deps();
    expect((await runBackgroundSync(copy, d)).outcome).toBe('conflict');
    expect(d.getVersion).not.toHaveBeenCalled();
    expect(d.track).not.toHaveBeenCalled();
  });
});

describe('sameDiagramContent', () => {
  it('ignores ids, timestamps and trailing whitespace', () => {
    expect(sameDiagramContent({ code: 'a\n', id: '1', updatedAt: 'x' }, { code: 'a', id: '2' })).toBe(true);
    expect(sameDiagramContent({ code: 'a' }, { code: 'b' })).toBe(false);
  });
});

describe('sameDiagramContent vs the stored body', () => {
  it('treats our own create (sanitised on write) as the same content', () => {
    const copyBody = { code: 'A->B', title: 'T', draftKey: 'k', isNew: false, typeRequested: true, titleDraftPristine: true, source: 'custom-content' };
    const stored = { code: 'A->B', title: 'T', draftKey: 'k' };
    expect(sameDiagramContent(stored, copyBody)).toBe(true);
  });
});

// Review B1: a background attempt must never overwrite or clear a NEWER local
// copy kept while its request was in flight (a later failed Publish).
describe('background sync vs a newer local copy (B1)', () => {
  beforeEach(() => localStorage.clear());

  function deferred<T>() {
    let resolve!: (v: T) => void; let reject!: (e: any) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  }

  it('a hung create that then FAILS leaves the newer copy untouched', async () => {
    const a = createCopy({ keptAt: T0, body: { code: 'A', draftKey: KEY } });
    writeLocalCopySync(CLOUD, a);
    const pending = deferred<string>();
    const d = deps({ createContent: vi.fn(() => pending.promise) });
    const run = runBackgroundSync(a, d);
    await new Promise((r) => setTimeout(r, 0));
    const b = createCopy({ keptAt: T0 + 60_000, body: { code: 'B', draftKey: KEY } });
    writeLocalCopySync(CLOUD, b);
    pending.reject(Object.assign(new Error('timeout'), { status: 504 }));
    const r = await run;
    expect(r.outcome).toBe('superseded');
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'me')?.body.code).toBe('B');
  });

  it('a hung create that then SUCCEEDS does not clear the newer copy', async () => {
    const a = createCopy({ keptAt: T0, body: { code: 'A', draftKey: KEY } });
    writeLocalCopySync(CLOUD, a);
    const pending = deferred<string>();
    const d = deps({ createContent: vi.fn(() => pending.promise) });
    const run = runBackgroundSync(a, d);
    await new Promise((r) => setTimeout(r, 0));
    writeLocalCopySync(CLOUD, createCopy({ keptAt: T0 + 60_000, body: { code: 'B', draftKey: KEY } }));
    pending.resolve('555');
    const r = await run;
    expect(r.outcome).toBe('superseded');
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'me')?.body.code).toBe('B');
  });

  it('a copy cleared mid-flight (the author published successfully) is not written back', async () => {
    const a = createCopy({ keptAt: T0 });
    writeLocalCopySync(CLOUD, a);
    const pending = deferred<string>();
    const d = deps({ createContent: vi.fn(() => pending.promise) });
    const run = runBackgroundSync(a, d);
    await new Promise((r) => setTimeout(r, 0));
    localStorage.clear();
    pending.reject(Object.assign(new Error('timeout'), { status: 504 }));
    const r = await run;
    expect(r.outcome).toBe('superseded');
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'me')).toBeNull();
  });

  it('a conflict found after a newer copy was kept does not mark the newer copy', async () => {
    const a = editCopy({ keptAt: T0 });
    writeLocalCopySync(CLOUD, a);
    const pending = deferred<number>();
    const d = deps({ getVersion: vi.fn(() => pending.promise) });
    const run = runBackgroundSync(a, d);
    await new Promise((r) => setTimeout(r, 0));
    writeLocalCopySync(CLOUD, editCopy({ keptAt: T0 + 60_000, body: { code: 'newer' } }));
    pending.resolve(9);
    await run;
    expect(readLocalCopy(CLOUD, { contentId: '42' }, 'me')).toMatchObject({ state: 'not_synced', body: { code: 'newer' } });
  });
});

// Review item 5: a permanent refusal (4xx other than the transient 404, 409,
// 429) is not retried forever.
describe('background sync: permanent refusal', () => {
  beforeEach(() => localStorage.clear());
  it('marks the copy refused on a 400 and never retries it', async () => {
    const copy = createCopy();
    writeLocalCopySync(CLOUD, copy);
    const d = deps({ createContent: vi.fn(async () => { throw Object.assign(new Error('Bad'), { status: 400 }); }) });
    const r = await runBackgroundSync(copy, d);
    expect(r.state).toBe('refused');
    const stored = readLocalCopy(CLOUD, { draftKey: KEY }, 'me')!;
    expect(stored).toMatchObject({ state: 'refused' });
    const again = deps({ now: () => T0 + 10 * SYNC_INTERVAL_MS });
    expect((await runBackgroundSync(stored, again)).outcome).toBe('refused');
    expect(again.findByDraftKey).not.toHaveBeenCalled();
    expect(d.track.mock.calls.find((c: any[]) => c[0] === 'diagram_sync_failed')[1]).toMatchObject({ sync_state: 'refused', failure_reason: 'permanent_4xx' });
  });
  it('keeps retrying a 503 (transient)', async () => {
    const copy = createCopy();
    writeLocalCopySync(CLOUD, copy);
    const d = deps({ createContent: vi.fn(async () => { throw Object.assign(new Error('x'), { status: 503 }); }) });
    expect((await runBackgroundSync(copy, d)).state).toBe('not_synced');
  });
});

describe('background sync: no page edit permission (#1604)', () => {
  beforeEach(() => localStorage.clear());

  it('a refused write keeps the copy, marks it no_edit_permission and does not say "will retry"', async () => {
    const { NoPageEditPermissionError } = await import('@/features/titleDraft/canEdit');
    const copy = editCopy();
    writeLocalCopySync(CLOUD, copy);
    const d = deps({ updateContent: vi.fn(async () => { throw new NoPageEditPermissionError(); }) });
    const r = await runBackgroundSync(copy, d);
    expect(r).toMatchObject({ outcome: 'blocked', state: 'no_edit_permission' });
    expect(states(d)).toEqual(['syncing', 'no_edit_permission']);
    const kept = readLocalCopy(CLOUD, { contentId: '42' }, 'me');
    expect(kept).toMatchObject({ state: 'no_edit_permission', body: copy.body });
    const failed = d.track.mock.calls.find((c: any[]) => c[0] === 'diagram_sync_failed');
    expect(failed[1]).toMatchObject({ sync_state: 'no_edit_permission', failure_reason: 'no_page_edit_permission' });
  });

  it('a blocked copy is not retried while the cached answer is "no" or unknown: no request at all', async () => {
    for (const answer of ['no', 'unknown', null] as const) {
      const copy = editCopy({ state: 'no_edit_permission' as any, lastAttemptAt: T0 - 10 * SYNC_INTERVAL_MS });
      writeLocalCopySync(CLOUD, copy);
      const d = deps({ pageEditPermission: () => answer });
      const r = await runBackgroundSync(copy, d);
      expect(r).toMatchObject({ outcome: 'blocked', state: 'no_edit_permission' });
      expect(d.getVersion).not.toHaveBeenCalled();
      expect(d.updateContent).not.toHaveBeenCalled();
      expect(d.track).not.toHaveBeenCalled();
    }
  });

  it('a blocked copy syncs again once the cached answer changes to "yes"', async () => {
    const copy = editCopy({ state: 'no_edit_permission' as any });
    writeLocalCopySync(CLOUD, copy);
    const d = deps({ pageEditPermission: () => 'yes' });
    const r = await runBackgroundSync(copy, d);
    expect(r).toMatchObject({ outcome: 'updated', state: 'synced' });
    expect(readLocalCopy(CLOUD, { contentId: '42' }, 'me')).toBeNull();
  });

  // One answer per page load, awaited: the sync follows the same answer as Edit.
  const NOW = T0 + SYNC_INTERVAL_MS;
  const insideInterval = NOW - 60_000;

  it('a fresh "no" inside the sync interval shows the plain status, never "will retry" (F3)', async () => {
    const copy = editCopy({ lastAttemptAt: insideInterval });
    writeLocalCopySync(CLOUD, copy);
    const d = deps({ pageEditPermission: async () => 'no' as const });
    const r = await runBackgroundSync(copy, d);
    expect(r).toMatchObject({ outcome: 'blocked', state: 'no_edit_permission' });
    expect(states(d)).toEqual(['no_edit_permission']);
    expect(d.updateContent).not.toHaveBeenCalled();
  });

  it('a fresh "yes" for a blocked copy syncs in that view, not at the next interval (F4)', async () => {
    const copy = editCopy({ state: 'no_edit_permission' as any, lastAttemptAt: insideInterval });
    writeLocalCopySync(CLOUD, copy);
    const d = deps({ pageEditPermission: async () => 'yes' as const });
    const r = await runBackgroundSync(copy, d);
    expect(r).toMatchObject({ outcome: 'updated', state: 'synced' });
    expect(d.updateContent).toHaveBeenCalledTimes(1);
  });

  it('a cached "no" blocks a not-yet-synced copy before any request', async () => {
    const copy = createCopy();
    writeLocalCopySync(CLOUD, copy);
    const d = deps({ pageEditPermission: () => 'no' });
    const r = await runBackgroundSync(copy, d);
    expect(r).toMatchObject({ outcome: 'blocked', state: 'no_edit_permission' });
    expect(d.findByDraftKey).not.toHaveBeenCalled();
    expect(d.createContent).not.toHaveBeenCalled();
    expect(readLocalCopy(CLOUD, { draftKey: KEY }, 'me')).toMatchObject({ state: 'no_edit_permission' });
  });

  it('an unknown answer behaves as today: the sync goes ahead', async () => {
    const copy = editCopy();
    writeLocalCopySync(CLOUD, copy);
    const d = deps({ pageEditPermission: () => 'unknown' });
    expect((await runBackgroundSync(copy, d)).state).toBe('synced');
  });
});
