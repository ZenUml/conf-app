import { describe, expect, it } from 'vitest'
import { loadFailedReason } from './loadFailedReason'
import type { DiagramLoadError } from '@/model/store2/types'

const signedIn = { anonymous: false }
const anonymous = { anonymous: true }

describe('loadFailedReason', () => {
  it.each<[string, DiagramLoadError | null]>([
    ['network error', { errorClass: 'thrown', directFetchStatus: 'other_error', errorName: 'TypeError' }],
    ['rate limit', { errorClass: 'structured', directFetchStatus: 'other_error', httpStatus: 429 }],
    ['server error', { errorClass: 'structured', directFetchStatus: 'other_error', httpStatus: 503 }],
    ['unreadable response', { errorClass: 'malformed', directFetchStatus: 'other_error' }],
    ['failed draft lookup', { retryable: true, directFetchStatus: 'not_found' }],
    ['no recorded error', null],
  ])('keeps the retry for a %s, signed in or not', (_name, error) => {
    expect(loadFailedReason(error, signedIn)).toBe('temporary')
    expect(loadFailedReason(error, anonymous)).toBe('temporary')
  })

  it.each<[string, DiagramLoadError]>([
    ['404', { directFetchStatus: 'not_found', httpStatus: 404 }],
    ['403', { directFetchStatus: 'other_error', httpStatus: 403 }],
    ['not found without a status', { directFetchStatus: 'not_found' }],
  ])('sends a signed-in reader to the author on %s', (_name, error) => {
    expect(loadFailedReason(error, signedIn)).toBe('ask_author')
    expect(loadFailedReason(error, anonymous)).toBe('log_in')
  })

  it('treats 401 as log-in for an anonymous reader and as temporary for a signed-in one', () => {
    const error: DiagramLoadError = { directFetchStatus: 'other_error', httpStatus: 401 }
    expect(loadFailedReason(error, anonymous)).toBe('log_in')
    expect(loadFailedReason(error, signedIn)).toBe('temporary')
  })
})
