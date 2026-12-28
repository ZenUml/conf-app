import type { DiagramLoadError } from '@/model/store2/types'

/**
 * What the load-failed panel can tell the reader.
 *
 * Only a "not found" or "refused" answer from Confluence counts as final: the
 * diagram may be stored on another page or site, and reloading does not help.
 * Everything else (network, rate limit, 5xx, unreadable body, no recorded
 * error) may pass on a reload, so it keeps "Try again". The answer never says
 * whether the reader has access: the response does not prove it either way.
 */
export type LoadFailedReason = 'temporary' | 'ask_author' | 'log_in'

export function loadFailedReason(
  error: DiagramLoadError | null | undefined,
  { anonymous }: { anonymous: boolean },
): LoadFailedReason {
  if (!error || error.retryable) return 'temporary'
  const { httpStatus, directFetchStatus } = error
  const final = directFetchStatus === 'not_found'
    || httpStatus === 403
    || httpStatus === 404
    || (anonymous && httpStatus === 401)
  if (!final) return 'temporary'
  return anonymous ? 'log_in' : 'ask_author'
}
