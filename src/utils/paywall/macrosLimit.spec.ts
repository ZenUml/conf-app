import { describe, expect, it } from 'vitest'
import { MACROS_LIMIT } from './macrosLimit'

describe('MACROS_LIMIT (#1247)', () => {
  it('is the published Lite limit', () => {
    expect(MACROS_LIMIT).toBe(100)
  })
})
