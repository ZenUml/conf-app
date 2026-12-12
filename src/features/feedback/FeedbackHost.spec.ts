import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { computed, markRaw, reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import FeedbackHost from './FeedbackHost.vue'
import feedbackHostSource from './FeedbackHost.vue?raw'
import type { FeedbackContext } from './feedbackSession'
import { getSessionReplayId, registerAnalyticsSuperProperties, trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
  getSessionReplayId: vi.fn().mockResolvedValue(undefined),
  registerAnalyticsSuperProperties: vi.fn().mockResolvedValue(undefined),
}))

const context: FeedbackContext = {
  surface: 'viewer', hostModule: 'zenuml-macro', diagramType: 'mermaid', diagramTitle: 'Example',
  userAccountId: 'account-example', clientDomain: 'example-tenant', spaceName: 'Example space',
  macroUuid: 'macro-example', contentId: 'content-example', customContentId: 'custom-content-example',
}
const wrappers: VueWrapper[] = []
function show(options: { props: Record<string, unknown>; attachTo?: Element | string }): VueWrapper {
  const wrapper = mount(FeedbackHost as never, options) as VueWrapper
  wrappers.push(wrapper)
  return wrapper
}

describe('FeedbackHost', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    vi.useRealTimers()
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }))
  })
  afterEach(() => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps an icon trigger visible and expands it on edge hover or keyboard focus', async () => {
    const wrapper = show({ props: { context, openViewModal: vi.fn() } })
    const trigger = wrapper.get('[data-testid="feedback-trigger"]')
    expect(trigger.classes()).toContain('edge-trigger')
    expect(trigger.get('svg path').attributes('d')).toContain('M8.625 12')
    expect(wrapper.get('[data-testid="feedback-edge"]').classes()).not.toContain('revealed')
    expect(trigger.attributes('aria-label')).toBe('Send feedback')
    await trigger.trigger('focusin')
    expect(wrapper.get('[data-testid="feedback-edge"]').classes()).toContain('revealed')
  })

  // jsdom has no layout or hit-testing and does not apply scoped SFC styles, so the hit-area
  // contract is asserted on the component source, the same way ConnectPanel.spec.ts does.
  it('limits the edge hit area to the visible trigger so clicks beside it reach the UI underneath', () => {
    const edgeRule = feedbackHostSource.match(/\.feedback-edge\s*\{([^}]*)\}/)?.[1] ?? ''
    const triggerRule = feedbackHostSource.match(/\.edge-trigger\s*\{([^}]*)\}/)?.[1] ?? ''

    // The fixed container must shrink to the collapsed 32px tab. A fixed container width keeps a
    // transparent strip beside the tab that still takes pointer events and reveals the wide tab.
    expect(triggerRule).toMatch(/(^|[;\s])width\s*:\s*32px/)
    expect(edgeRule).toMatch(/position\s*:\s*fixed/)
    expect(edgeRule).not.toMatch(/(^|[;\s])width\s*:/)
  })

  describe('with diagram comments (#1047)', () => {
    const fakeComments = (canComment: boolean) => markRaw({
      canComment,
      setup: { pins: true },
      state: reactive({ placing: false, listOpen: false }),
      open: computed(() => []),
      togglePlacing: vi.fn(),
    }) as any

    it('without comments: no Comment button, no comments chunk, and the trigger keeps its name', async () => {
      const wrapper = show({ props: { context } })
      await flushPromises()
      expect(wrapper.find('[data-testid="comment-trigger"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="feedback-trigger"]').attributes('aria-label')).toBe('Send feedback')
      expect(wrapper.get('[data-testid="feedback-trigger"]').text()).toBe('Feedback')
      expect(wrapper.get('[data-testid="feedback-edge"]').classes()).not.toContain('report-bug')
    })

    it('a reader who may not comment: no Comment button, the trigger keeps its name', async () => {
      const wrapper = show({ props: { context, comments: fakeComments(false) } })
      await vi.dynamicImportSettled()
      await flushPromises()
      expect(wrapper.find('[data-testid="comment-trigger"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="feedback-trigger"]').attributes('aria-label')).toBe('Send feedback')
    })

    it('a reader who may comment: the trigger becomes "Report a bug"; the Comment button is in the viewer header, not here', async () => {
      const wrapper = show({ props: { context, comments: fakeComments(true) } })
      await vi.dynamicImportSettled()
      await flushPromises()
      expect(wrapper.find('[data-testid="comment-trigger"]').exists()).toBe(false)
      const trigger = wrapper.get('[data-testid="feedback-trigger"]')
      expect(trigger.attributes('aria-label')).toBe('Report a bug')
      expect(trigger.text()).toBe('Report a bug')
      expect(wrapper.get('[data-testid="feedback-edge"]').classes()).toContain('report-bug')
    })
  })

  describe('inside an editor', () => {
    const editorContext: FeedbackContext = { ...context, surface: 'editor', diagramType: 'sequence', hostModule: 'zenuml-sequence-macro-lite' }
    const graphEditorContext: FeedbackContext = { ...context, surface: 'editor', diagramType: 'graph', hostModule: 'zenuml-graph-macro' }

    it('shows a small round button that never expands over editor controls', async () => {
      const wrapper = show({ props: { context: editorContext } })
      const edge = wrapper.get('[data-testid="feedback-edge"]')
      expect(edge.classes()).toContain('round')
      await edge.trigger('mouseenter')
      await wrapper.get('[data-testid="feedback-trigger"]').trigger('focusin')
      expect(edge.classes()).not.toContain('revealed')
      // The name of the action lives in a tooltip, not in a widening label.
      expect(wrapper.get('[data-testid="feedback-tooltip"]').text()).toBe('Send feedback')
      expect(wrapper.get('[data-testid="feedback-trigger"]').attributes('aria-label')).toBe('Send feedback')
    })

    it('does not run the first-visit nudge', async () => {
      vi.useFakeTimers()
      const wrapper = show({ props: { context: editorContext } })
      await vi.advanceTimersByTimeAsync(3000)
      expect(wrapper.get('[data-testid="feedback-edge"]').classes()).not.toContain('nudging')
      // The editor did not use up the one-time nudge that the viewer still shows.
      expect(localStorage.getItem('zenuml.feedback-trigger-discovered.v1')).toBeNull()
    })

    it('sits in the bottom-right corner at the offsets the editor publishes', () => {
      const graph = show({ props: { context: graphEditorContext } })
      expect(graph.get('[data-testid="feedback-edge"]').classes()).toContain('round')
      const graphViewer = show({ props: { context: { ...graphEditorContext, surface: 'viewer' }, openViewModal: vi.fn() } })
      expect(graphViewer.get('[data-testid="feedback-edge"]').classes()).not.toContain('round')

      // jsdom applies no scoped styles; assert the placement rule on the source.
      const roundRule = feedbackHostSource.match(/\.feedback-edge\.round\s*\{([^}]*)\}/)?.[1] ?? ''
      expect(roundRule).toMatch(/top\s*:\s*auto/)
      expect(roundRule).toMatch(/right\s*:\s*var\(--zenuml-feedback-right,\s*16px\)/)
      expect(roundRule).toMatch(/bottom\s*:\s*max\(var\(--zenuml-feedback-bottom,\s*16px\),\s*var\(--zenuml-feedback-clear-bottom,\s*0px\)\)/)
    })

    it('keeps the viewer trigger expandable', async () => {
      const wrapper = show({ props: { context, openViewModal: vi.fn() } })
      const edge = wrapper.get('[data-testid="feedback-edge"]')
      expect(edge.classes()).not.toContain('round')
      await edge.trigger('mouseenter')
      expect(edge.classes()).toContain('revealed')
    })
  })

  it('nudges open only once from 600ms until 2400ms', async () => {
    vi.useFakeTimers()
    const wrapper = show({ props: { context, openViewModal: vi.fn() } })
    const edge = wrapper.get('[data-testid="feedback-edge"]')
    expect(edge.classes()).not.toContain('nudging')

    await vi.advanceTimersByTimeAsync(600)
    expect(edge.classes()).toContain('nudging')
    await vi.advanceTimersByTimeAsync(1800)
    expect(edge.classes()).not.toContain('nudging')

    wrapper.unmount()
    const second = show({ props: { context, openViewModal: vi.fn() } })
    await vi.advanceTimersByTimeAsync(600)
    expect(second.get('[data-testid="feedback-edge"]').classes()).not.toContain('nudging')
  })

  it('does not nudge for reduced-motion users', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true }))
    const wrapper = show({ props: { context, openViewModal: vi.fn() } })
    await vi.advanceTimersByTimeAsync(2400)
    expect(wrapper.get('[data-testid="feedback-edge"]').classes()).not.toContain('nudging')
  })

  it('opens View feedback through the Forge modal boundary', async () => {
    const openViewModal = vi.fn().mockResolvedValue(undefined)
    const wrapper = show({ props: { context, openViewModal } })
    await wrapper.get('[data-testid="feedback-trigger"]').trigger('click')
    expect(openViewModal).toHaveBeenCalledWith(expect.objectContaining({
      size: 'medium',
      context: expect.objectContaining({ macroMode: 'feedback', feedbackContext: context }),
    }))
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })

  it('passes the viewer replay id and registers the feedback token before opening the modal', async () => {
    vi.mocked(getSessionReplayId).mockResolvedValueOnce('replay-viewer-1')
    const openViewModal = vi.fn().mockResolvedValue(undefined)
    const wrapper = show({ props: { context, openViewModal } })
    await wrapper.get('[data-testid="feedback-trigger"]').trigger('click')
    await flushPromises()
    const modalContext = openViewModal.mock.calls[0][0].context
    expect(modalContext.viewerReplayId).toBe('replay-viewer-1')
    expect(typeof modalContext.feedbackToken).toBe('string')
    expect(registerAnalyticsSuperProperties).toHaveBeenCalledWith({ feedback_token: modalContext.feedbackToken })
  })

  it('omits viewerReplayId when the viewer is not recording', async () => {
    const openViewModal = vi.fn().mockResolvedValue(undefined)
    const wrapper = show({ props: { context, openViewModal } })
    await wrapper.get('[data-testid="feedback-trigger"]').trigger('click')
    await flushPromises()
    expect(openViewModal.mock.calls[0][0].context).not.toHaveProperty('viewerReplayId')
  })

  it('starts feedback replay from the surface trigger with its macro context', async () => {
    const wrapper = show({
      props: { context, openViewModal: vi.fn().mockResolvedValue(undefined) },
    })

    await wrapper.get('[data-testid="feedback-trigger"]').trigger('click')

    expect(trackAnalyticsEvent).toHaveBeenCalledOnce()
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('feedback_report_opened', {
      feature_area: 'feedback',
      surface: 'viewer',
      host_module: 'zenuml-macro',
      macro_type: 'mermaid',
      macro_uuid: 'macro-example',
    })
  })

  it('tracks one feedback opening when an inline dialog mounts after the trigger click', async () => {
    const wrapper = show({
      props: { context: { ...context, surface: 'editor' } },
    })

    await wrapper.get('[data-testid="feedback-trigger"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="dialog"]').exists()).toBe(true)
    expect(trackAnalyticsEvent).toHaveBeenCalledTimes(1)
  })

  // ADR-0013 release 3, Figma 03.09 R1: the refused notice's "Send feedback".
  it('opens the editor dialog when the save-failure notice asks for feedback', async () => {
    const { default: EventBus } = await import('@/EventBus')
    const wrapper = show({ props: { context: { ...context, surface: 'editor' } } })
    EventBus.$emit('open-feedback')
    await flushPromises()
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true)
    wrapper.unmount()
    wrappers.splice(wrappers.indexOf(wrapper), 1)
    EventBus.$emit('open-feedback')
    expect(trackAnalyticsEvent).toHaveBeenCalledTimes(1)
  })

  it('hides the default surface trigger while PNG Export provides its own trigger', async () => {
    const wrapper = show({
      props: { context, openViewModal: vi.fn() },
      attachTo: document.body,
    })
    const exportBackdrop = document.createElement('div')
    exportBackdrop.className = 'export-modal-backdrop'
    document.body.appendChild(exportBackdrop)

    await flushPromises()

    expect(wrapper.find('[data-testid="feedback-edge"]').exists()).toBe(false)
    wrapper.unmount()
    exportBackdrop.remove()
  })
})
