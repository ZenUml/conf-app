import { createStore } from 'vuex'
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DiagramType } from '@/model/Diagram/Diagram'
import { getRepairSession } from '@/features/autoRepair/session'
import { setAutoRepairEnabled } from '@/features/autoRepair/preferences'

const mocks = vi.hoisted(() => ({
  isAiRepairEnabled: vi.fn(),
  runRepairJob: vi.fn(),
  validateRepairCandidate: vi.fn(),
  writeClipboard: vi.fn(),
  trackAnalyticsEvent: vi.fn(),
}))

vi.mock('@/apis/aiTitleFeatureFlag', () => ({ isAiRepairEnabled: mocks.isAiRepairEnabled }))
vi.mock('@/features/autoRepair/repairJob', () => ({
  runRepairJob: mocks.runRepairJob,
  RepairJobError: class RepairJobError extends Error {},
  REPAIR_TIMEOUT_MS: 60_000,
  REPAIR_POLL_MS: 100,
}))
vi.mock('@/features/autoRepair/validateCandidate', () => ({ validateRepairCandidate: mocks.validateRepairCandidate }))
vi.mock('@/features/autoRepair/RepairPreview.vue', () => ({
  default: {
    props: ['code'],
    emits: ['ready'],
    mounted(this: { $emit: (name: string) => void }) { this.$emit('ready') },
    template: '<div data-testid="candidate">{{ code }}</div>',
  },
}))
vi.mock('@/utils/clipboard', () => ({ writeClipboard: mocks.writeClipboard }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: mocks.trackAnalyticsEvent }))

import SyntaxErrorBox from '@/components/SyntaxErrorBox.vue'
import { AI_REPAIR_ARM_DELAY_MS as ARM_DELAY_MS } from '@/components/aiRepairArming'

const mounted: VueWrapper<any>[] = []

function makeStore(diagramType = DiagramType.Sequence, error: string | null = 'Syntax error at line 1') {
  return createStore({
    state: {
      error,
      diagram: { diagramType, code: 'A->B: broken', mermaidCode: 'flowchart LR', plantUmlCode: '@startuml', openApiCode: 'openapi: 3.0.0' },
    },
    actions: {
      updateError({ state }, value) { state.error = value },
      updateCode2({ state }, value) { state.diagram = { ...state.diagram, code: value } },
      updateMermaidCode({ state }, value) { state.diagram = { ...state.diagram, mermaidCode: value } },
      updatePlantUmlCode({ state }, value) { state.diagram = { ...state.diagram, plantUmlCode: value } },
      updateOpenApiCode({ state }, value) { state.diagram = { ...state.diagram, openApiCode: value } },
    },
  })
}

function mountBox(diagramType = DiagramType.Sequence, error: string | null = 'Syntax error at line 1') {
  const store = makeStore(diagramType, error)
  const wrapper = mount(SyntaxErrorBox, { attachTo: document.body, global: { plugins: [store] } })
  mounted.push(wrapper)
  return { wrapper, store }
}

async function settle() { await Promise.resolve(); await Promise.resolve(); await vi.advanceTimersByTimeAsync(0) }
async function arm() { await vi.advanceTimersByTimeAsync(ARM_DELAY_MS); await settle() }

beforeEach(() => {
  vi.useFakeTimers()
  setAutoRepairEnabled(true)
  localStorage.removeItem('zenuml.error-bar-minimized.v1')
  mocks.trackAnalyticsEvent.mockClear()
  mocks.isAiRepairEnabled.mockReset().mockResolvedValue(true)
  mocks.runRepairJob.mockReset().mockImplementation(() => new Promise(() => {}))
  mocks.validateRepairCandidate.mockReset().mockImplementation(() => new Promise(() => {}))
  mocks.writeClipboard.mockReset().mockResolvedValue(true)
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  localStorage.removeItem('zenuml.error-bar-minimized.v1')
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('SyntaxErrorBox error bar', () => {
  it('keeps details open for updated diagnostics until the source changes', async () => {
    const { wrapper, store } = mountBox()
    await settle()
    await wrapper.get('[data-testid="error-summary"]').trigger('click')
    store.state.error = 'Parse error on line 1:\nExpected a colon'
    await settle()
    expect(wrapper.get('output').text()).toContain('Expected a colon')
    store.state.diagram.code = 'new source'
    await settle()
    expect(wrapper.find('output').exists()).toBe(false)
  })

  it('keeps minimization across cleared/new errors and diagram type changes, with no floating control when the error clears', async () => {
    const { wrapper, store } = mountBox()
    await settle()
    expect(wrapper.find('[data-testid="syntax-error-details"]').exists()).toBe(true)
    await wrapper.get('[aria-label="Minimize error bar"]').trigger('click')
    expect(wrapper.find('[aria-label="Show error details"]').exists()).toBe(true)

    store.state.error = null
    await settle()
    expect(wrapper.findAll('button')).toHaveLength(0)

    store.state.error = 'Another syntax error'
    await settle()
    expect(wrapper.find('[data-testid="syntax-error-details"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="Show error details"]').exists()).toBe(true)

    store.state.diagram = { ...store.state.diagram, diagramType: DiagramType.Mermaid }
    await settle()
    expect(wrapper.find('[data-testid="syntax-error-details"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="Show error details"]').exists()).toBe(true)
  })

  it('restores minimized preference after remount until Show error details is selected', async () => {
    const first = mountBox()
    await settle()
    await first.wrapper.get('[aria-label="Minimize error bar"]').trigger('click')
    first.wrapper.unmount()

    const second = mountBox()
    await settle()
    expect(second.wrapper.find('[data-testid="syntax-error-details"]').exists()).toBe(false)
    await second.wrapper.get('[aria-label="Show error details"]').trigger('click')
    second.wrapper.unmount()

    const third = mountBox()
    await settle()
    expect(third.wrapper.find('[data-testid="syntax-error-details"]').exists()).toBe(true)
  })

  it('does not report opened or repair-shown while minimized, and records restored as the reopen reason', async () => {
    const { wrapper, store } = mountBox()
    await settle()
    await wrapper.get('[aria-label="Minimize error bar"]').trigger('click')
    mocks.trackAnalyticsEvent.mockClear()

    store.state.error = null
    await settle()
    store.state.error = 'New error while minimized'
    await settle()
    store.state.diagram = { ...store.state.diagram, diagramType: DiagramType.Mermaid }
    await settle()
    await arm()

    expect(mocks.trackAnalyticsEvent).not.toHaveBeenCalledWith('syntax_error_details_opened', expect.anything())
    expect(mocks.trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_repair_button_shown', expect.anything())
    expect(wrapper.find('[data-testid="ai-repair-button"]').exists()).toBe(false)

    await wrapper.get('[aria-label="Show error details"]').trigger('click')
    expect(mocks.trackAnalyticsEvent).toHaveBeenCalledWith('syntax_error_details_opened', expect.objectContaining({
      error_details_reason: 'restored',
    }))
  })

  it('starts expanded; minimizing leaves only the restore warning button, which disappears after restore', async () => {
    const { wrapper } = mountBox()
    await settle()
    expect(wrapper.find('[data-testid="syntax-error-details"]').exists()).toBe(true)

    await wrapper.get('[aria-label="Minimize error bar"]').trigger('click')
    expect(wrapper.find('[data-testid="syntax-error-details"]').exists()).toBe(false)
    expect(wrapper.findAll('button')).toHaveLength(1)
    expect(wrapper.find('[aria-label="Show error details"]').exists()).toBe(true)

    await wrapper.get('[aria-label="Show error details"]').trigger('click')
    expect(wrapper.find('[data-testid="syntax-error-details"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="Show error details"]').exists()).toBe(false)
  })

  it('copies concise error text separately from a prompt containing full DSL and error context', async () => {
    const { wrapper } = mountBox(DiagramType.Sequence, 'Unexpected token')
    await settle()
    await wrapper.get('button.copy-error').trigger('click')
    await settle()
    const errorPayload = mocks.writeClipboard.mock.calls[0][0]
    expect(errorPayload).toContain('Diagram type: sequence')
    expect(errorPayload).toContain('Unexpected token')
    expect(errorPayload).not.toContain('A->B: broken')

    await wrapper.get('button.copy-ai').trigger('click')
    await settle()
    const prompt = mocks.writeClipboard.mock.calls[1][0]
    expect(prompt).toContain('sequence diagram')
    expect(prompt).toContain('Unexpected token')
    expect(prompt).toContain('A->B: broken')
    expect(wrapper.text()).toContain('Prompt copied')
  })

  it('shows neutral copy failure feedback without a retry-copy or manual-copy action', async () => {
    mocks.writeClipboard.mockResolvedValue(false)
    const { wrapper } = mountBox()
    await settle()
    await wrapper.get('button.copy-error').trigger('click')
    await settle()

    expect(wrapper.get('[role="status"]').text()).toContain('Couldn’t copy. Please try again.')
    expect(wrapper.text()).not.toContain('Retry copy')
    expect(wrapper.text()).not.toContain('Select and copy manually')
    expect(wrapper.findAll('button').map(button => button.text())).not.toContain('Retry copy')
  })

  it('requests repair through the session only after the sustained error and enabled flag', async () => {
    const { wrapper } = mountBox()
    await settle()
    expect(wrapper.find('[data-testid="ai-repair-button"]').exists()).toBe(false)
    await arm()
    expect(wrapper.find('[data-testid="ai-repair-button"]').exists()).toBe(true)
    await wrapper.get('[data-testid="ai-repair-button"]').trigger('click')
    await settle()
    expect(mocks.runRepairJob).toHaveBeenCalledOnce()
    expect(mocks.validateRepairCandidate).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Fixing line 1…')
  })

  it('does not start a session request when repair is disabled or diagram type is unsupported', async () => {
    mocks.isAiRepairEnabled.mockResolvedValue(false)
    const disabled = mountBox()
    await settle(); await arm()
    expect(disabled.wrapper.find('[data-testid="ai-repair-button"]').exists()).toBe(false)
    expect(mocks.runRepairJob).not.toHaveBeenCalled()

    mocks.isAiRepairEnabled.mockResolvedValue(true)
    const unsupported = mountBox(DiagramType.Graph)
    await settle(); await arm()
    expect(unsupported.wrapper.find('[data-testid="ai-repair-button"]').exists()).toBe(false)
    expect(mocks.runRepairJob).not.toHaveBeenCalled()
  })
})

describe('dismissing a failed repair', () => {
  it.each([false, true])('returns to the previous error bar without retrying (minimized: %s)', async minimized => {
    const { wrapper, store } = mountBox()
    await settle(); await arm()
    await wrapper.get('[role=switch]').trigger('click')
    await wrapper.get('[data-testid="error-summary"]').trigger('click')
    mocks.runRepairJob.mockRejectedValueOnce(new Error('private failure text'))
    await wrapper.get('[data-testid="ai-repair-button"]').trigger('click')
    await settle()
    if (minimized) await wrapper.get('[aria-label="Minimize error bar"]').trigger('click')
    expect(wrapper.get('[data-testid="repair-status"]').text()).toBe('Couldn’t prepare a fix')
    expect(wrapper.get('button.apply').text()).toBe('Retry')
    expect(wrapper.get('button.dismiss').text()).toBe('Dismiss')
    const failedId = getRepairSession(store).state.sessionId
    await wrapper.get('button.dismiss').trigger('click')
    await settle()
    expect(wrapper.find('[data-testid="repair-status"]').exists()).toBe(false)
    expect(wrapper.find('button.dismiss').exists()).toBe(false)
    if (minimized) {
      expect(wrapper.findAll('button')).toHaveLength(1)
      const restore = wrapper.get('[aria-label="Show error details"]')
      expect(document.activeElement).toBe(restore.element)
      await restore.trigger('click')
    } else {
      expect(document.activeElement).toBe(wrapper.get('[data-testid="ai-repair-button"]').element)
      expect(wrapper.get('output').text()).toContain('Syntax error at line 1')
    }
    expect(wrapper.get('[role=switch]').attributes('aria-checked')).toBe('false')
    expect(wrapper.find('[data-testid="ai-repair-button"]').exists()).toBe(true)
    expect(store.state.diagram.code).toBe('A->B: broken')
    expect(store.state.error).toBe('Syntax error at line 1')
    expect(mocks.runRepairJob).toHaveBeenCalledOnce()
    expect(mocks.trackAnalyticsEvent).toHaveBeenCalledWith('ai_repair_failure_dismissed', expect.objectContaining({
      error_bar_minimized: minimized, failure_reason: 'request_failed', repair_session_id: failedId,
      repair_trigger: 'manual', auto_repair_enabled: false,
    }))
    expect(mocks.trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_repair_dismissed', expect.anything())
  })
})

describe('inline repair preview', () => {
  const thumbnail = '[data-testid="repair-thumbnail"]'
  const preview = '[aria-label="Preview"]'
  async function ready() {
    mocks.runRepairJob.mockResolvedValue({ code: 'A->B: fixed', metrics: {} })
    mocks.validateRepairCandidate.mockResolvedValue(true)
    const box = mountBox(DiagramType.Sequence, 'Parse error on line 7:\nExpected a colon')
    await settle(); await arm()
    await box.wrapper.get('[data-testid="ai-repair-button"]').trigger('click')
    await settle()
    expect(box.wrapper.get(thumbnail).text()).toContain('A->B: fixed')
    return box
  }

  it('keeps the automatic reminder until explicitly closed, even after the pointer leaves', async () => {
    const { wrapper, store } = await ready()
    await vi.advanceTimersByTimeAsync(10_000)
    const anchor = wrapper.get('.preview-anchor')
    await anchor.trigger('mouseenter')
    await anchor.trigger('mouseleave')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(wrapper.find(thumbnail).exists()).toBe(true)
    await wrapper.get('[aria-label="Close preview"]').trigger('click')
    expect(wrapper.find(thumbnail).exists()).toBe(false)
    expect(store.state.diagram.code).toBe('A->B: broken')
    expect(wrapper.text()).toContain('Apply fix')
    expect(mocks.trackAnalyticsEvent).toHaveBeenCalledWith('ai_repair_preview_closed',
      expect.objectContaining({ repair_preview_close_reason: 'close_button', repair_preview_source: 'automatic' }))
    expect(mocks.trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_repair_dismissed', expect.anything())
  })

  it('shows a transient thumbnail on hover after closing the reminder', async () => {
    const { wrapper } = await ready()
    document.dispatchEvent(new Event('pointerdown'))
    await settle()
    const anchor = wrapper.get('.preview-anchor')
    expect(wrapper.find(thumbnail).exists()).toBe(false)
    await anchor.trigger('mouseenter')
    expect(wrapper.find(thumbnail).exists()).toBe(true)
    expect(wrapper.get(thumbnail).element.hasAttribute('inert')).toBe(false)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(mocks.trackAnalyticsEvent).toHaveBeenCalledWith('ai_repair_preview_shown',
      expect.objectContaining({ repair_preview_source: 'hover' }))
    await anchor.trigger('mouseleave')
    expect(wrapper.find(thumbnail).exists()).toBe(false)
    expect(mocks.trackAnalyticsEvent).toHaveBeenCalledWith('ai_repair_preview_closed',
      expect.objectContaining({ repair_preview_close_reason: 'pointer_leave', repair_preview_source: 'hover' }))
    await anchor.trigger('mouseenter')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await settle()
    expect(wrapper.find(thumbnail).exists()).toBe(false)
  })

  it.each(['automatic', 'hidden', 'hover'])('opens the full dialog from Preview with the thumbnail %s', async mode => {
    const { wrapper, store } = await ready()
    const image = wrapper.get('[data-testid="candidate"]').element
    if (mode !== 'automatic') await wrapper.get('[aria-label="Close preview"]').trigger('click')
    if (mode === 'hover') {
      await wrapper.get('[aria-label="Minimize error bar"]').trigger('click')
      await wrapper.get('.preview-anchor').trigger('mouseenter')
    }
    mocks.trackAnalyticsEvent.mockClear()
    await wrapper.get(preview).trigger('click')
    await settle()
    const dialog = document.querySelector('[role="dialog"][aria-label="AI Repair preview"]')!
    expect(dialog.contains(image)).toBe(true)
    expect(wrapper.find(thumbnail).exists()).toBe(false)
    expect(mocks.trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_repair_preview_shown', expect.anything())
    expect(mocks.trackAnalyticsEvent).toHaveBeenCalledWith('ai_repair_preview_opened',
      expect.objectContaining({ repair_review_source: 'bar' }))
    dialog.querySelector<HTMLButtonElement>('[aria-label=Close]')!.click()
    await settle()
    expect(wrapper.find(thumbnail).exists()).toBe(false)
    expect(getRepairSession(store).state).toMatchObject({ phase: 'ready', reviewPath: 'preview' })
  })

  it('keeps the focused reminder open and reuses the rendered candidate in both review directions', async () => {
    const { wrapper, store } = await ready()
    const session = getRepairSession(store)
    const image = wrapper.get('[data-testid="candidate"]').element
    const enlarge = wrapper.get('[aria-label="Enlarge preview"]')
    ;(enlarge.element as HTMLElement).focus()
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.find(thumbnail).exists()).toBe(true)
    await enlarge.trigger('click'); await settle()
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.getAttribute('aria-label')).toBe('AI Repair preview')
    expect(mocks.trackAnalyticsEvent).toHaveBeenCalledWith('ai_repair_preview_opened',
      expect.objectContaining({ repair_review_source: 'thumbnail' }))
    expect(dialog.contains(image)).toBe(true)
    expect(dialog.textContent).not.toContain('Back to editing')
    expect(dialog.querySelector('main')!.hasAttribute('inert')).toBe(true)
    const switchTo = async (name: string) => {
      const tab = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === name)!
      tab.click(); await settle()
    }
    await switchTo('View changes')
    expect(dialog.getAttribute('aria-label')).toBe('Review changes')
    expect(dialog.querySelector('main')!.hasAttribute('inert')).toBe(false)
    await switchTo('Preview')
    expect(dialog.contains(image)).toBe(true)
    dialog.querySelector<HTMLButtonElement>('[aria-label=Close]')!.click()
    await settle()
    expect(session.state.phase).toBe('ready')
    expect(wrapper.find(thumbnail).exists()).toBe(false)
    expect(wrapper.get('[data-testid="candidate"]').element).toBe(image)
    store.state.diagram.code = 'different'
    await settle()
    expect(wrapper.find('[data-testid="candidate"]').exists()).toBe(false)
  })

  it('keeps progress and the suggestion while minimized, then hides idle AI actions', async () => {
    const { wrapper, store } = mountBox()
    await settle(); await arm()
    await wrapper.get('[role=switch]').trigger('click')
    expect(mocks.trackAnalyticsEvent).toHaveBeenCalledWith('ai_repair_auto_setting_changed',
      expect.objectContaining({ auto_repair_enabled: false }))
    await wrapper.get('[data-testid="ai-repair-button"]').trigger('click')
    await wrapper.get('[aria-label="Minimize error bar"]').trigger('click')
    expect(wrapper.text()).toContain('Fixing line 1')
    expect(wrapper.find('[role=switch]').exists()).toBe(false)
    getRepairSession(store).cancelRequest()
    await settle()
    expect(wrapper.findAll('button')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('AI Repair')
    mocks.runRepairJob.mockResolvedValue({ code: 'A->B: fixed', metrics: {} })
    mocks.validateRepairCandidate.mockResolvedValue(true)
    await getRepairSession(store).request(); await settle()
    expect(wrapper.find(thumbnail).exists()).toBe(true)
    await getRepairSession(store).apply(); await settle()
    expect(wrapper.text()).toContain('Undo fix')
    expect(store.state.diagram.code).toBe('A->B: fixed')
  })
})

describe('SyntaxErrorBox AI Repair arm delay', () => {
  it('withholds repair action until the error has remained for the arm delay', async () => {
    const { wrapper } = mountBox()
    await settle()
    await vi.advanceTimersByTimeAsync(ARM_DELAY_MS - 1)
    expect(wrapper.find('[data-testid="ai-repair-button"]').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await settle()
    expect(wrapper.find('[data-testid="ai-repair-button"]').exists()).toBe(true)
  })

  it('disarms the repair action when the error clears', async () => {
    const { wrapper, store } = mountBox()
    await settle(); await arm()
    expect(wrapper.find('[data-testid="ai-repair-button"]').exists()).toBe(true)
    store.state.error = null
    await settle()
    expect(wrapper.find('[data-testid="ai-repair-button"]').exists()).toBe(false)
  })
})
