import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock('@/utils/upgradeTracking', () => ({
  trackUpgradeEvent: vi.fn(),
  UpgradeEventName: {
    MODAL_SHOWN: 'upgrade_modal_shown',
    MODAL_DISMISSED: 'upgrade_modal_dismissed',
    ADVOCACY_MESSAGE_COPIED: 'advocacy_message_copied',
    ADVOCACY_DRAFT_PREVIEW_CLICKED: 'advocacy_draft_preview_clicked',
    EXTENSION_REQUEST_CLICKED: 'extension_request_clicked',
  },
  UIComponent: { MODAL: 'modal' },
}))
vi.mock('@/composables/useCustomerSuccessService', () => ({ getUpgradeContext: () => ({}) }))

import { trackUpgradeEvent } from '@/utils/upgradeTracking'
import { useUpgradeTracking } from './useUpgradeTracking'

// docs/analytics/property-naming.md G6 and G13: modal timings are
// `modal_open_duration_ms` (integer milliseconds), and `trigger_source` is gone.
describe('useUpgradeTracking property names', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-05T00:00:00Z'))
    vi.mocked(trackUpgradeEvent).mockClear()
  })
  afterEach(() => vi.useRealTimers())

  function open() {
    const visible = ref(true)
    const tracking = useUpgradeTracking(() => visible.value, () => {}, () => 'page_editor')
    vi.advanceTimersByTime(2500)
    return tracking
  }

  function propsOf(event: string): Record<string, unknown> {
    const call = vi.mocked(trackUpgradeEvent).mock.calls.find(([name]) => name === event)
    expect(call, event).toBeTruthy()
    return call![1] as Record<string, unknown>
  }

  const RETIRED = ['time_spent', 'time_to_decision', 'trigger_source']

  it('upgrade_modal_shown carries action_type and no trigger_source', () => {
    open()
    const props = propsOf('upgrade_modal_shown')
    expect(props.action_type).toBe('page_editor')
    for (const name of RETIRED) expect(props).not.toHaveProperty(name)
  })

  it.each([
    ['upgrade_modal_dismissed', (t: ReturnType<typeof useUpgradeTracking>) => t.handleClose()],
    ['advocacy_message_copied', (t: ReturnType<typeof useUpgradeTracking>) => t.trackAdvocacyCopy()],
    ['advocacy_draft_preview_clicked', (t: ReturnType<typeof useUpgradeTracking>) => t.trackAdvocacyDraftPreviewToggle(true)],
    ['extension_request_clicked', (t: ReturnType<typeof useUpgradeTracking>) => t.trackExtensionRequestClick(true, 'https://example.test')],
  ])('%s sends modal_open_duration_ms as a number of milliseconds', (event, act) => {
    act(open())
    const props = propsOf(event)
    expect(props.modal_open_duration_ms).toBe(2500)
    expect(typeof props.modal_open_duration_ms).toBe('number')
    for (const name of RETIRED) expect(props).not.toHaveProperty(name)
  })
})
