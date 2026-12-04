import { describe, it, expect, beforeEach } from 'vitest';
import {
  DENIAL_TTL_MS,
  isUploadDenied,
  markUploadDenied,
  noteSuppressedRetry,
  type DenialKey,
  type KvStore,
} from './permissionDenialMemo';

function memoryStore(): KvStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k)! : null),
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
  };
}

const key: DenialKey = { siteKey: 'cloud-1', pageId: 'page-1', accountId: 'acc-1' };

describe('permissionDenialMemo', () => {
  let store: ReturnType<typeof memoryStore>;
  beforeEach(() => { store = memoryStore(); });

  it('is not denied before any denial is recorded (the first attempt always runs)', () => {
    expect(isUploadDenied(key, 1_000, store)).toBeUndefined();
  });

  it('remembers a denial for 24 hours, then lets the next view try again', () => {
    markUploadDenied(key, 1_000, store);
    expect(isUploadDenied(key, 1_000 + DENIAL_TTL_MS - 1, store)).toMatchObject({ deniedAt: 1_000, suppressed: 0 });
    expect(isUploadDenied(key, 1_000 + DENIAL_TTL_MS, store)).toBeUndefined();
    expect(DENIAL_TTL_MS).toBe(24 * 60 * 60 * 1000);
  });

  it('is scoped to page and account on one site', () => {
    markUploadDenied(key, 1_000, store);
    expect(isUploadDenied({ ...key, pageId: 'page-2' }, 2_000, store)).toBeUndefined();
    expect(isUploadDenied({ ...key, accountId: 'acc-2' }, 2_000, store)).toBeUndefined();
    expect(isUploadDenied({ ...key, siteKey: 'cloud-2' }, 2_000, store)).toBeUndefined();
  });

  it('counts suppressed retries on the memo and returns the new count', () => {
    markUploadDenied(key, 1_000, store);
    expect(noteSuppressedRetry(key, store)).toBe(1);
    expect(noteSuppressedRetry(key, store)).toBe(2);
    expect(isUploadDenied(key, 2_000, store)).toMatchObject({ deniedAt: 1_000, suppressed: 2 });
  });

  it('a new denial restarts the window and the count', () => {
    markUploadDenied(key, 1_000, store);
    noteSuppressedRetry(key, store);
    markUploadDenied(key, 5_000, store);
    expect(isUploadDenied(key, 5_001, store)).toMatchObject({ deniedAt: 5_000, suppressed: 0 });
  });

  it('fails open on unreadable values and on a throwing store', () => {
    store.data.set('zenuml:attachment:denied:cloud-1:page-1:acc-1', 'not json');
    expect(isUploadDenied(key, 2_000, store)).toBeUndefined();
    const throwing: KvStore = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    expect(() => markUploadDenied(key, 1_000, throwing)).not.toThrow();
    expect(isUploadDenied(key, 2_000, throwing)).toBeUndefined();
    expect(noteSuppressedRetry(key, throwing)).toBe(0);
  });
});
