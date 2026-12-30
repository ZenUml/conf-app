import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { versionChanges } from './versionChanges'
import VersionSource from './VersionSource.vue'
import { writeClipboard } from '@/utils/clipboard'

vi.mock('@/utils/clipboard', () => ({ writeClipboard: vi.fn() }))

const code = '@startuml\r\n\r\nAlice -> Bob: <img src=x onerror=alert(1)>\r\n@enduml\r\n'
const props = { code, version: 3, language: 'PlantUML' }

afterEach(() => {
  vi.resetAllMocks()
  vi.useRealTimers()
})

describe('VersionSource', () => {
  it('renders numbered read-only source and copies the exact selected version', async () => {
    vi.useFakeTimers()
    vi.mocked(writeClipboard).mockResolvedValue(true)
    const wrapper = mount(VersionSource, { props })

    expect(wrapper.get('.source-meta').text()).toContain('PlantUML · V3')
    expect(wrapper.findAll('.line-number').map((line) => line.text())).toEqual(['1', '2', '3', '4'])
    expect(wrapper.findAll('code').map((line) => line.element.textContent)).toEqual([
      '@startuml',
      '',
      'Alice -> Bob: <img src=x onerror=alert(1)>',
      '@enduml',
    ])
    expect(wrapper.find('img').exists()).toBe(false)

    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(writeClipboard).toHaveBeenCalledWith(code)
    expect(wrapper.emitted('copied')).toEqual([[]])
    expect(wrapper.get('[role="status"]').text()).toBe('Code copied')
    await vi.advanceTimersByTimeAsync(1500)
    expect(wrapper.get('[role="status"]').text()).toBe('')
    wrapper.unmount()
  })

  it('reports clipboard failure and clears stale feedback on version change', async () => {
    vi.mocked(writeClipboard).mockResolvedValueOnce(false)
    const wrapper = mount(VersionSource, { props })

    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toBe('Could not copy code')

    const pane = wrapper.get('[role="region"]').element
    pane.scrollTop = 80
    pane.scrollLeft = 20
    let completeCopy!: (copied: boolean) => void
    vi.mocked(writeClipboard).mockReturnValueOnce(new Promise((resolve) => { completeCopy = resolve }))
    await wrapper.get('button').trigger('click')
    await wrapper.setProps({ version: 2, code: 'next version' })
    completeCopy(true)
    await flushPromises()

    expect(wrapper.emitted('copied')).toBeUndefined()
    expect(wrapper.get('[role="status"]').text()).toBe('')
    expect(pane.scrollTop).toBe(0)
    expect(pane.scrollLeft).toBe(0)
    wrapper.unmount()
  })

  it('shows a unified old-to-new diff and copies only the newer source', async () => {
    const before = 'same\r\nremove one\r\nremove two\r\nend\r\n'
    const after = 'same\nadd one\nend\n'
    const diff = versionChanges(before, after)!
    expect(diff).toMatchObject({ added: 1, removed: 2 })
    expect(diff.edits.map(line => [line.kind, line.number])).toEqual([['removed', 2], ['removed', 3], ['added', 2]])
    const wrapper = mount(VersionSource, {
      props: { ...props, fromVersion: 1, code: after, changes: diff.lines, activeEdit: 1 },
    })
    expect(wrapper.get('.source-meta').text()).toContain('V1 → V3')
    expect(wrapper.get('.active code').text()).toBe('remove two')
    await wrapper.setProps({ activeEdit: 2 })
    expect(wrapper.get('.active code').text()).toBe('add one')
    expect(wrapper.findAll('.line-number').map(line => line.text())).toEqual(['1', '', '', '2', '3'])
    await wrapper.get('button').trigger('click')
    expect(writeClipboard).toHaveBeenCalledWith(after)
    wrapper.unmount()
  })

  it('keeps blank lines and handles identical or empty revisions', () => {
    expect(versionChanges('', '')?.lines).toEqual([])
    expect(versionChanges('a\n\n', 'a\n\n')?.edits).toEqual([])
    expect(versionChanges('', 'a\n\n')?.edits.map(line => line.text)).toEqual(['a', ''])
    expect(versionChanges('x', '')?.removed).toBe(1)
  })
})
