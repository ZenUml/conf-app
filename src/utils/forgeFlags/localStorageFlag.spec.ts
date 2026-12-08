import { afterEach, describe, expect, it, vi } from 'vitest'
import { readLocalStorageFlag } from './localStorageFlag'

describe('readLocalStorageFlag', () => {
  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it.each([
    // [default, stored value, expected]
    [true, null, true],
    [true, 'false', false],
    [true, 'true', true],
    [true, 'anything', true],
    [false, null, false],
    [false, 'true', true],
    [false, 'false', false],
    [false, 'anything', false],
  ] as const)('default %s, stored %s => %s', (fallback, stored, expected) => {
    if (stored !== null) localStorage.setItem('mockX', stored)
    expect(readLocalStorageFlag('mockX', fallback, { onError: !fallback })).toBe(expected)
  })

  it.each([true, false])('returns onError=%s when storage throws', (onError) => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readLocalStorageFlag('mockX', true, { onError })).toBe(onError)
  })
})
