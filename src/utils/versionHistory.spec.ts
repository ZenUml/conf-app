import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canEditPage } from '@/features/titleDraft/canEdit'
import { DataSource, DiagramType, type Diagram } from '@/model/Diagram/Diagram'
import type { ICustomContentV2 } from '@/model/ICustomContent'
import globals from '@/model/globals'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { syncCustomContent } from '@/services/CustomContent'
import { getDiagramData } from '@/model/Diagram/DiagramTypeConfig'
import { getCachedContent, _resetForTesting } from '@/utils/renderCache/contentCacheStore'
import { VersionHistoryError, versionHistory, viewerDiagram } from './versionHistory'

vi.mock('@/features/titleDraft/canEdit', () => ({ canEditPage: vi.fn() }))
vi.mock('@/services/CustomContent', () => ({ syncCustomContent: vi.fn() }))
vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      request: vi.fn(),
      getCustomContentRawById: vi.fn(),
      countMacrosReferencing: vi.fn(),
      putCustomContentAtVersion: vi.fn(),
      updateCustomContentV2: vi.fn(),
    },
  },
}))
vi.mock('@/model/globals/forgeGlobal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/model/globals/forgeGlobal')>()
  return { ...actual, default: { ...actual.default } }
})

const api = vi.mocked(globals.apWrapper)
const permission = vi.mocked(canEditPage)
const sync = vi.mocked(syncCustomContent)
const id = '987654321'
const pageId = '123456789'
const accountId = 'account-1'
const date = '2026-12-11T12:00:00.000Z'
const path = `/api/v2/custom-content/${id}`

const latest: Diagram = {
  id: 'diagram-body-id',
  draftKey: 'current-draft-key',
  diagramType: DiagramType.Sequence,
  code: 'A->B: current',
}
const historical: Diagram = {
  diagramType: DiagramType.Sequence,
  code: 'A->B: historical',
}

function revision(number: number, value: Diagram): ICustomContentV2 {
  return {
    id,
    pageId,
    spaceId: '876543210',
    authorId: accountId,
    createdAt: date,
    title: 'Sample diagram',
    type: 'ac:example:zenuml-content-sequence',
    status: 'current',
    version: { number, createdAt: date, authorId: accountId },
    body: { raw: { value: JSON.stringify(value) } },
    value,
  }
}

const current = revision(4, latest)
const older = revision(2, historical)

beforeEach(() => {
  vi.resetAllMocks()
  _resetForTesting()
  forgeGlobal.forgeContext = { accountId, extension: { content: { id: pageId } }, localId: 'macro-1' }
  api.getCustomContentRawById.mockResolvedValue(current)
  api.request.mockResolvedValue(older)
  api.countMacrosReferencing.mockResolvedValue(1)
  permission.mockResolvedValue('yes')
  sync.mockResolvedValue(undefined)
})

describe('Confluence version reads', () => {
  it('reads current content through its raw getter and fetches only the selected historical body', async () => {
    const history = versionHistory(id)
    expect(await history.read()).toEqual(current)
    expect(api.getCustomContentRawById.mock.calls).toEqual([[id]])
    expect(api.request).not.toHaveBeenCalled()
    expect(await history.read(2)).toEqual(older)
    expect(api.request.mock.calls).toEqual([[`${path}?version=2&body-format=raw`]])
  })

  it('extracts and encodes the next cursor, filters invalid versions and stops a repeated cursor', async () => {
    const version = { number: 4, createdAt: date, authorId: accountId }
    const next = `${path}/versions?limit=50&cursor=a%2Bb%2F%3D`
    api.request
      .mockResolvedValueOnce({ results: [version, null, { number: 0 }], _links: { next } })
      .mockResolvedValueOnce({ results: [{ ...version, number: 2 }], _links: { next } })
    const history = versionHistory(id)
    const first = await history.list()
    expect(first).toEqual({ versions: [version], cursor: 'a+b/=' })
    expect(await history.list(first.cursor)).toEqual({ versions: [{ ...version, number: 2 }], cursor: undefined })
    expect(api.request.mock.calls).toEqual([[`${path}/versions?limit=50`], [`${path}/versions?limit=50&cursor=a%2Bb%2F%3D`]])
  })

  it('loads author names in a single bulk lookup and falls back to public names', async () => {
    const history = versionHistory(id)
    expect(await history.authors([])).toEqual({})
    expect(api.request).not.toHaveBeenCalled()
    api.request.mockResolvedValue({ results: [
      { accountId, displayName: 'Example Author', publicName: 'Example' },
      { accountId: 'account-2', publicName: 'Another Author', accountType: 'app' },
    ] })
    expect(await history.authors([accountId, 'account-2'])).toEqual({
      [accountId]: { name: 'Example Author', isApp: false }, 'account-2': { name: 'Another Author', isApp: true },
    })
    expect(api.request.mock.calls).toEqual([['/api/v2/users-bulk', 'POST', { accountIds: [accountId, 'account-2'] }]])
  })

  it.each([
    ['the wrong id', { ...older, id: '987654322' }],
    ['the wrong version', current],
    ['malformed JSON', { ...older, body: { raw: { value: '{' } } }],
    ['a mismatched source field', { ...older, body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Mermaid, code: 'not Mermaid source' }) } } }],
  ])('rejects a historical response with %s', async (_name, response) => {
    api.request.mockResolvedValue(response)
    await expect(versionHistory(id).read(2)).rejects.toThrow(Error)
  })

  it.each([
    [{ code: 'openapi: 3.0.0\ninfo:\n  title: Sample API', mermaidCode: '' }, DiagramType.OpenApi],
    [{ code: '{"swagger":"2.0"}', diagramType: DiagramType.Unknown }, DiagramType.OpenApi],
    [{ code: 'asyncapi: 3.0.0' }, DiagramType.AsyncApi],
    [{ code: 'openapi: 3.0.0', diagramType: 'openapi' }, DiagramType.OpenApi],
    [{ code: 'asyncapi: 3.0.0', diagramType: 'asyncapi' }, DiagramType.AsyncApi],
    [{ code: 'openapi: Client.request()', diagramType: DiagramType.Sequence }, DiagramType.Sequence],
  ] as const)('resolves the renderer for current and historical %j without changing the source', async (body, expected) => {
    const raw = { raw: { value: JSON.stringify(body) } }
    api.getCustomContentRawById.mockResolvedValue({ ...current, body: raw })
    api.request.mockResolvedValue({ ...older, body: raw })
    const client = versionHistory(id)
    for (const version of [await client.read(), await client.read(2)]) {
      expect(version.value).toMatchObject({ diagramType: expected, code: body.code })
    }
  })

  it('infers the type of legacy source and uses the custom-content source for display', async () => {
    api.request.mockResolvedValue({
      ...older,
      body: { raw: { value: JSON.stringify({ id: 'old-body-id', source: DataSource.MacroBody, isCopy: true, code: 'A->B: legacy' }) } },
    })
    const result = await versionHistory(id).read(2)
    expect(viewerDiagram(result)).toMatchObject({ id, source: DataSource.CustomContent, isCopy: false, diagramType: DiagramType.Sequence, code: 'A->B: legacy' })
  })

  it.each<[Diagram, string]>([
    [{ diagramType: DiagramType.Mermaid, mermaidCode: 'graph TD; A-->B' }, 'graph TD; A-->B'],
    [{ diagramType: DiagramType.PlantUml, plantUmlCode: '@startuml\nA -> B\n@enduml' }, '@startuml\nA -> B\n@enduml'],
    [{ diagramType: DiagramType.Markdown, markdownCode: '# Sample' }, '# Sample'],
    [{ diagramType: DiagramType.OpenApi, code: 'openapi: 3.0.0' }, 'openapi: 3.0.0'],
    [{ diagramType: DiagramType.AsyncApi, code: 'asyncapi: 3.0.0' }, 'asyncapi: 3.0.0'],
    [{ diagramType: DiagramType.Graph, graphEditorMode: 'board', boardGraphXml: '<mxGraphModel/>' }, '<mxGraphModel/>'],
  ])('reads source for %j', async (value, source) => {
    api.request.mockResolvedValue(revision(2, value))
    expect(getDiagramData((await versionHistory(id).read(2)).value)).toBe(source)
  })
})

describe('Confluence restore and undo', () => {
  it('blocks a read-only history before any permission check or write', async () => {
    const history = versionHistory(id, true)
    expect(await history.canRestore(current)).toBe(false)
    await expect(history.restore(2, 4)).rejects.toEqual(new VersionHistoryError('denied'))
    expect(permission).not.toHaveBeenCalled()
    expect(api.getCustomContentRawById).not.toHaveBeenCalled()
    expect(api.putCustomContentAtVersion).not.toHaveBeenCalled()
  })

  it('blocks a reference on a different page even for an editor', async () => {
    api.getCustomContentRawById.mockResolvedValue({ ...current, pageId: '123456780' })
    await expect(versionHistory(id).restore(2, 4)).rejects.toEqual(new VersionHistoryError('denied'))
    expect(permission).not.toHaveBeenCalled()
    expect(api.countMacrosReferencing).not.toHaveBeenCalled()
    expect(api.putCustomContentAtVersion).not.toHaveBeenCalled()
  })

  it.each(['no', 'unknown'] as const)('requires an affirmative edit result, received %s', async (answer) => {
    permission.mockResolvedValue(answer)
    await expect(versionHistory(id).restore(2, 4)).rejects.toEqual(new VersionHistoryError('denied'))
    expect(permission.mock.calls).toEqual([[pageId, accountId]])
    expect(api.putCustomContentAtVersion).not.toHaveBeenCalled()
  })

  it('blocks restore when the same page references the content twice', async () => {
    api.countMacrosReferencing.mockResolvedValue(2)
    await expect(versionHistory(id).restore(2, 4)).rejects.toEqual(new VersionHistoryError('denied'))
    expect(api.countMacrosReferencing.mock.calls).toEqual([[id]])
    expect(api.request).not.toHaveBeenCalled()
    expect(api.putCustomContentAtVersion).not.toHaveBeenCalled()
  })

  it('restores in place and undoes by appending the pre-restore body, preserving the current draft key', async () => {
    const restoredBody = { ...historical, id: latest.id, draftKey: latest.draftKey }
    const restored = revision(5, restoredBody)
    const undone = revision(6, latest)
    api.getCustomContentRawById.mockResolvedValueOnce(current).mockResolvedValueOnce(restored)
    api.request.mockResolvedValueOnce(older).mockResolvedValueOnce(current)
    api.putCustomContentAtVersion.mockResolvedValueOnce(restored).mockResolvedValueOnce(undone)
    const history = versionHistory(id)

    const receipt = await history.restore(2, 4, 'Restore note')
    expect(receipt).toEqual({ contentId: id, restored: 2, previous: 4, version: 5 })
    expect(await history.restore(receipt.previous, receipt.version)).toEqual({ contentId: id, restored: 4, previous: 5, version: 6 })
    expect(api.request.mock.calls).toEqual([[`${path}?version=2&body-format=raw`], [`${path}?version=4&body-format=raw`]])
    expect(api.putCustomContentAtVersion.mock.calls).toEqual([[current, restoredBody, 5, 'Restore note'], [restored, latest, 6, undefined]])
    expect(api.updateCustomContentV2).not.toHaveBeenCalled()
  })

  it('rejects a stale expected version before a historical read or a PUT', async () => {
    await expect(versionHistory(id).restore(2, 3)).rejects.toEqual(new VersionHistoryError('changed'))
    expect(api.request).not.toHaveBeenCalled()
    expect(api.putCustomContentAtVersion).not.toHaveBeenCalled()
  })

  it('does not retry or mirror a version conflict during PUT', async () => {
    api.putCustomContentAtVersion.mockRejectedValue(Object.assign(new Error('version conflict'), { isVersionConflict: true }))
    await expect(versionHistory(id).restore(2, 4)).rejects.toEqual(new VersionHistoryError('changed'))
    expect(api.putCustomContentAtVersion).toHaveBeenCalledTimes(1)
    expect(api.updateCustomContentV2).not.toHaveBeenCalled()
    expect(sync).not.toHaveBeenCalled()
    expect(getCachedContent(id)).toBeUndefined()
  })

  it('keeps a successful restore and cache update when the mirror rejects', async () => {
    const restored = revision(5, historical)
    api.putCustomContentAtVersion.mockResolvedValue(restored)
    sync.mockRejectedValue(new Error('mirror unavailable'))
    await expect(versionHistory(id).restore(2, 4)).resolves.toMatchObject({ contentId: id, version: 5 })
    expect(sync.mock.calls).toEqual([[restored, DiagramType.Sequence, 'macro-1']])
    expect(JSON.parse(getCachedContent(id)!.doc)).toMatchObject({ id, code: historical.code, draftKey: latest.draftKey })
  })
})
