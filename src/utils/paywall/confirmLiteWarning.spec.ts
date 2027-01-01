import { beforeEach, expect, it, vi } from 'vitest'
import { confirmLiteWarning } from './confirmLiteWarning'
import { callRemote } from '@/utils/requestUtil'

vi.mock('@/utils/requestUtil', () => ({ callRemote: vi.fn() }))
const remote = vi.mocked(callRemote)
const UNPAID = { isPaid: false, decisionKnown: true, paywallExempt: false }

beforeEach(() => { remote.mockReset() })

// "No" lets another notice take the page; "no answer" must not, because a
// second iframe may have been told to show the warning.
it.each([
  ['unpaid and over the limit', UNPAID, true],
  ['paid', { ...UNPAID, isPaid: true }, false],
  ['exempt', { ...UNPAID, paywallExempt: true }, false],
  ['exemption unknown', { ...UNPAID, paywallExempt: undefined }, undefined],
  ['decision incomplete', { ...UNPAID, decisionKnown: false }, undefined],
  ['error body', { ...UNPAID, error: 'internal_error' }, undefined],
])('%s', async (_name, answer, expected) => {
  remote.mockResolvedValue(answer)
  expect(await confirmLiteWarning('ENG')).toBe(expected)
})

it('has no answer when the request fails', async () => {
  remote.mockRejectedValue(new Error('offline'))
  expect(await confirmLiteWarning('ENG')).toBeUndefined()
})
