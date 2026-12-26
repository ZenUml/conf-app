import { createStore } from 'vuex'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DiagramType } from '@/model/Diagram/Diagram'
import { AI_REPAIR_ARM_DELAY_MS } from '@/components/aiRepairArming'

const mocks = vi.hoisted(() => ({
  runRepairJob: vi.fn(),
  validateCandidate: vi.fn(),
  trackAnalyticsEvent: vi.fn(),
}))

vi.mock('./repairJob', () => ({
  runRepairJob: mocks.runRepairJob,
  RepairJobError: class RepairJobError extends Error {},
  REPAIR_TIMEOUT_MS: 120_000,
  REPAIR_POLL_MS: 1_000,
}))
vi.mock('./validateCandidate', () => ({ validateRepairCandidate: mocks.validateCandidate }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: mocks.trackAnalyticsEvent }))

import { getRepairSession } from './session'
import { setAutoRepairEnabled } from './preferences'

const ORIGINAL = 'participant A\nA->B: broken\n'
const FIXED = 'participant A\nA->B: fixed\n'
const LARGE_PASTE = 'x'.repeat(520)

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function harness() {
  const store = createStore({
    state: {
      error: 'Syntax error on line 2',
      diagram: { id: 'doc-1', diagramType: DiagramType.Sequence, code: ORIGINAL, mermaidCode: '', plantUmlCode: '' },
    },
    actions: {
      updateCode2({ state }: any, code: string) { state.diagram = { ...state.diagram, code } },
      updateMermaidCode({ state }: any, code: string) { state.diagram = { ...state.diagram, mermaidCode: code } },
      updatePlantUmlCode({ state }: any, code: string) { state.diagram = { ...state.diagram, plantUmlCode: code } },
      updateError({ state }: any, error: string | null) { state.error = error },
    },
  })
  const session = getRepairSession(store)
  session.configure(true)
  return { store, session }
}

async function settle() {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

async function makeCandidate(session: ReturnType<typeof getRepairSession>, code = FIXED) {
  mocks.runRepairJob.mockResolvedValue({ code, metrics: { repair_attempts: 1 } })
  mocks.validateCandidate.mockResolvedValue(true)
  await session.request('manual')
  await settle()
}

describe('auto repair session user behavior', () => {
  const sessions: ReturnType<typeof getRepairSession>[] = []
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    setAutoRepairEnabled(true)
    mocks.runRepairJob.mockReset().mockResolvedValue({ code: FIXED, metrics: {} })
    mocks.validateCandidate.mockReset().mockResolvedValue(true)
    mocks.trackAnalyticsEvent.mockClear()
  })
  afterEach(() => {
    for (const session of sessions.splice(0)) session.dispose()
    setAutoRepairEnabled(true)
    vi.useRealTimers()
  })
  const create = () => {
    const result = harness()
    sessions.push(result.session)
    return result
  }

  it.each(['ordinary typed input', 'a short paste'])('%s does not start background repair', async (input) => {
    const { store, session } = create()
    const text = input === 'a short paste' ? 'A->B' : 'x'
    store.dispatch('updateCode2', text)
    if (input === 'a short paste') session.recordPaste(text)
    await vi.advanceTimersByTimeAsync(AI_REPAIR_ARM_DELAY_MS * 2)
    expect(mocks.runRepairJob).not.toHaveBeenCalled()
    expect(session.state.phase).toBe('idle')
  })

  it('prepares at most one candidate for a sustained large paste and leaves source untouched until Apply', async () => {
    const { store, session } = create()
    store.dispatch('updateCode2', LARGE_PASTE)
    session.recordPaste(LARGE_PASTE)
    expect(mocks.runRepairJob).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(AI_REPAIR_ARM_DELAY_MS)
    await settle()
    expect(mocks.runRepairJob).toHaveBeenCalledTimes(1)
    expect(session.state.phase).toBe('previewing')
    expect(store.state.diagram.code).toBe(LARGE_PASTE)

    // Repeated notifications for the same edit do not launch another job.
    session.recordPaste(LARGE_PASTE)
    await vi.advanceTimersByTimeAsync(AI_REPAIR_ARM_DELAY_MS * 2)
    expect(mocks.runRepairJob).toHaveBeenCalledTimes(1)
    expect(store.state.diagram.code).toBe(LARGE_PASTE)
  })

  it('dismisses a failed paste once without rearming that revision or treating a new request as Retry', async () => {
    const { session, store } = create()
    mocks.runRepairJob.mockRejectedValueOnce(new Error('private error'))
    store.dispatch('updateCode2', LARGE_PASTE)
    session.recordPaste(LARGE_PASTE)
    await vi.advanceTimersByTimeAsync(AI_REPAIR_ARM_DELAY_MS)
    expect(session.state.phase).toBe('failed')
    const id = session.state.sessionId
    session.dismissFailure(true)
    session.dismissFailure(true)
    expect(session.state).toMatchObject({ phase: 'idle', sessionId: '', failureMessage: '' })
    store.state.error = 'Updated diagnosis'
    session.recordPaste(LARGE_PASTE)
    await vi.advanceTimersByTimeAsync(AI_REPAIR_ARM_DELAY_MS * 2)
    expect(mocks.runRepairJob).toHaveBeenCalledOnce()
    const events = mocks.trackAnalyticsEvent.mock.calls.filter(([name]) => name === 'ai_repair_failure_dismissed')
    expect(events).toEqual([['ai_repair_failure_dismissed', expect.objectContaining({
      repair_session_id: id, repair_trigger: 'paste', failure_reason: 'request_failed',
      auto_repair_enabled: true, error_bar_minimized: true,
    })]])
    expect(JSON.stringify(events)).not.toContain('private error')
    expect(JSON.stringify(events)).not.toContain(LARGE_PASTE)
    expect(mocks.trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_repair_cancelled', expect.anything())
    await session.request('manual')
    expect(session.state.sessionId).not.toBe(id)
    expect(mocks.trackAnalyticsEvent).toHaveBeenLastCalledWith('ai_repair_requested',
      expect.objectContaining({ retry_after_failure: false, repair_trigger: 'manual' }))
    session.previewReady(session.state.sessionId)
    session.dismissFailure(false)
    expect(session.state.phase).toBe('ready')
    session.dismiss()
    expect(mocks.trackAnalyticsEvent).toHaveBeenLastCalledWith('ai_repair_dismissed',
      expect.objectContaining({ repair_review_path: 'direct' }))
    const nextPaste = LARGE_PASTE + 'y'
    store.dispatch('updateCode2', nextPaste)
    session.recordPaste(nextPaste)
    await vi.advanceTimersByTimeAsync(AI_REPAIR_ARM_DELAY_MS)
    expect(mocks.runRepairJob).toHaveBeenCalledTimes(3)
    expect(session.state.trigger).toBe('paste')
  })

  it('respects the preference for automatic preparation while keeping manual repair available', async () => {
    const { session } = create()
    setAutoRepairEnabled(false)
    session.recordPaste(LARGE_PASTE)
    await vi.advanceTimersByTimeAsync(AI_REPAIR_ARM_DELAY_MS * 2)
    expect(mocks.runRepairJob).not.toHaveBeenCalled()

    await session.request('manual')
    expect(mocks.runRepairJob).toHaveBeenCalledTimes(1)
    expect(session.state.phase).toBe('previewing')
  })

  it('enabling automatic repair does not submit a paste made while disabled', async () => {
    const { session, store } = create()
    setAutoRepairEnabled(false)
    session.recordPaste(LARGE_PASTE)
    setAutoRepairEnabled(true)
    await vi.advanceTimersByTimeAsync(AI_REPAIR_ARM_DELAY_MS * 2)
    expect(mocks.runRepairJob).not.toHaveBeenCalled()
    store.dispatch('updateCode2', LARGE_PASTE)
    session.recordPaste(LARGE_PASTE)
    await vi.advanceTimersByTimeAsync(AI_REPAIR_ARM_DELAY_MS)
    expect(mocks.runRepairJob).toHaveBeenCalledTimes(1)
  })

  it('discards a late repair result after the user edits while preparation is running', async () => {
    const { store, session } = create()
    const job = deferred<{ code: string; metrics: Record<string, never> }>()
    mocks.runRepairJob.mockReturnValue(job.promise)
    const pending = session.request('manual')
    store.dispatch('updateCode2', 'user changed this while waiting')
    expect(session.state.phase).toBe('idle')
    job.resolve({ code: FIXED, metrics: {} })
    await pending
    expect(session.state.candidate).toBe('')
    expect(store.state.diagram.code).toBe('user changed this while waiting')
  })

  it('invalidates a ready candidate when the source changes before Apply', async () => {
    const { store, session } = create()
    await makeCandidate(session)
    session.previewReady(session.state.sessionId)
    expect(session.state.phase).toBe('ready')
    store.dispatch('updateCode2', 'new editor text')
    await session.apply()
    expect(session.state.phase).toBe('idle')
    expect(store.state.diagram.code).toBe('new editor text')
  })

  it('does not overwrite an edit made while Apply is waiting for validation', async () => {
    const { store, session } = create()
    await makeCandidate(session)
    session.previewReady(session.state.sessionId)
    const validation = deferred<boolean>()
    mocks.validateCandidate.mockReturnValueOnce(Promise.resolve(true)).mockReturnValueOnce(validation.promise)
    const applying = session.apply()
    await settle()
    store.dispatch('updateCode2', 'edited during final validation')
    validation.resolve(true)
    await applying
    expect(store.state.diagram.code).toBe('edited during final validation')
    expect(session.state.phase).toBe('idle')
  })

  it('waits for the visible preview to be ready before Apply or success analytics', async () => {
    const { store, session } = create()
    await makeCandidate(session)
    expect(session.state.phase).toBe('previewing')
    await session.apply()
    expect(store.state.diagram.code).toBe(ORIGINAL)
    expect(mocks.trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_repair_succeeded', expect.anything())

    session.previewReady(session.state.sessionId)
    expect(session.state.phase).toBe('ready')
    expect(mocks.trackAnalyticsEvent).toHaveBeenCalledWith('ai_repair_succeeded',
      expect.objectContaining({ repair_attempts: 1, duration_ms: expect.any(Number) }))
  })

  it('keeps backend timings but does not forward arbitrary job data to Mixpanel', async () => {
    const { session } = create()
    mocks.runRepairJob.mockResolvedValueOnce({
      code: FIXED,
      metrics: { backend_duration_ms: 800, backend_llm_duration_ms: 550, diagramCode: FIXED },
    })
    await makeCandidate(session)
    session.previewReady(session.state.sessionId)
    const success = mocks.trackAnalyticsEvent.mock.calls.find(([event]) => event === 'ai_repair_succeeded')
    expect(success?.[1]).toMatchObject({ backend_duration_ms: 800, backend_llm_duration_ms: 550 })
    expect(success?.[1]).not.toHaveProperty('diagramCode')
  })

  it('allows undo to restore the original code, then invalidates undo after a later edit', async () => {
    const { store, session } = create()
    await makeCandidate(session)
    session.previewReady(session.state.sessionId)
    await session.apply()
    expect(store.state.diagram.code).toBe(FIXED)
    session.undo()
    expect(store.state.diagram.code).toBe(ORIGINAL)

    await makeCandidate(session)
    session.previewReady(session.state.sessionId)
    await session.apply()
    store.dispatch('updateCode2', 'subsequent user edit')
    session.undo()
    expect(store.state.diagram.code).toBe('subsequent user edit')
  })

  it('invalidates the candidate when diagram type or document identity changes', async () => {
    const first = create()
    await makeCandidate(first.session)
    first.session.previewReady(first.session.state.sessionId)
    first.store.state.diagram.diagramType = DiagramType.Mermaid
    await first.session.apply()
    expect(first.store.state.diagram.mermaidCode).toBe('')
    expect(first.session.state.phase).toBe('idle')

    const second = create()
    await makeCandidate(second.session)
    second.session.previewReady(second.session.state.sessionId)
    second.store.state.diagram = { ...second.store.state.diagram, code: 'replacement document' }
    await second.session.apply()
    expect(second.store.state.diagram.code).toBe('replacement document')
    expect(second.session.state.phase).toBe('idle')
  })

  it('cancels a ready candidate when the same document object receives a new document id', async () => {
    const { store, session } = create()
    await makeCandidate(session)
    session.previewReady(session.state.sessionId)
    const document = store.state.diagram
    expect(session.state.phase).toBe('ready')

    store.state.diagram.id = 'doc-2'
    expect(store.state.diagram).toBe(document)
    expect(session.state.phase).toBe('idle')
    expect(session.state.candidate).toBe('')
    await session.apply()
    expect(store.state.diagram.code).toBe(ORIGINAL)
  })

  it('fails within the total repair budget when validation hangs and ignores its late result', async () => {
    const { session } = create()
    const validation = deferred<boolean>()
    mocks.runRepairJob.mockResolvedValue({ code: FIXED, metrics: {} })
    mocks.validateCandidate.mockReturnValue(validation.promise)
    const pending = session.request('manual')
    await settle()
    expect(mocks.validateCandidate).toHaveBeenCalledTimes(1)
    expect(session.state.phase).toBe('previewing')

    await vi.advanceTimersByTimeAsync(120_000)
    expect(session.state.phase).toBe('failed')
    expect(session.state.candidate).toBe('')
    expect(mocks.trackAnalyticsEvent).toHaveBeenCalledWith('ai_repair_failed', expect.objectContaining({ failure_reason: 'preview_timeout' }))

    validation.resolve(true)
    await pending
    expect(session.state.phase).toBe('failed')
    expect(session.state.candidate).toBe('')
    expect(mocks.trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_repair_succeeded', expect.anything())
  })

  it('restores the user’s final newline when the repaired content changes but AI omits it', async () => {
    const { store, session } = create()
    mocks.runRepairJob.mockResolvedValue({ code: FIXED.slice(0, -1), metrics: {} })
    await session.request('manual')

    expect(session.state.phase).toBe('previewing')
    expect(session.state.candidate).toBe(FIXED)
    session.previewReady(session.state.sessionId)
    await session.apply()
    expect(store.state.diagram.code).toBe(FIXED)
    expect(store.state.diagram.code.endsWith('\n')).toBe(true)
  })

  it('treats only a missing final newline as no change', async () => {
    const { session } = create()
    mocks.runRepairJob.mockResolvedValue({ code: ORIGINAL.slice(0, -1), metrics: {} })
    await session.request('manual')

    expect(session.state.phase).toBe('failed')
    expect(session.state.candidate).toBe('')
    expect(mocks.trackAnalyticsEvent).toHaveBeenCalledWith('ai_repair_failed', expect.objectContaining({ failure_reason: 'no_change' }))
  })

  it('does not add a final newline when the original file did not have one', async () => {
    const { store, session } = create()
    const originalWithoutNewline = ORIGINAL.slice(0, -1)
    const repairedWithoutNewline = FIXED.slice(0, -1)
    store.dispatch('updateCode2', originalWithoutNewline)
    mocks.runRepairJob.mockResolvedValue({ code: repairedWithoutNewline, metrics: {} })
    await session.request('manual')

    expect(session.state.candidate).toBe(repairedWithoutNewline)
    session.previewReady(session.state.sessionId)
    await session.apply()
    expect(store.state.diagram.code).toBe(repairedWithoutNewline)
    expect(store.state.diagram.code.endsWith('\n')).toBe(false)
  })

  it('never presents unchanged or invalid output as a ready fix', async () => {
    const { session } = create()
    mocks.runRepairJob.mockResolvedValueOnce({ code: ORIGINAL, metrics: {} })
    await session.request('manual')
    expect(session.state.phase).toBe('failed')

    mocks.runRepairJob.mockResolvedValueOnce({ code: FIXED, metrics: {} })
    mocks.validateCandidate.mockResolvedValueOnce(false)
    await session.request('manual')
    expect(session.state.phase).toBe('failed')
    expect(session.state.candidate).toBe('')
    expect(mocks.trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_repair_succeeded', expect.anything())
  })

  it.each(['preparing', 'previewing'])('cancels once during %s and ignores a late response', async phase => {
    const { store, session } = create()
    const gate = deferred<void>()
    if (phase === 'preparing') mocks.runRepairJob.mockReturnValueOnce(gate.promise.then(() => ({ code: FIXED, metrics: {} })))
    else mocks.validateCandidate.mockReturnValueOnce(gate.promise.then(() => true))
    const pending = session.request()
    await settle()
    const id = session.state.sessionId
    expect(session.state.phase).toBe(phase)

    session.cancelRequest()
    session.cancelRequest()
    expect(mocks.runRepairJob.mock.calls[0][0].signal.aborted).toBe(true)
    gate.resolve()
    await pending
    session.previewReady(id)
    expect(session.state).toMatchObject({ phase: 'idle', candidate: '' })
    expect(store.state.diagram.code).toBe(ORIGINAL)
    expect(mocks.trackAnalyticsEvent.mock.calls.filter(([event]) => event === 'ai_repair_cancelled')).toEqual([
      ['ai_repair_cancelled', expect.objectContaining({ repair_cancel_reason: 'user_cancelled', repair_session_id: id })],
    ])
    expect(mocks.trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_repair_failed', expect.anything())
    expect(mocks.trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_repair_succeeded', expect.anything())
  })

  it('tracks review switches once and preserves both views when applying from the bar after closing', async () => {
    const { session, store } = create()
    await makeCandidate(session)
    session.previewReady(session.state.sessionId)
    session.openPreview()
    session.openPreview()
    expect(session.state).toMatchObject({ reviewOpen: true, reviewView: 'preview' })
    session.openDiff()
    session.openDiff()
    expect(session.state.reviewView).toBe('diff')
    session.openPreview()
    expect(session.state.reviewView).toBe('preview')
    session.closeReview()
    session.openDiff()
    session.closeReview()
    expect(session.state).toMatchObject({ reviewOpen: false, phase: 'ready', candidate: FIXED })
    expect(store.state.diagram.code).toBe(ORIGINAL)
    expect(mocks.trackAnalyticsEvent.mock.calls.filter(([event]) => event.endsWith('_opened'))
      .map(([event, props]) => [event, props.repair_review_source])).toEqual([
      ['ai_repair_preview_opened', 'bar'],
      ['ai_repair_diff_opened', 'switch'],
      ['ai_repair_preview_opened', 'switch'],
      ['ai_repair_diff_opened', 'bar'],
    ])
    await session.apply()
    expect(store.state.diagram.code).toBe(FIXED)
    expect(mocks.trackAnalyticsEvent).toHaveBeenCalledWith('ai_repair_applied', expect.objectContaining({ repair_review_path: 'both' }))
  })

  it.each([true, false])('ignores an older Apply validation (%s) during a retry on identical source', async valid => {
    const { session, store } = create()
    await makeCandidate(session)
    session.previewReady(session.state.sessionId)
    session.openPreview()
    const oldValidation = deferred<boolean>()
    mocks.validateCandidate.mockReturnValueOnce(oldValidation.promise)
    const oldApply = session.apply()
    session.dismiss()

    const replacement = FIXED.replace('fixed', 'retry')
    await makeCandidate(session, replacement)
    const id = session.state.sessionId
    session.previewReady(id)
    const validation = deferred<boolean>()
    mocks.validateCandidate.mockReturnValueOnce(validation.promise)
    const applying = session.apply()
    oldValidation.resolve(valid)
    await oldApply
    expect(store.state.diagram.code).toBe(ORIGINAL)
    expect(session.state).toMatchObject({ phase: 'ready', sessionId: id, candidate: replacement, applying: true })
    expect(mocks.trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_repair_failed', expect.anything())
    expect(mocks.trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_repair_applied', expect.anything())

    validation.resolve(true)
    await applying
    expect(store.state.diagram.code).toBe(replacement)
    expect(mocks.trackAnalyticsEvent).toHaveBeenCalledWith('ai_repair_applied',
      expect.objectContaining({ repair_session_id: id, repair_review_path: 'direct' }))
  })
})
