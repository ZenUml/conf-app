/**
 * Web Storage access that never throws.
 *
 * Inside a sandboxed, cross-origin Forge iframe with blocked site data, merely
 * reading `window.localStorage` can throw (SecurityError), and `setItem` can
 * throw on quota. Every method here swallows that and reports failure through
 * its return value instead:
 *
 * - `getString` / `getJson` return `undefined` (missing, unreadable or corrupt).
 * - `setString` / `setJson` / `remove` return `false`.
 *
 * `getJson` removes an entry that is not valid JSON or fails `validate`, so a
 * corrupt value does not stay around to fail every later read.
 */
export interface SafeStorage {
  getString(key: string): string | undefined;
  setString(key: string, value: string): boolean;
  remove(key: string): boolean;
  getJson<T>(key: string, validate?: (value: unknown) => value is T): T | undefined;
  setJson(key: string, value: unknown): boolean;
}

/** Build a SafeStorage over a backing store. `resolve` may throw; that counts as unavailable. */
export function createSafeStorage(resolve: () => Storage): SafeStorage {
  const backing = (): Storage | undefined => {
    try {
      return resolve();
    } catch {
      return undefined;
    }
  };

  const getString = (key: string): string | undefined => {
    try {
      return backing()?.getItem(key) ?? undefined;
    } catch {
      return undefined;
    }
  };

  const setString = (key: string, value: string): boolean => {
    const store = backing();
    if (!store) return false;
    try {
      store.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  };

  const remove = (key: string): boolean => {
    const store = backing();
    if (!store) return false;
    try {
      store.removeItem(key);
      return true;
    } catch {
      return false;
    }
  };

  return {
    getString,
    setString,
    remove,
    getJson<T>(key: string, validate?: (value: unknown) => value is T): T | undefined {
      const raw = getString(key);
      if (raw === undefined) return undefined;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        remove(key);
        return undefined;
      }
      let valid = true;
      if (validate) {
        try {
          valid = validate(parsed);
        } catch {
          valid = false;
        }
      }
      if (!valid) {
        remove(key);
        return undefined;
      }
      return parsed as T;
    },
    setJson(key: string, value: unknown): boolean {
      let raw: string | undefined;
      try {
        raw = JSON.stringify(value);
      } catch {
        return false;
      }
      // undefined, a function or a symbol stringify to undefined; storage would
      // coerce it to the invalid JSON "undefined" and overwrite a valid entry.
      if (raw === undefined) return false;
      return setString(key, raw);
    },
  };
}

export const safeLocalStorage: SafeStorage = createSafeStorage(() => window.localStorage);
export const safeSessionStorage: SafeStorage = createSafeStorage(() => window.sessionStorage);
