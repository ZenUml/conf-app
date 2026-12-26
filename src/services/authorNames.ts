import { fetchUsersByAccountId } from '@/model/permissions/fetchUsersByAccountId'
import { forgeRequest } from '@/utils/requestUtil'

/**
 * Display names of diagram authors, read from Confluence as the viewer.
 *
 * Every macro is its own iframe, so the names live in sessionStorage: all
 * diagrams in one tab share them and they are gone when the tab closes. They
 * are never sent to our backend, logged, or put in an analytics event.
 */
const KEY = 'zenuml:author-names'
const RETRY_AFTER_MS = 60_000
// An empty name means Confluence answered but returned no profile.
type Names = Record<string, string>

function read(): { names: Names; retryAt: number } {
  try {
    const stored = JSON.parse(sessionStorage.getItem(KEY) ?? '{}')
    return { names: stored.names ?? {}, retryAt: stored.retryAt ?? 0 }
  } catch {
    return { names: {}, retryAt: 0 }
  }
}

function write(names: Names, retryAt = 0) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ names, retryAt })) } catch { /* storage blocked or full */ }
}

const pick = (names: Names, ids: string[]): Names =>
  Object.fromEntries(ids.filter(id => id in names).map(id => [id, names[id]]))

export function rememberedAuthorNames(ids: string[]): Names {
  return pick(read().names, ids)
}

/**
 * One bulk request for the people this tab has not seen. A failure (429, no
 * permission, anonymous viewer) is not retried: it returns the names already
 * known, and no diagram in the tab asks again for a minute.
 */
export async function loadAuthorNames(ids: string[]): Promise<Names> {
  const lookup = async () => {
    const { names, retryAt } = read()
    const missing = ids.filter(id => !(id in names))
    if (!missing.length || Date.now() < retryAt) return pick(names, ids)
    try {
      const users = await fetchUsersByAccountId({
        request: (url, method, data) => forgeRequest(`/wiki${url}`, method, data, { throwOnHttpError: true }),
      }, missing)
      for (const id of missing) {
        const user = users.get(id)
        names[id] = user?.displayName || user?.publicName || (user?.accountStatus === 'closed' ? 'Former user' : '')
      }
      write(names)
    } catch {
      write(names, Date.now() + RETRY_AFTER_MS)
    }
    return pick(names, ids)
  }
  // Diagrams that load together take turns, so the second finds the first one's names.
  return navigator.locks ? navigator.locks.request(KEY, lookup) : lookup()
}
