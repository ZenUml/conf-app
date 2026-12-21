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
// - Every page load asks once; every macro iframe of that view shares the
//   answer. Edit, rename and the sync status all follow it.
// - A "yes" from an earlier load (kept a day) is only shown until this load's
//   answer arrives, so an editor sees Edit at once. A "no" replaces it.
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

function readEntry(pageId: string, accountId: string): CacheEntry | null {
  try {
    return JSON.parse(localStorage.getItem(cacheKey(pageId, accountId)) || 'null') as CacheEntry | null
  } catch {
    return null // Unreadable or blocked storage: ask instead.
  }
}

/** The answer this page load already got (any macro of the view), or null. */
function thisLoadAnswer(entry: CacheEntry | null, load: number): PageEditPermission | null {
  return entry && typeof entry.load === 'number' && Math.abs(entry.load - load) < SAME_LOAD_MS ? entry.v : null
}

function writeCache(pageId: string, accountId: string, value: PageEditPermission, now: number, load: number): void {
  try {
    const entry: CacheEntry = { v: value, at: now, load }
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

/**
 * This page load's answer: one request per page load, shared by the page's
 * macros. A "yes" from an earlier load is not an answer for this one.
 */
export async function canEditPageCached(
  pageId: string,
  accountId: string,
  { ask = canEditPage, now = Date.now, load = thisLoad() }: CacheOptions = {},
): Promise<PageEditPermission> {
  const answered = thisLoadAnswer(readEntry(pageId, accountId), load)
  if (answered) return answered
  const key = `${pageId}:${accountId}:${load}`
  const pending = inFlight.get(key)
  if (pending) return pending
  const run = withPageLock(`zenuml-canEditPage:${pageId}:${accountId}`, async () => {
    const again = thisLoadAnswer(readEntry(pageId, accountId), load)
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

/**
 * What to show before this load's answer arrives, without a request: this
 * load's answer if a macro already got it, else a "yes" from an earlier load
 * (so an editor sees Edit at once), else null.
 */
export function cachedPageEditPermission(
  pageId: string | number | undefined | null,
  accountId: string | undefined | null,
  now: number = Date.now(),
  load: number = thisLoad(),
): PageEditPermission | null {
  if (!accountId || pageId === undefined || pageId === null || pageId === '') return null
  const entry = readEntry(String(pageId), accountId)
  const answered = thisLoadAnswer(entry, load)
  if (answered) return answered
  return entry?.v === 'yes' && now - entry.at < YES_TTL_MS ? 'yes' : null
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
