import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DiagramType } from '@/model/Diagram/Diagram'
import type { ICustomContentV2 } from '@/model/ICustomContent'
import { VersionHistoryError, type HistoryClient, type VersionAuthor, type VersionInfo } from '@/utils/versionHistory'
import { publishLoadedDiagram } from '@/utils/viewerLoadOutcome'
import { openModal } from '@/model/globals/forgeGlobal'
import { writeClipboard } from '@/utils/clipboard'
import mixpanel from '@/utils/analytics/mixpanelClient'
import VersionHistory from './VersionHistory.vue'
import VersionActions from './VersionActions.vue'

vi.mock('@/model/globals', () => ({ default: { apWrapper: {} } }))
vi.mock('@/model/globals/forgeGlobal', () => ({ default: {}, openModal: vi.fn() }))
vi.mock('@/services/CustomContent', () => ({ syncCustomContent: vi.fn() }))
vi.mock('@/utils/viewerLoadOutcome', () => ({ publishLoadedDiagram: vi.fn(), publishDiagramAttribution: vi.fn() }))
vi.mock('@/features/titleDraft/canEdit', () => ({ canEditPage: vi.fn() }))
vi.mock('@/utils/clipboard', () => ({ writeClipboard: vi.fn() }))
// Keep the real sampling, enrichment and transport selection in this test.
vi.mock('@/utils/analytics/mixpanelClient', () => ({
  MIXPANEL_RECORDER_SRC: '',
  default: { init: vi.fn(), identify: vi.fn(), register: vi.fn(), unregister: vi.fn(), track: vi.fn() },
}))
vi.mock('@/utils/analytics/sessionReplayFlags', () => ({
  getSessionReplayConfig: async () => ({ percent: 0, source: 'off' }),
}))
vi.mock('@/utils/analytics/clarityReplay', () => ({ startClarityReplay: async () => ({ outcome: 'skipped_surface' }) }))

const info = (number: number) => ({ number, createdAt: '2026-12-10T01:08:00Z', authorId: 'alex' })
const record = (n: number) => ({
  id: '123', version: info(n),
  value: { diagramType: DiagramType.Sequence, code: 'A -> B: version ' + n, title: 'Diagram ' + n },
} as ICustomContentV2)
function history(): HistoryClient {
  return {
    read: vi.fn(async (number = 4) => record(number)),
    list: vi.fn(async () => ({ versions: [2, 4, 1, 3].map(info) })),
    authors: vi.fn(async () => ({ alex: { name: 'Alex Morgan', isApp: false } })),
    canRestore: vi.fn(async () => true),
    restore: vi.fn(async (restored, previous) => ({ contentId: '123', restored, previous, version: previous + 1 })),
  }
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => vi.clearAllMocks())
const stubs = { VersionDiagram: true }
async function start(client = history(), surface: 'viewer' | 'fullscreen' = 'viewer') {
  const wrapper = mount(VersionHistory, { props: { client, surface }, global: { stubs } })
  await flushPromises()
  return wrapper
}

const diff = '[data-testid=version-view-changes]'
const code = '[data-testid=version-mode-code]'
const row = (number: number) => '[data-testid=version-row-' + number + ']'
const confirm = '.confirmation form'
const beacon = { transport: 'sendBeacon', send_immediately: true }
const events = () => vi.mocked(mixpanel.track).mock.calls.map(([name]) => name)
describe('Version history', () => {
  it('leaves the page modal exit to Forge and only offers Back inside the fullscreen viewer', async () => {
    const page = await start()
    expect(page.find('[data-testid=version-close]').exists()).toBe(false)
    expect(page.find('.top h2 button').exists()).toBe(false)
    expect(page.get('.top h2').text()).toBe('Diagram 4')
    page.unmount()

    const fullscreen = await start(history(), 'fullscreen')
    await fullscreen.get('[data-testid=version-close]').trigger('click')
    expect(fullscreen.emitted('close')).toHaveLength(1)
    fullscreen.unmount()
  })

  it('keeps the same panel toggle and selected preview while collapsing and expanding', async () => {
    const w = await start()
    await w.get(row(2)).trigger('click')
    await flushPromises()
    await w.get(code).trigger('click')
    const toggle = w.get('[data-testid=version-panel-close]')
    expect(toggle.attributes()).toMatchObject({
      'aria-expanded': 'true', 'aria-label': 'Collapse version history', title: 'Collapse version history',
    })
    await toggle.trigger('click')
    expect(w.get('[data-testid=version-panel-open]').element).toBe(toggle.element)
    expect(toggle.attributes()).toMatchObject({
      'aria-expanded': 'false', 'aria-label': 'Expand version history', title: 'Expand version history',
    })
    expect(w.find('aside').exists()).toBe(false)
    await toggle.trigger('click')
    expect(w.get(row(2)).attributes('aria-current')).toBe('true')
    expect(w.get(code).attributes('aria-pressed')).toBe('true')
    expect(w.emitted('close')).toBeUndefined()
    w.unmount()
  })

  it('tracks the first successful load, explicit mode switches, selections and successful copies', async () => {
    const client = history()
    vi.mocked(client.list).mockRejectedValueOnce(new Error('unavailable'))
    const w = await start(client)
    expect(mixpanel.track).not.toHaveBeenCalled()
    await w.get('.status button').trigger('click')
    await flushPromises()
    expect(mixpanel.track).toHaveBeenCalledWith('version_history_opened', expect.objectContaining({
      feature_area: 'macro', surface: 'viewer', macro_type: 'sequence', custom_content_id: '123',
      version_number: 4, latest_version_number: 4, is_historical: false, version_history_mode: 'diagram',
    }), beacon)
    await w.get(row(4)).trigger('click')
    await w.get(code).trigger('click')
    await w.get(code).trigger('click')
    await w.get(row(3)).trigger('click')
    await flushPromises()
    vi.mocked(writeClipboard).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await w.get('.copy-button').trigger('click')
    await flushPromises()
    expect(events()).not.toContain('version_history_code_copied')
    await w.get('.copy-button').trigger('click')
    await flushPromises()
    expect(mixpanel.track).toHaveBeenCalledWith('version_history_code_copied', expect.objectContaining({
      version_number: 3, latest_version_number: 4, is_historical: true, version_history_mode: 'code',
    }), beacon)
    await w.get(diff).trigger('click')
    await flushPromises()
    await w.get(row(4)).trigger('click')
    await flushPromises()
    expect(mixpanel.track).toHaveBeenCalledWith('version_history_mode_changed', expect.objectContaining({
      previous_version_history_mode: 'code', version_history_mode: 'diff', version_number: 3,
    }), beacon)
    expect(events()).toEqual([
      'version_history_opened', 'version_history_mode_changed', 'version_history_selected',
      'version_history_code_copied', 'version_history_mode_changed', 'version_history_selected',
    ])
    expect(mixpanel.track).toHaveBeenLastCalledWith('version_history_selected', expect.objectContaining({
      version_number: 4, version_history_mode: 'diff', is_historical: false, comparison_from_version: 3, version_comparison_type: 'previous',
    }), beacon)
    expect(JSON.stringify(vi.mocked(mixpanel.track).mock.calls)).not.toMatch(/A -> B|Diagram [0-9]|alex/i)
    w.unmount()
  })

  it('compares against the preceding revision and uses arrows only to navigate code edits', async () => {
    const client = history()
    const w = await start(client)
    expect(client.read).toHaveBeenCalledTimes(1)
    expect(w.get(row(4)).text()).toContain('Alex Morgan')
    expect(w.get(diff).attributes('aria-checked')).toBe('false')
    await w.get(diff).trigger('click')
    await flushPromises()
    expect(w.get('.source-meta').text()).toContain('V3 → V4')
    expect(w.find('version-diagram-stub').exists()).toBe(false)
    await w.trigger('keydown', { key: 'ArrowDown' })
    expect(w.get('.active code').text()).toContain('version 3')
    await w.trigger('keydown', { key: 'ArrowUp' })
    expect(w.get('.active code').text()).toContain('version 4')
    expect(w.get(row(4)).attributes('aria-current')).toBe('true')
    await w.get(row(3)).trigger('click')
    await flushPromises()
    expect(w.get('.source-meta').text()).toContain('V2 → V3')
    await w.get(row(1)).trigger('click')
    await flushPromises()
    expect(w.get(code).attributes('aria-pressed')).toBe('true')
    expect(w.get(diff).attributes('disabled')).toBeDefined()
    expect(w.find('.added').exists()).toBe(false)
    expect(client.restore).not.toHaveBeenCalled()
    await w.trigger('cancel')
    expect(w.emitted('close')).toHaveLength(1)
    w.unmount()
  })

  it('selects any two revisions, orders them, and returns to the prior preview', async () => {
    const w = await start()
    await w.get(row(2)).trigger('click')
    await flushPromises()
    await w.get('[data-testid=version-menu-1]').trigger('click')
    await w.get('.popup button').trigger('click')
    expect(w.get(row(1)).attributes('aria-checked')).toBe('true')
    expect(w.get(row(4)).attributes('aria-checked')).toBe('true')
    expect(w.get(row(3)).attributes('disabled')).toBeDefined()
    await w.get(row(4)).trigger('click')
    expect(w.get('[data-testid=version-compare]').attributes('disabled')).toBeDefined()
    await w.get(row(3)).trigger('click')
    await w.get('[data-testid=version-compare]').trigger('click')
    await flushPromises()
    expect(w.get('.source-meta').text()).toContain('V1 → V3')
    expect(w.get('.summary').text()).toContain('1 added · 1 removed')
    expect(w.find('[data-testid=version-mode-diagram]').exists()).toBe(false)
    expect(w.find('.restore').exists()).toBe(false)
    expect(mixpanel.track).toHaveBeenLastCalledWith('version_history_mode_changed', expect.objectContaining({
      version_history_mode: 'diff', version_number: 3, comparison_from_version: 1, version_comparison_type: 'custom',
    }), beacon)
    await w.get('[data-testid=version-panel-close]').trigger('click')
    expect(w.find('aside').exists()).toBe(false)
    await w.get('[data-testid=version-panel-open]').trigger('click')
    await w.findAll('.summary button')[1].trigger('click')
    expect(w.get('.active code').text()).toContain('version 3')
    await w.get('[data-testid=version-done]').trigger('click')
    await flushPromises()
    expect(w.get(row(2)).attributes('aria-current')).toBe('true')
    expect(w.find('version-diagram-stub').exists()).toBe(true)
    w.unmount()
  })

  it('requires confirmation for restore from the row menu and keeps comments out of analytics', async () => {
    const client = history()
    const w = await start(client)
    await w.get('[data-testid=version-menu-2]').trigger('click')
    await w.findAll('.popup button')[1].trigger('click')
    expect(client.restore).not.toHaveBeenCalled()
    expect(w.get('input').element.value).toBe('Restored from version 2')
    await w.get('input').setValue('private note')
    await w.get(confirm).trigger('submit')
    await flushPromises()
    expect(client.restore).toHaveBeenCalledWith(2, 4, 'private note')
    expect(JSON.stringify(vi.mocked(mixpanel.track).mock.calls)).not.toContain('private note')
    w.unmount()
  })

  it('sends an explicit empty comment when the editor clears the default', async () => {
    const client = history()
    const w = await start(client)
    await w.get(row(2)).trigger('click')
    await flushPromises()
    await w.get('.restore').trigger('click')
    await w.get('input').setValue('  ')
    await w.get(confirm).trigger('submit')
    await flushPromises()
    expect(client.restore).toHaveBeenCalledWith(2, 4, '')
    w.unmount()
  })

  it('opens a linked pair directly, and copies a URL containing just the comparison selection', async () => {
    const client = history()
    const linkBase = 'https://example.com/wiki/demo?zenumlDiagram=123&zenumlLocal=macro'
    const w = mount(VersionHistory, {
      props: { client, linkBase, initial: { from: 1, to: 3 }, surface: 'viewer' }, global: { stubs },
    })
    await flushPromises()
    expect(w.get('.source-meta').text()).toContain('V1 → V3')
    vi.mocked(writeClipboard).mockResolvedValueOnce(true)
    await w.get('[data-testid=version-copy-link]').trigger('click')
    expect(writeClipboard).toHaveBeenCalledWith(linkBase + '&zenumlHistory=1-3')
    expect(events()).toEqual(['version_history_opened'])
    await w.trigger('cancel')
    await flushPromises()
    expect(w.get(row(4)).attributes('aria-current')).toBe('true')
    w.unmount()
  })

  it('finds a previous available revision beyond multiple list pages for a linked preview', async () => {
    const client = history()
    vi.mocked(client.read).mockResolvedValueOnce(record(20))
    vi.mocked(client.list)
      .mockResolvedValueOnce({ versions: [info(20)], cursor: 'second' })
      .mockResolvedValueOnce({ versions: [info(19)], cursor: 'third' })
      .mockResolvedValueOnce({ versions: [info(10), info(8)] })
    const w = mount(VersionHistory, { props: { client, initial: { to: 10 }, surface: 'viewer' }, global: { stubs } })
    await flushPromises()
    expect(w.get(row(10)).attributes('aria-current')).toBe('true')
    await w.get(diff).trigger('click')
    await flushPromises()
    expect(w.get('.source-meta').text()).toContain('V8 → V10')
    expect(client.read).toHaveBeenCalledTimes(3)
    w.unmount()
  })

  it('never exposes code or comparison on Graph', async () => {
    const client = history()
    const graph = record(4)
    graph.value.diagramType = DiagramType.Graph
    vi.mocked(client.read).mockResolvedValueOnce(graph)
    const w = await start(client)
    expect(w.find(code).exists()).toBe(false)
    expect(w.find(diff).exists()).toBe(false)
    await w.get('[data-testid=version-menu-2]').trigger('click')
    expect(w.get('.popup').text()).toBe('Restore')
    w.unmount()
  })

  it('ignores a slow response after selecting a different version and disables restore during loading', async () => {
    const client = history()
    const w = await start(client)
    let finish!: (body: ICustomContentV2) => void
    vi.mocked(client.read).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await w.get(row(3)).trigger('click')
    expect(w.get('.restore').attributes('disabled')).toBeDefined()
    await w.get(row(2)).trigger('click')
    await flushPromises()
    finish(record(3))
    await flushPromises()
    expect(w.get('h2').text()).toBe('Diagram 2')
    await w.get('.restore').trigger('click')
    await w.get(confirm).trigger('submit')
    await flushPromises()
    expect(client.restore).toHaveBeenCalledWith(2, 4, 'Restored from version 2')
    expect(w.emitted('close')?.[0][0]).toMatchObject({ restored: 2, version: 5 })
    expect(events()).toEqual(['version_history_opened', 'version_history_selected', 'version_restore_succeeded'])
    expect(mixpanel.track).toHaveBeenCalledWith('version_history_selected', expect.objectContaining({ version_number: 2 }), beacon)
    expect(mixpanel.track).toHaveBeenLastCalledWith('version_restore_succeeded', expect.objectContaining({
      restore_action: 'restore', version_number: 2, latest_version_number: 4, saved_version_number: 5,
    }), beacon)
    w.unmount()
  })

  it('normalizes the macro type and counts only the successful retry of a failed selection', async () => {
    const client = history()
    const current = record(4)
    current.value.diagramType = DiagramType.OpenApi
    vi.mocked(client.read).mockResolvedValueOnce(current).mockRejectedValueOnce(new Error('read failed'))
    const w = await start(client)
    await w.get(row(3)).trigger('click')
    await flushPromises()
    expect(events()).toEqual(['version_history_opened'])
    await w.get(row(3)).trigger('click')
    await flushPromises()
    expect(events()).toEqual(['version_history_opened', 'version_history_selected'])
    expect(mixpanel.track).toHaveBeenLastCalledWith('version_history_selected', expect.objectContaining({
      macro_type: 'openapi', version_number: 3,
    }), beacon)
    w.unmount()
  })

  it('hands the restore result to the SDK before closing and still closes if the SDK throws', async () => {
    const w = await start()
    await w.get(row(2)).trigger('click')
    await flushPromises()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    let closedWhenSent = false
    vi.mocked(mixpanel.track).mockImplementationOnce(() => {
      closedWhenSent = !!w.emitted('close')
      throw new Error('SDK unavailable')
    })
    try {
      await w.get('.restore').trigger('click')
      await w.get(confirm).trigger('submit')
      await flushPromises()
      expect(events()).toEqual(['version_history_opened', 'version_history_selected', 'version_restore_succeeded'])
      expect(closedWhenSent).toBe(false)
      expect(w.emitted('close')?.[0][0]).toMatchObject({ restored: 2, version: 5 })
    } finally {
      log.mockRestore()
      w.unmount()
    }
  })

  it('offers code on first save and permits read-only comparison after loading an older page', async () => {
    const client = history()
    vi.mocked(client.canRestore).mockResolvedValue(false)
    vi.mocked(client.list).mockResolvedValueOnce({ versions: [info(4)] })
    const first = await start(client)
    expect(first.text()).toContain('No earlier versions yet.')
    expect(first.get(code).attributes('disabled')).toBeUndefined()
    first.unmount()
    vi.mocked(client.list).mockResolvedValueOnce({ versions: [info(4)], cursor: 'next' })
    const w = await start(client)
    await w.get(diff).trigger('click')
    await flushPromises()
    expect(client.list).toHaveBeenLastCalledWith('next')
    expect(w.text()).toContain('View only')
    expect(w.find('.restore').exists()).toBe(false)
    expect(w.get('.source-meta').text()).toContain('V3 → V4')
    w.unmount()
  })

  describe('on a diagram converted from Lite', () => {
    const maker = { name: 'Original Maker', isApp: false }
    const app = { name: 'ZenUML app', isApp: true }
    const alex = { name: 'Alex Morgan', isApp: false }
    const by = (number: number, authorId: string) => ({ ...info(number), authorId })
    function converted(liteSource: object | undefined, versions: VersionInfo[], people: Record<string, VersionAuthor>) {
      const client = history()
      vi.mocked(client.read).mockImplementation(async (number = versions[0].number) => {
        const latest = record(number)
        return { ...latest, version: versions.find(v => v.number === number)!, value: { ...latest.value, liteSource } } as ICustomContentV2
      })
      vi.mocked(client.list).mockResolvedValue({ versions })
      vi.mocked(client.authors).mockImplementation(async ids => Object.fromEntries(ids.filter(id => people[id]).map(id => [id, people[id]])))
      return client
    }
    const comments = (w: Awaited<ReturnType<typeof start>>) => w.findAll('.versions .comment').map(c => c.text())
    const source = { contentId: '9', version: 3, authorId: 'maker' }
    const edited = [by(2, 'alex'), by(1, 'app')]

    it.each([
      ['names the maker', source, edited, { app, maker, alex }, ['Converted from ZenUML Lite. Created by Original Maker.']],
      ['leaves out a maker without a profile', source, edited, { app, alex }, ['Converted from ZenUML Lite.']],
      ['leaves out a maker that an older conversion did not record', { contentId: '9', version: 3 }, edited, { app, alex }, ['Converted from ZenUML Lite.']],
      ['says nothing without a Lite source', undefined, edited, { app, maker, alex }, []],
      ['says nothing when a person wrote version 1, as on a copied page', source, [by(1, 'alex')], { maker, alex }, []],
      ['says nothing when the writer of version 1 is unknown', source, edited, {}, []],
    ])('%s', async (_case, liteSource, versions, people, expected) => {
      const w = await start(converted(liteSource, versions, people))
      expect(comments(w)).toEqual(expected)
      if (expected.length) {
        expect(w.get(row(1)).text()).toContain(expected[0])
        expect(w.get(row(1) + ' .name').text()).toBe('ZenUML app')
      }
      w.unmount()
    })

    it('waits until version 1 is loaded', async () => {
      const client = converted(source, edited, { app, maker, alex })
      vi.mocked(client.list).mockResolvedValueOnce({ versions: [by(2, 'alex')], cursor: 'next' })
      const w = await start(client)
      expect(comments(w)).toEqual([])
      expect(client.authors).toHaveBeenCalledExactlyOnceWith(['alex'])
      await w.get('.more').trigger('click')
      await flushPromises()
      expect(comments(w)).toEqual(['Converted from ZenUML Lite. Created by Original Maker.'])
      w.unmount()
    })
  })

  it('prevents a second write and requests a fresh baseline on conflict', async () => {
    const client = history()
    const w = await start(client)
    await w.get(row(2)).trigger('click')
    await flushPromises()
    vi.mocked(client.restore).mockRejectedValueOnce(new VersionHistoryError('changed'))
    await w.get('.restore').trigger('click')
    await w.get(confirm).trigger('submit')
    await flushPromises()
    expect(w.text()).toContain('Reload history')
    expect(w.get('.restore').attributes('disabled')).toBeDefined()
    expect(w.emitted('close')).toBeUndefined()
    await w.get('.status button').trigger('click')
    await flushPromises()
    expect(w.get('h2').text()).toBe('Diagram 4')
    expect(events()).toEqual(['version_history_opened', 'version_history_selected', 'version_restore_failed'])
    expect(mixpanel.track).toHaveBeenLastCalledWith('version_restore_failed', expect.objectContaining({
      restore_action: 'restore', failure_reason: 'changed', version_number: 2, latest_version_number: 4,
    }), beacon)
    w.unmount()
  })

  it.each([
    [new VersionHistoryError('denied'), 'denied'],
    [new Error('private response body'), 'unknown'],
  ] as const)('classifies fullscreen restore errors without sending the exception (%s)', async (error, reason) => {
    const client = history()
    vi.mocked(client.restore).mockRejectedValueOnce(error)
    const w = await start(client, 'fullscreen')
    await w.get(row(2)).trigger('click')
    await flushPromises()
    await w.get('.restore').trigger('click')
    await w.get(confirm).trigger('submit')
    await flushPromises()
    expect(events()).toEqual(['version_history_opened', 'version_history_selected', 'version_restore_failed'])
    expect(mixpanel.track).toHaveBeenLastCalledWith('version_restore_failed', expect.objectContaining({
      surface: 'fullscreen', restore_action: 'restore', failure_reason: reason,
    }))
    expect(JSON.stringify(vi.mocked(mixpanel.track).mock.calls)).not.toContain(error.message)
    w.unmount()
  })

  it('opens the inline Forge modal with ids only, publishes the fresh diagram and undoes against the saved revision', async () => {
    const client = history()
    vi.mocked(client.read).mockResolvedValueOnce(record(5)).mockResolvedValueOnce(record(6))
    const w = mount(VersionActions, { props: { contentId: '123', inPlace: false, readOnly: false, client } })
    const options = vi.mocked(openModal).mock.calls[0][0]
    expect(options.context).toEqual({ macroMode: 'versions', customContentId: '123', readOnly: false })
    await options.onClose({ contentId: '123', restored: 2, previous: 4, version: 5 })
    expect(publishLoadedDiagram).toHaveBeenCalledWith(expect.objectContaining({ title: 'Diagram 5', id: '123' }))
    expect(document.body.textContent).toContain('Restored version 2 as version 5.')
    document.querySelector<HTMLButtonElement>('.version-notice button')!.click()
    await flushPromises()
    expect(client.restore).toHaveBeenCalledWith(4, 5, 'Undid restore')
    expect(document.body.textContent).toContain('Restore undone.')
    expect(publishLoadedDiagram).toHaveBeenCalledTimes(2)
    expect(events()).toEqual(['version_restore_undone'])
    expect(mixpanel.track).toHaveBeenCalledWith('version_restore_undone', expect.objectContaining({
      surface: 'viewer', restore_action: 'undo', version_number: 4, latest_version_number: 5, saved_version_number: 6,
    }), beacon)
    w.unmount()
  })

  it('distinguishes a failed Undo from a failed restore in the fullscreen viewer', async () => {
    const client = history()
    const w = mount(VersionActions, {
      props: { contentId: '123', inPlace: true, readOnly: false, client }, global: { stubs },
    })
    await flushPromises()
    await w.get(row(2)).trigger('click')
    await flushPromises()
    vi.mocked(client.read).mockResolvedValueOnce(record(5))
    await w.get('.restore').trigger('click')
    await w.get(confirm).trigger('submit')
    await flushPromises()
    vi.mocked(client.restore).mockRejectedValueOnce(new VersionHistoryError('changed'))
    document.querySelector<HTMLButtonElement>('.version-notice button')!.click()
    await flushPromises()
    expect(events()).toEqual(['version_history_opened', 'version_history_selected', 'version_restore_succeeded', 'version_restore_failed'])
    expect(mixpanel.track).toHaveBeenLastCalledWith('version_restore_failed', expect.objectContaining({
      surface: 'fullscreen', restore_action: 'undo', failure_reason: 'changed', version_number: 4, latest_version_number: 5,
    }))
    w.unmount()
  })
})
