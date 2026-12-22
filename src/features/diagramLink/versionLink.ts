export type VersionSelection = { from?: number, to: number }
interface LinkContext {
  siteUrl?: string
  localId?: string
  extension?: { location?: string, content?: { id?: string }, modal?: { macroMode?: string, historyPage?: string } }
}

// Only carry the page address and macro instance across the fullscreen boundary.
// Never copy the original query (which can contain unrelated share parameters).
export function historyPage(context?: LinkContext): string | undefined {
  if (!context?.localId) return
  const { location, content } = context.extension ?? {}
  try {
    const url = location ? new URL(location) : new URL('/wiki/pages/viewpage.action', context.siteUrl)
    if (url.protocol !== 'https:' || url.username || url.password) return
    if (context.siteUrl && url.origin !== new URL(context.siteUrl).origin) return
    const pageId = content?.id ?? url.searchParams.get('pageId')
    url.search = url.hash = ''
    if (url.pathname.endsWith('/viewpage.action')) {
      if (!pageId) return
      url.searchParams.set('pageId', pageId)
    }
    url.searchParams.set('zenumlLocal', context.localId)
    return url.href
  } catch { return undefined }
}

export function historyLinkBase(context: LinkContext | undefined, id: string) {
  const page = context?.extension?.modal?.historyPage ?? historyPage(context)
  if (!page) return
  const url = new URL(page)
  url.searchParams.set('zenumlDiagram', id)
  return url.href
}

export function versionLink(base: string, { from, to }: VersionSelection) {
  const url = new URL(base)
  url.searchParams.set('zenumlHistory', from ? from + '-' + to : String(to))
  return url.href
}

export function linkedVersion(context: LinkContext | undefined, id: string): VersionSelection | undefined {
  const location = context?.extension?.location
  if (!context?.localId || context.extension?.modal?.macroMode || !location?.includes('zenumlHistory=')) return
  try {
    const params = new URL(location).searchParams
    if (params.get('zenumlDiagram') !== id || params.get('zenumlLocal') !== context.localId) return
    const match = /^(?:([1-9]\d*)-)?([1-9]\d*)$/.exec(params.get('zenumlHistory') ?? '')
    if (!match) return
    const to = Number(match[2])
    const from = Number(match[1] ?? 0)
    if (!Number.isSafeInteger(to) || from >= to) return
    return from ? { from, to } : { to }
  } catch { return undefined }
}
