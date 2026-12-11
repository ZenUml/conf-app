import { requestConfluenceJson as request } from '@/utils/byline/confluenceRequest'

/**
 * Page edit permission: whether this person may edit the page that holds the
 * diagram. One concept, three states, used by every place that offers or
 * performs an edit of an existing diagram:
 *
 *   yes     Confluence answered that the person can update the page.
 *   no      Confluence answered that the person cannot update the page.
 *   unknown The check failed (network, 429, 5xx, any other non-OK answer) or
 *           its answer was unreadable. Callers treat it as today's behaviour:
 *           the viewer keeps Edit and a save goes ahead.
 *
 * Always ask about the page (or blog post) id, never the diagram's own
 * custom-content id.
 */
export type PageEditPermission = 'yes' | 'no' | 'unknown'

export async function canEditPage(pageId: string, accountId: string): Promise<PageEditPermission> {
  try {
    const res = await request(`/wiki/rest/api/content/${encodeURIComponent(pageId)}/permission/check`, 'POST', {
      subject: { type: 'user', identifier: accountId },
      operation: 'update',
    })
    if (!res.ok) return 'unknown'
    const body = (await res.json()) as { hasPermission?: unknown } | null
    if (body?.hasPermission === true) return 'yes'
    if (body?.hasPermission === false) return 'no'
    return 'unknown'
  } catch {
    return 'unknown'
  }
}

// The answer is kept per page and account, shared by every macro on the page
// and by the Connect MCP button test. A "yes" is kept for a day. A "no" is
// kept for the rest of the browser session only, so someone who was just
// given edit rights sees Edit on their next visit. "unknown" is never kept.
export const CAN_EDIT_PAGE_CACHE_PREFIX = 'zenuml.canEditPage:'
const YES_TTL_MS = 24 * 60 * 60 * 1000
const SESSION_KEY = 'zenuml.canEditPage.session'

type Ask = (pageId: string, accountId: string) => Promise<PageEditPermission>
interface CacheOptions {
  ask?: Ask
  now?: () => number
}
interface CacheEntry {
  v: 'yes' | 'no'
  at: number
  session?: string
}

function currentSession(): string | null {
  try {
    let id = sessionStorage.getItem(SESSION_KEY)
    if (!id) {
      id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
      sessionStorage.setItem(SESSION_KEY, id)
    }
    return id
  } catch {
    return null
  }
}

const cacheKey = (pageId: string, accountId: string) => `${CAN_EDIT_PAGE_CACHE_PREFIX}${pageId}:${accountId}`

function readCache(pageId: string, accountId: string, now: number): PageEditPermission | null {
  try {
    const entry = JSON.parse(localStorage.getItem(cacheKey(pageId, accountId)) || 'null') as CacheEntry | null
    if (!entry) return null
    if (entry.v === 'yes' && now - entry.at < YES_TTL_MS) return 'yes'
    if (entry.v === 'no' && now - entry.at < YES_TTL_MS && entry.session && entry.session === currentSession()) return 'no'
  } catch {
    // Unreadable or blocked storage: ask instead.
  }
  return null
}

function writeCache(pageId: string, accountId: string, value: PageEditPermission, now: number): void {
  try {
    if (value === 'unknown') {
      localStorage.removeItem(cacheKey(pageId, accountId))
      return
    }
    const entry: CacheEntry = { v: value, at: now, ...(value === 'no' && { session: currentSession() ?? undefined }) }
    localStorage.setItem(cacheKey(pageId, accountId), JSON.stringify(entry))
  } catch {
    // Best effort.
  }
}

/** The viewer's answer: from the cache when it has one, else one request. */
export async function canEditPageCached(
  pageId: string,
  accountId: string,
  { ask = canEditPage, now = Date.now }: CacheOptions = {},
): Promise<PageEditPermission> {
  const cached = readCache(pageId, accountId, now())
  if (cached) return cached
  const value = await ask(pageId, accountId)
  writeCache(pageId, accountId, value, now())
  return value
}

export const NO_PAGE_EDIT_PERMISSION_MESSAGE = "You don't have permission to edit this page, so this diagram can't be saved."

/** Thrown before any write when the person cannot edit the page. Not retried, not kept for a later sync. */
export class NoPageEditPermissionError extends Error {
  constructor(message = NO_PAGE_EDIT_PERMISSION_MESSAGE) {
    super(message)
    this.name = 'NoPageEditPermissionError'
  }
}

export function isNoPageEditPermissionError(error: unknown): error is NoPageEditPermissionError {
  return error instanceof NoPageEditPermissionError || (error as any)?.name === 'NoPageEditPermissionError'
}

/**
 * The save-time check, run by the shared write of an existing diagram. It
 * always asks again (a cached answer may be out of date in either direction)
 * and stores the new answer for the viewer. No account: refused. "unknown"
 * or no page id: allowed, as before.
 */
export async function assertCanEditPageForSave(
  pageId: string | number | undefined | null,
  accountId: string | undefined | null,
  { ask = canEditPage, now = Date.now }: CacheOptions = {},
): Promise<void> {
  if (!accountId) throw new NoPageEditPermissionError()
  if (pageId === undefined || pageId === null || pageId === '') return
  const value = await ask(String(pageId), accountId)
  writeCache(String(pageId), accountId, value, now())
  if (value === 'no') throw new NoPageEditPermissionError()
}
