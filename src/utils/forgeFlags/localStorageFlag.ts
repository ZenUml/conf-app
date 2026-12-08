/**
 * A standalone-dev flag override in localStorage. With `fallback` true the flag
 * is on unless the value is "false"; with `fallback` false it is on only when
 * the value is "true". `onError` is the answer when storage throws.
 */
export function readLocalStorageFlag(key: string, fallback: boolean, { onError }: { onError: boolean }): boolean {
  try {
    const value = localStorage.getItem(key)
    return fallback ? value !== 'false' : value === 'true'
  } catch {
    return onError
  }
}
