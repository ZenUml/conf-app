import { beforeEach, describe, expect, it, vi } from 'vitest';
import { commitFailedPublish, DEFERRED_EVENT_WAIT_MS, type FailedPublishInput } from './publishCommit';
import { localCopyStorageKey, readLocalCopy } from './localCopy';

const KEY = 'abcdef0123456789abcd';

function input(o: Partial<FailedPublishInput> = {}): FailedPublishInput {
  return {
    cloudId: 'c1', accountId: 'me', pageId: '100', macroType: 'sequence', operation: 'create',
    draftKey: KEY, title: 'T', body: { code: 'A->B', draftKey: KEY }, commit: vi.fn(async () => undefined),
    track: vi.fn(), ...o,
  };
}

describe('commitFailedPublish (ADR-0013 5.1)', () => {
  beforeEach(() => localStorage.clear());

  it('writes the local copy, proves it, and only then commits the macro', async () => {
    const order: string[] = [];
    const i = input({
      beforeCommit: () => order.push('beforeCommit'),
      commit: vi.fn(async () => {
        order.push(readLocalCopy('c1', { draftKey: KEY }, 'me') ? 'commit-with-copy' : 'commit-without-copy');
      }),
    });
    expect(await commitFailedPublish(i)).toBe('committed');
    expect(order).toEqual(['beforeCommit', 'commit-with-copy']);
    expect((i.track as any).mock.calls.map((c: any[]) => c[0])).toEqual(['diagram_sync_deferred']);
  });

  it('hands diagram_sync_deferred to the transport BEFORE the commit (#112: view.submit destroys the iframe)', async () => {
    const order: string[] = [];
    let release!: () => void;
    const sent = new Promise<void>((r) => { release = r; });
    const i = input({
      track: vi.fn((event: string) => {
        if (event !== 'diagram_sync_deferred') return;
        return sent.then(() => { order.push('deferred-sent'); });
      }) as any,
      commit: vi.fn(async () => { order.push('commit'); }),
    });
    const done = commitFailedPublish(i);
    await new Promise((r) => setTimeout(r, 0));
    expect(i.commit).not.toHaveBeenCalled();
    release();
    expect(await done).toBe('committed');
    expect(order).toEqual(['deferred-sent', 'commit']);
  });

  it('still commits when the deferred event never settles (analytics must not block Publish)', async () => {
    vi.useFakeTimers();
    try {
      const i = input({ track: vi.fn(() => new Promise<void>(() => {})) as any });
      const done = commitFailedPublish(i);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await done).toBe('committed');
      expect(i.commit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for the beforeCommit send (macro_authoring_ended) before the commit', async () => {
    const order: string[] = [];
    let release!: () => void;
    const i = input({
      beforeCommit: () => new Promise<void>((r) => { release = () => { order.push('ended-sent'); r(); }; }),
      commit: vi.fn(async () => { order.push('commit'); }),
    });
    const done = commitFailedPublish(i);
    await new Promise((r) => setTimeout(r, 0));
    expect(i.commit).not.toHaveBeenCalled();
    release();
    expect(await done).toBe('committed');
    expect(order).toEqual(['ended-sent', 'commit']);
  });

  it('shares one deadline between the deferred event and the beforeCommit send', async () => {
    vi.useFakeTimers();
    try {
      const i = input({
        track: vi.fn(() => new Promise<void>(() => {})) as any,
        beforeCommit: () => new Promise<void>(() => {}),
      });
      const done = commitFailedPublish(i);
      await vi.advanceTimersByTimeAsync(DEFERRED_EVENT_WAIT_MS + 10);
      expect(i.commit).toHaveBeenCalledTimes(1);
      expect(await done).toBe('committed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keys an edit by content id and records the base version', async () => {
    await commitFailedPublish(input({ operation: 'update', contentId: '42', baseVersion: 7, draftKey: undefined }));
    expect(readLocalCopy('c1', { contentId: '42' }, 'me')).toMatchObject({ operation: 'update', baseVersion: 7, state: 'not_synced' });
  });

  it('does NOT commit when the local copy cannot be kept (P3 interrupt)', async () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException('quota'); };
    const i = input();
    try {
      expect(await commitFailedPublish(i)).toBe('local-copy-failed');
    } finally {
      Storage.prototype.setItem = original;
    }
    expect(i.commit).not.toHaveBeenCalled();
    expect((i.track as any).mock.calls[0]).toEqual(['local_copy_write_failed', expect.objectContaining({ failure_reason: 'storage_write_failed' })]);
    expect(localStorage.getItem(localCopyStorageKey('c1', { draftKey: KEY }))).toBeNull();
  });

  it('does not commit without an account (the copy could not be attributed)', async () => {
    const i = input({ accountId: undefined });
    expect(await commitFailedPublish(i)).toBe('local-copy-failed');
    expect(i.commit).not.toHaveBeenCalled();
  });

  it('reports a failed commit without losing the copy', async () => {
    const i = input({ commit: vi.fn(async () => { throw new Error('MACRO_NOT_FOUND'); }) });
    expect(await commitFailedPublish(i)).toBe('commit-failed');
    expect(readLocalCopy('c1', { draftKey: KEY }, 'me')).not.toBeNull();
  });
});
