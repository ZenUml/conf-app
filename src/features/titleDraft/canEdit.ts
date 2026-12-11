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
// and by the Connect MCP button test.
// - "yes" is kept for a day, across page loads.
// - "no" and "unknown" are kept only for the page load that asked: every
//   macro iframe of one page view shares them, and a reload asks again, so
//   someone who was just given edit rights sees Edit on the next load.
// A page load is identified by the iframe's start time (performance.timeOrigin):
// the macro iframes of one view start within a few seconds of each other.
export const CAN_EDIT_PAGE_CACHE_PREFIX = 'zenuml.canEditPage:'
const YES_TTL_MS = 24 * 60 * 60 * 1000
const SAME_LOAD_MS = 5_000

type Ask = (pageId: string, accountId: string) => Promise<PageEditPermission>
interface CacheOptions {
  ask?: Ask
  now?: () => number
  /** This page load's start time; tests pass one. */
  load?: number
}
interface CacheEntry {
  v: PageEditPermission
  at: number
  load?: number
}

function thisLoad(): number {
  try {
    return Math.round(performance.timeOrigin)
  } catch {
    return Date.now()
  }
}

const cacheKey = (pageId: string, accountId: string) => `${CAN_EDIT_PAGE_CACHE_PREFIX}${pageId}:${accountId}`

function readCache(pageId: string, accountId: string, now: number, load: number): PageEditPermission | null {
  try {
    const entry = JSON.parse(localStorage.getItem(cacheKey(pageId, accountId)) || 'null') as CacheEntry | null
    if (!entry) return null
    if (entry.v === 'yes' && now - entry.at < YES_TTL_MS) return 'yes'
    if ((entry.v === 'no' || entry.v === 'unknown') && typeof entry.load === 'number' && Math.abs(entry.load - load) < SAME_LOAD_MS) {
      return entry.v
    }
  } catch {
    // Unreadable or blocked storage: ask instead.
  }
  return null
}

function writeCache(pageId: string, accountId: string, value: PageEditPermission, now: number, load: number): void {
  try {
    const entry: CacheEntry = value === 'yes' ? { v: 'yes', at: now } : { v: value, at: now, load }
    localStorage.setItem(cacheKey(pageId, accountId), JSON.stringify(entry))
  } catch {
    // Best effort.
  }
}

// One request per page and account per page load. Inside one iframe the
// in-flight promise is shared; across the macro iframes of a page (same
// origin) a Web Lock makes the others wait and then read the stored answer.
const inFlight = new Map<string, Promise<PageEditPermission>>()

async function withPageLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as any)?.locks
  if (!locks?.request) return fn()
  try {
    return await locks.request(name, fn)
  } catch {
    return fn()
  }
}

/** The viewer's answer: from the cache when it has one, else one request shared by the page's macros. */
export async function canEditPageCached(
  pageId: string,
  accountId: string,
  { ask = canEditPage, now = Date.now, load = thisLoad() }: CacheOptions = {},
): Promise<PageEditPermission> {
  const cached = readCache(pageId, accountId, now(), load)
  if (cached) return cached
  const key = `${pageId}:${accountId}:${load}`
  const pending = inFlight.get(key)
  if (pending) return pending
  const run = withPageLock(`zenuml-canEditPage:${pageId}:${accountId}`, async () => {
    const again = readCache(pageId, accountId, now(), load)
    if (again) return again
    const value = await ask(pageId, accountId)
    writeCache(pageId, accountId, value, now(), load)
    return value
  }).finally(() => inFlight.delete(key))
  inFlight.set(key, run)
  return run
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

/** The cached answer for a page and account, or null. Never sends a request. */
export function cachedPageEditPermission(
  pageId: string | number | undefined | null,
  accountId: string | undefined | null,
  now: number = Date.now(),
  load: number = thisLoad(),
): PageEditPermission | null {
  if (!accountId || pageId === undefined || pageId === null || pageId === '') return null
  return readCache(String(pageId), accountId, now, load)
}

// Every request that writes diagram content: create (POST), update (PUT) and
// delete of a custom content. Reads (GET) are never gated.
const CUSTOM_CONTENT_PATH = /^(?:\/wiki)?\/api\/v2\/custom-content(?:[/?]|$)/

export function isCustomContentWrite(url: string, method: string | undefined): boolean {
  const m = (method || 'GET').toUpperCase()
  return m !== 'GET' && m !== 'HEAD' && CUSTOM_CONTENT_PATH.test(url)
}

/**
 * Names the page or blog post that holds the diagram on an update body whose
 * wire fields do not (blog-hosted content sends no pageId). A symbol key, so
 * JSON.stringify leaves it out of the request.
 */
export const WRITE_CONTAINER_ID = Symbol('writeContainerId')

/** The page (or blog post) a custom-content write body names; undefined for a space-only create. */
export function customContentWritePageId(data: any): string | undefined {
  const id = data?.[WRITE_CONTAINER_ID] ?? data?.pageId ?? data?.blogPostId
  return id === undefined || id === null || id === '' ? undefined : String(id)
}

// A version-conflict retry writes twice within a second: the second write
// reuses the answer the first one just got instead of asking again.
const WRITE_ANSWER_REUSE_MS = 30_000
const lastWriteAnswer = new Map<string, { v: PageEditPermission; at: number }>()

/**
 * The write-time check, run by every write of diagram content (ApWrapper2
 * request, plus the few writers that call Confluence directly). It asks again
 * (a cached viewer answer may be out of date in either direction) and stores
 * the new answer for the viewer. No account: refused. "unknown" or no page id:
 * allowed, as before.
 */
export async function assertCanEditPageForWrite(
  pageId: string | number | undefined | null,
  accountId: string | undefined | null,
  { ask = canEditPage, now = Date.now, load = thisLoad() }: CacheOptions = {},
): Promise<void> {
  if (!accountId) throw new NoPageEditPermissionError()
  if (pageId === undefined || pageId === null || pageId === '') return
  const key = `${pageId}:${accountId}`
  const recent = lastWriteAnswer.get(key)
  let value: PageEditPermission
  if (recent && recent.v !== 'unknown' && now() - recent.at < WRITE_ANSWER_REUSE_MS) {
    value = recent.v
  } else {
    value = await ask(String(pageId), accountId)
    lastWriteAnswer.set(key, { v: value, at: now() })
    writeCache(String(pageId), accountId, value, now(), load)
  }
  if (value === 'no') throw new NoPageEditPermissionError()
}

/** Test hook: forget the write-time answers. */
export function resetPageEditPermissionForTest(): void {
  lastWriteAnswer.clear()
  inFlight.clear()
}
