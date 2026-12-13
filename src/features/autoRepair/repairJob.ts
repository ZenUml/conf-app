import { startFixDiagram, getFixDiagramStatus } from '@/services/GenerateService';
import { classifyRepairFailure } from '@/components/aiRepairFailureKind';
import type { DiagramType } from '@/model/Diagram/Diagram';
import type { AnalyticsProperties } from '@/utils/analytics/types';

export const REPAIR_POLL_MS = 1000;
export const REPAIR_TIMEOUT_MS = 120_000;
type Metrics = Partial<AnalyticsProperties>;
export class RepairJobError extends Error {
  constructor(public reason: string, public metrics: Metrics) { super(reason); }
}

/** Abort stops client polling and ignores late responses; it does not claim
 * to cancel a job already accepted by the remote service. */
export async function runRepairJob(input: {
  code: string; error: string; type: DiagramType; model?: string;
  disableReasoning?: boolean; signal: AbortSignal;
}) {
  const started = Date.now();
  const deadline = started + REPAIR_TIMEOUT_MS;
  let polls = 0;
  const metrics = (): Metrics => ({ duration_ms: Date.now() - started,
    poll_count: polls, poll_interval_ms: REPAIR_POLL_MS, timeout_budget_ms: REPAIR_TIMEOUT_MS });
  const bounded = <T>(operation: () => Promise<T>): Promise<T> => new Promise((resolve, reject) => {
    if (input.signal.aborted) { reject(new DOMException('Cancelled', 'AbortError')); return; }
    const remaining = deadline - Date.now();
    if (remaining <= 0) { reject(new RepairJobError('client_timeout', { ...metrics(), failure_phase: 'timeout' })); return; }
    const abort = () => { cleanup(); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(() => { cleanup(); reject(new RepairJobError('client_timeout', { ...metrics(), failure_phase: 'timeout' })); }, remaining);
    const cleanup = () => { clearTimeout(timer); input.signal.removeEventListener('abort', abort); };
    input.signal.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(() => {
      if (input.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      return operation();
    }).then(value => { cleanup(); return resolve(value); }, err => { cleanup(); return reject(err); });
  });
  let jobId: string;
  try {
    ({ jobId } = await bounded(() => startFixDiagram(input.code, input.error, input.type, {
      ...(input.model ? { model: input.model } : {}),
      ...(input.disableReasoning !== undefined ? { disableReasoning: input.disableReasoning } : {}),
    })));
  } catch (err: any) {
    if (err instanceof RepairJobError || err?.name === 'AbortError') throw err;
    throw new RepairJobError('start_failed', { ...metrics(), failure_phase: 'start',
      ...(typeof err?.status === 'number' ? { start_http_status: err.status } : {}) });
  }
  while (!input.signal.aborted) {
    let status: Awaited<ReturnType<typeof getFixDiagramStatus>>;
    try { polls++; status = await bounded(() => getFixDiagramStatus(jobId)); }
    catch (err: any) {
      if (err instanceof RepairJobError || err?.name === 'AbortError') throw err;
      throw new RepairJobError('poll_failed', { ...metrics(), failure_phase: 'poll' });
    }
    const out = status.output;
    const terminal: Metrics = { ...metrics(),
      ...(typeof out?.durationMs === 'number' ? { backend_duration_ms: out.durationMs } : {}),
      ...(typeof out?.llmDurationMs === 'number' ? { backend_llm_duration_ms: out.llmDurationMs } : {}),
      ...(typeof out?.repairAttempts === 'number' ? { repair_attempts: out.repairAttempts } : {}),
      ...(typeof out?.model === 'string' ? { ai_model: out.model } : {}),
      ...(typeof out?.reasoningDisabled === 'boolean' ? { reasoning_disabled: out.reasoningDisabled } : {}),
    };
    if (status.status === 'FAILED') throw new RepairJobError(out?.timedOut ? 'server_timeout' : 'server_failed', {
      ...terminal, failure_phase: out?.timedOut ? 'timeout' : 'server', ...classifyRepairFailure(status),
    });
    if (status.status === 'COMPLETED') {
      if (!out?.diagramCode?.trim()) throw new RepairJobError('missing_output', { ...terminal, failure_phase: 'server' });
      return { code: out.diagramCode, metrics: terminal };
    }
    // The abort handler clears the delay as well as the deadline listener.
    await bounded(() => new Promise<void>((resolve) => {
      const finish = () => { clearTimeout(timer); input.signal.removeEventListener('abort', finish); resolve(); };
      const timer = setTimeout(finish, REPAIR_POLL_MS);
      input.signal.addEventListener('abort', finish, { once: true });
    }));
  }
  throw new DOMException('Cancelled', 'AbortError');
}
