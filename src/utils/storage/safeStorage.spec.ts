import { describe, expect, it } from 'vitest';
import { createSafeStorage, safeLocalStorage } from './safeStorage';

function memory(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
  };
}

function throwing(): Storage {
  const deny = () => { throw new DOMException('The operation is insecure.', 'SecurityError'); };
  return { length: 0, clear: deny, key: deny, getItem: deny, setItem: deny, removeItem: deny } as unknown as Storage;
}

describe('createSafeStorage over a working store', () => {
  it('round-trips strings and JSON', () => {
    const s = createSafeStorage(memory);
    const store = memory();
    const t = createSafeStorage(() => store);
    expect(t.setString('a', 'x')).toBe(true);
    expect(t.getString('a')).toBe('x');
    expect(t.setJson('b', { n: 1 })).toBe(true);
    expect(t.getJson('b')).toEqual({ n: 1 });
    expect(t.remove('a')).toBe(true);
    expect(t.getString('a')).toBeUndefined();
    expect(s.getString('missing')).toBeUndefined();
  });

  it('drops a corrupt JSON entry and returns undefined', () => {
    const store = memory();
    store.setItem('k', '{not json');
    const t = createSafeStorage(() => store);
    expect(t.getJson('k')).toBeUndefined();
    expect(store.getItem('k')).toBeNull();
  });

  it('drops an entry that fails validate', () => {
    const store = memory();
    store.setItem('k', JSON.stringify({ users: 'nope' }));
    const t = createSafeStorage(() => store);
    const isUsers = (v: unknown): v is { users: object } =>
      !!v && typeof v === 'object' && typeof (v as { users?: unknown }).users === 'object';
    expect(t.getJson('k', isUsers)).toBeUndefined();
    expect(store.getItem('k')).toBeNull();
  });

  it('returns false for a value JSON cannot encode', () => {
    const t = createSafeStorage(memory);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(t.setJson('k', circular)).toBe(false);
  });

  it('treats a throwing validate like a failed one: drops the entry, returns undefined', () => {
    const store = memory();
    store.setItem('k', 'null');
    const t = createSafeStorage(() => store);
    const reads = (v: unknown): v is { users: object } => typeof (v as { users: unknown }).users === 'object';
    expect(() => t.getJson('k', reads)).not.toThrow();
    store.setItem('k', 'null');
    expect(t.getJson('k', reads)).toBeUndefined();
    expect(store.getItem('k')).toBeNull();
  });

  it.each([
    ['undefined', undefined],
    ['a function', () => 1],
    ['a symbol', Symbol('s')],
  ])('returns false for %s and keeps the previous value', (_label, value) => {
    const store = memory();
    store.setItem('k', '{"n":1}');
    const t = createSafeStorage(() => store);
    expect(t.setJson('k', value)).toBe(false);
    expect(store.getItem('k')).toBe('{"n":1}');
  });
});

describe('createSafeStorage when storage throws', () => {
  it.each([
    ['every method throws', () => throwing()],
    ['reading window.localStorage itself throws', () => { throw new DOMException('denied', 'SecurityError'); }],
  ])('never throws when %s', (_label, resolve) => {
    const t = createSafeStorage(resolve as () => Storage);
    expect(t.getString('k')).toBeUndefined();
    expect(t.getJson('k')).toBeUndefined();
    expect(t.setString('k', 'v')).toBe(false);
    expect(t.setJson('k', { a: 1 })).toBe(false);
    expect(t.remove('k')).toBe(false);
  });
});

describe('safeLocalStorage', () => {
  it('uses window.localStorage', () => {
    expect(safeLocalStorage.setString('safe-storage-spec', 'v')).toBe(true);
    expect(window.localStorage.getItem('safe-storage-spec')).toBe('v');
    window.localStorage.removeItem('safe-storage-spec');
  });
});
