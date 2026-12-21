import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DiagramType } from '@/model/Diagram/Diagram'

const generateService = vi.hoisted(() => ({
  startFixDiagram: vi.fn(),
  getFixDiagramStatus: vi.fn(),
}))

vi.mock('@/services/GenerateService', () => generateService)

import { REPAIR_POLL_MS, REPAIR_TIMEOUT_MS, RepairJobError, runRepairJob } from './repairJob'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function input(signal = new AbortController().signal) {
  return { code: 'customer source: A -> B', error: 'customer parser error', type: DiagramType.Sequence, signal }
}

async function settle() {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
  generateService.startFixDiagram.mockReset()
  generateService.getFixDiagramStatus.mockReset()
  generateService.startFixDiagram.mockResolvedValue({ jobId: 'private-job-id' })
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('runRepairJob', () => {
  it('polls a pending job once per interval until completion, then returns output and bounded metrics', async () => {
    generateService.getFixDiagramStatus
      .mockResolvedValueOnce({ id: 'private-job-id', status: 'QUEUED' })
      .mockResolvedValueOnce({ id: 'private-job-id', status: 'PROCESSING' })
      .mockResolvedValueOnce({ id: 'private-job-id', status: 'COMPLETED', output: {
        diagramCode: 'fixed source', durationMs: 321, llmDurationMs: 210, repairAttempts: 2,
        model: 'model-x', reasoningDisabled: true,
      } })
    const result = runRepairJob(input())
    await settle()
    expect(generateService.startFixDiagram).toHaveBeenCalledOnce()
    expect(generateService.getFixDiagramStatus).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(REPAIR_POLL_MS)
    expect(generateService.getFixDiagramStatus).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(REPAIR_POLL_MS)
    await expect(result).resolves.toMatchObject({
      code: 'fixed source',
      metrics: {
        poll_count: 3,
        poll_interval_ms: REPAIR_POLL_MS,
        timeout_budget_ms: REPAIR_TIMEOUT_MS,
        backend_duration_ms: 321,
        backend_llm_duration_ms: 210,
        repair_attempts: 2,
        ai_model: 'model-x',
        reasoning_disabled: true,
      },
    })
    expect(generateService.getFixDiagramStatus).toHaveBeenCalledTimes(3)
  })

  it.each(['start', 'poll'] as const)('enforces the same 120-second total deadline when %s hangs', async (hangingPhase) => {
    if (hangingPhase === 'start') {
      generateService.startFixDiagram.mockReturnValue(new Promise(() => {}))
    } else {
      generateService.getFixDiagramStatus.mockReturnValue(new Promise(() => {}))
    }
    const result = runRepairJob(input())
    const rejection = result.catch(error => error as RepairJobError)
    const settledEarly = vi.fn()
    void result.then(settledEarly, settledEarly)
    await settle()
    await vi.advanceTimersByTimeAsync(REPAIR_TIMEOUT_MS - 1)
    expect(settledEarly).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    const error = await rejection
    expect(error).toBeInstanceOf(RepairJobError)
    expect(error.metrics).toMatchObject({ timeout_budget_ms: REPAIR_TIMEOUT_MS, failure_phase: 'timeout' })
    expect(generateService.getFixDiagramStatus).toHaveBeenCalledTimes(hangingPhase === 'poll' ? 1 : 0)
  })

  it('aborts polling delay without making another status request', async () => {
    const controller = new AbortController()
    generateService.getFixDiagramStatus.mockResolvedValue({ id: 'private-job-id', status: 'QUEUED' })
    const result = runRepairJob(input(controller.signal))
    const rejection = result.catch(error => error as DOMException)
    await settle()
    expect(generateService.getFixDiagramStatus).toHaveBeenCalledTimes(1)

    controller.abort()
    expect(await rejection).toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(REPAIR_POLL_MS * 2)
    expect(generateService.getFixDiagramStatus).toHaveBeenCalledTimes(1)
  })

  it('ignores a late poll response after abort and does not poll again', async () => {
    const controller = new AbortController()
    const lateStatus = deferred<any>()
    generateService.getFixDiagramStatus.mockReturnValue(lateStatus.promise)
    const result = runRepairJob(input(controller.signal))
    const rejection = result.catch(error => error as DOMException)
    await settle()
    expect(generateService.getFixDiagramStatus).toHaveBeenCalledOnce()

    controller.abort()
    expect(await rejection).toMatchObject({ name: 'AbortError' })
    lateStatus.resolve({ id: 'private-job-id', status: 'COMPLETED', output: { diagramCode: 'late source' } })
    await settle()
    await vi.advanceTimersByTimeAsync(REPAIR_POLL_MS * 2)
    expect(generateService.getFixDiagramStatus).toHaveBeenCalledOnce()
  })

  it('reports FAILED with bounded metrics and excludes source, raw error, and job id', async () => {
    generateService.getFixDiagramStatus.mockResolvedValue({
      id: 'private-job-id', status: 'FAILED', message: 'Could not produce a valid fix',
      error: 'Lexical error on customer source: A -> B',
      output: { repairAttempts: 3, durationMs: 456 },
    })
    let caught: unknown
    try { await runRepairJob(input()) } catch (error) { caught = error }

    expect(caught).toBeInstanceOf(RepairJobError)
    const error = caught as RepairJobError
    expect(error.reason).toBe('server_failed')
    expect(error.metrics).toMatchObject({
      failure_phase: 'server', backend_failure_kind: 'syntax_error',
      backend_syntax_error_kind: 'lexical_error', repair_attempts: 3,
      backend_duration_ms: 456, poll_count: 1,
    })
    const serialized = JSON.stringify({ reason: error.reason, metrics: error.metrics })
    expect(serialized).not.toContain('customer source')
    expect(serialized).not.toContain('customer parser error')
    expect(serialized).not.toContain('private-job-id')
    expect(error.metrics).not.toHaveProperty('job_id')
    expect(error.metrics).not.toHaveProperty('error')
  })

  it('rejects COMPLETED jobs with a missing or whitespace-only result', async () => {
    generateService.getFixDiagramStatus.mockResolvedValue({
      id: 'private-job-id', status: 'COMPLETED', output: { diagramCode: '  \n  ' },
    })
    await expect(runRepairJob(input())).rejects.toMatchObject({ reason: 'missing_output' })
  })
})
