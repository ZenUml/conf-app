import { createStore } from 'vuex'
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DiagramType } from '@/model/Diagram/Diagram'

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
      updateSequenceCode({ state }, value) { state.diagram = { ...state.diagram, code: value } },
      updateMermaidCode({ state }, value) { state.diagram = { ...state.diagram, mermaidCode: value } },
      updatePlantUmlCode({ state }, value) { state.diagram = { ...state.diagram, plantUmlCode: value } },
      updateOpenApiCode({ state }, value) { state.diagram = { ...state.diagram, openApiCode: value } },
    },
  })
}

function mountBox(diagramType = DiagramType.Sequence, error: string | null = 'Syntax error at line 1') {
  const store = makeStore(diagramType, error)
  const wrapper = mount(SyntaxErrorBox, { global: { plugins: [store] } })
  mounted.push(wrapper)
  return { wrapper, store }
}

async function settle() { await Promise.resolve(); await Promise.resolve(); await vi.advanceTimersByTimeAsync(0) }
async function arm() { await vi.advanceTimersByTimeAsync(ARM_DELAY_MS); await settle() }

beforeEach(() => {
  vi.useFakeTimers()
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
    expect(wrapper.text()).toContain('Preparing a fix…')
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
