import { fetchUsersByAccountId } from '@/model/permissions/fetchUsersByAccountId'
import { inferLegacyDiagramType, inferLegacySpecType } from '@/model/Diagram/legacyDiagramType'
import { DataSource, DiagramType, type Diagram } from '@/model/Diagram/Diagram'
import { getDiagramConfig, getDiagramData } from '@/model/Diagram/DiagramTypeConfig'
import type { ICustomContentV2 } from '@/model/ICustomContent'
import { attributionFromCustomContent } from '@/model/DiagramAttribution'
import globals from '@/model/globals'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { canEditPage } from '@/features/titleDraft/canEdit'
import { customContentContainerId } from '@/utils/customContentContainer'
import { isUsablePageId } from '@/utils/pageId'
import { isValidCustomContentId } from '@/utils/customContentId'
import { putCachedContent } from '@/utils/renderCache/contentCacheStore'
import { normalizeCompressedGraphDoc } from '@/utils/viewerLoadOutcome'
import { syncCustomContent } from '@/services/CustomContent'

export interface VersionInfo {
  number: number
  createdAt: string
  authorId: string
  message?: string
}
export interface VersionAuthor {
  name?: string
  isApp: boolean
}
export interface RestoreReceipt {
  contentId: string
  previous: number
  restored: number
  version: number
}
export interface HistoryClient {
  read(version?: number): Promise<ICustomContentV2>
  list(cursor?: string): Promise<{ versions: VersionInfo[], cursor?: string }>
  authors(ids: string[]): Promise<Record<string, VersionAuthor>>
  canRestore(current: ICustomContentV2): Promise<boolean>
  restore(selected: number, expected: number, comment?: string): Promise<RestoreReceipt>
}

export class VersionHistoryError extends Error {
  constructor(readonly reason: 'changed' | 'denied') {
    super(reason === 'changed' ? 'Version changed' : 'Restore denied')
  }
}

function validNumber(n: unknown): n is number {
  return Number.isSafeInteger(n) && Number(n) > 0
}

function parse(id: string, raw: ICustomContentV2, version?: number): ICustomContentV2 {
  if (String(raw?.id) !== id || !validNumber(raw.version?.number)
    || (version !== undefined && raw.version.number !== version)) throw new Error('Unexpected content version')
  const value: Diagram = JSON.parse(raw.body.raw.value)
  // Legacy API specs and Sequence share the code field. History has its own
  // API renderers, so resolve specs before the generic text-DSL fallback.
  if (!value?.diagramType || value.diagramType === DiagramType.Unknown) {
    const inferred = inferLegacySpecType(value) ?? inferLegacyDiagramType(value)
    if (!inferred) throw new Error('Invalid diagram')
    value.diagramType = inferred
  } else if (value.diagramType.toLowerCase() === 'openapi') {
    value.diagramType = DiagramType.OpenApi
  } else if (value.diagramType.toLowerCase() === 'asyncapi') {
    value.diagramType = DiagramType.AsyncApi
  }
  const field = getDiagramConfig(value?.diagramType)?.dataField
    ?? (value?.diagramType === DiagramType.AsyncApi ? 'code' : undefined)
  if (!field || (typeof value[field as keyof Diagram] !== 'string'
    && !(value.diagramType === DiagramType.Graph && typeof value.boardGraphXml === 'string'))) {
    throw new Error('Invalid diagram')
  }
  const diagram = normalizeCompressedGraphDoc(value)
  if (!diagram || typeof getDiagramData(diagram) !== 'string') throw new Error('Invalid source')
  return { ...raw, value: diagram }
}

export function viewerDiagram(record: ICustomContentV2): Diagram {
  return { ...record.value, id: String(record.id), source: DataSource.CustomContent, isCopy: false }
}

// Version bodies stay in Confluence. Fetch only the selected revision; a
// modal close passes revision numbers to the opener, never the source text.
export function versionHistory(id: string, readOnly = false): HistoryClient {
  if (!isValidCustomContentId(id)) throw new Error('Missing content id')
  const api = globals.apWrapper
  const path = '/api/v2/custom-content/' + encodeURIComponent(id)
  async function read(version?: number) {
    if (version !== undefined && !validNumber(version)) throw new Error('Invalid version')
    const raw = version === undefined
      ? await api.getCustomContentRawById(id)
      : await api.request(path + '?version=' + version + '&body-format=raw')
    return parse(id, raw, version)
  }
  async function canRestore(current: ICustomContentV2) {
    const { accountId, extension } = forgeGlobal.forgeContext ?? {}
    const pageId = extension?.content?.id
    if (readOnly || !accountId || !isUsablePageId(pageId) || current.status !== 'current'
      || String(customContentContainerId(current)) !== String(pageId)) return false
    return (await canEditPage(String(pageId), accountId)) === 'yes'
  }
  return {
    read, canRestore,
    async list(cursor) {
      const params = new URLSearchParams({ limit: '50' })
      if (cursor) params.set('cursor', cursor)
      const data = await api.request(path + '/versions?' + params)
      if (!Array.isArray(data?.results)) throw new TypeError('Cannot load version history')
      const versions = data.results.filter((v: VersionInfo) => validNumber(v?.number))
      const next = data._links?.next
      const nextCursor = next ? new URL(next, location.origin).searchParams.get('cursor') : null
      return { versions, cursor: nextCursor && nextCursor !== cursor ? nextCursor : undefined }
    },
    async authors(accountIds) {
      const users = await fetchUsersByAccountId(api, accountIds)
      return Object.fromEntries(Array.from(users, ([id, user]) => [id, { name: user.displayName || user.publicName, isApp: user.accountType === 'app' }]))
    },
    async restore(selected, expected, comment) {
      if (readOnly || !validNumber(selected) || !validNumber(expected) || selected >= expected) throw new VersionHistoryError('denied')
      const current = await read()
      if (current.version.number !== expected) throw new VersionHistoryError('changed')
      if (!await canRestore(current) || await api.countMacrosReferencing(id) !== 1) throw new VersionHistoryError('denied')
      const target = await read(selected)
      if (target.type !== current.type) throw new VersionHistoryError('denied')
      const body = { ...target.value }
      // A revision predating the draft-key migration must not detach the
      // macro from its current identity when restored.
      if (current.value.draftKey) body.draftKey = current.value.draftKey
      else delete body.draftKey
      if (current.value.id) body.id = current.value.id
      else delete body.id
      let saved
      try {
        // Do not use updateCustomContentV2: its conflict retry can overwrite a
        // newer edit. Undo has the exact same optimistic version precondition.
        saved = await api.putCustomContentAtVersion(current, body, expected + 1, comment)
      } catch (error) {
        if ((error as { isVersionConflict?: boolean })?.isVersionConflict) throw new VersionHistoryError('changed')
        throw error
      }
      if (String(saved.id) !== id || saved.version?.number !== expected + 1) throw new VersionHistoryError('changed')
      putCachedContent(id, JSON.stringify(viewerDiagram({ ...current, value: body })), attributionFromCustomContent({ ...saved, value: body }))
      void syncCustomContent(saved, body.diagramType, forgeGlobal.forgeContext?.localId || '').catch(() => {})
      return { contentId: id, previous: expected, restored: selected, version: saved.version.number }
    },
  }
}
