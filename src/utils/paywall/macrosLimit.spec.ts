import { describe, expect, it } from 'vitest'
import { MACROS_LIMIT } from './macrosLimit'
import { MACROS_LIMIT as composableLimit } from '@/composables/useCustomerSuccessService'

describe('MACROS_LIMIT (#1247)', () => {
  it('is the published Lite limit', () => {
    expect(MACROS_LIMIT).toBe(100)
  })

  it('is the one value useCustomerSuccessService exports', () => {
    expect(composableLimit).toBe(MACROS_LIMIT)
  })
})
