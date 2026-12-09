/**
 * The one way backend code calls an outside HTTP service (#941).
 *
 * A Worker keeps the inbound request open while it waits on a subrequest, so
 * a stalled upstream holds every request that touches it. `fetchOut` puts a
 * time limit on each call and, when it runs out, throws
 * `UpstreamTimeoutError` named after the upstream, so `captureError` groups
 * stalls by upstream instead of by stack.
 *
 * The limit covers the whole call: the wait for the headers and the body
 * read. A body that stalls past the budget errors with the same
 * `UpstreamTimeoutError`; the caller's own signal also keeps working until
 * the body ends.
 */

/** Per-upstream budgets. A Mixpanel import can wait; an OAuth exchange inside a browser redirect cannot. */
export const DEFAULT_TIMEOUT_MS = 10_000;
export const CONFLUENCE_TIMEOUT_MS = 15_000;
/** Attachment uploads send the diagram body, so they get more time than reads. */
export const CONFLUENCE_UPLOAD_TIMEOUT_MS = 30_000;
export const ATLASSIAN_OAUTH_TIMEOUT_MS = 10_000;
export const TENANT_INFO_TIMEOUT_MS = 5_000;
export const MIXPANEL_TIMEOUT_MS = 15_000;
export const RESEND_TIMEOUT_MS = 10_000;
export const DIAGRAMLY_TIMEOUT_MS = 15_000;

export class UpstreamTimeoutError extends Error {
  readonly upstream: string;
  readonly host: string;
  readonly timeoutMs: number;

  constructor(upstream: string, host: string, timeoutMs: number) {
    super(`${upstream} did not respond within ${timeoutMs} ms (${host})`);
    this.name = 'UpstreamTimeoutError';
    this.upstream = upstream;
    this.host = host;
    this.timeoutMs = timeoutMs;
  }
}

export interface FetchOutInit extends RequestInit {
  /** Upstream name for errors and grouping, e.g. 'confluence', 'mixpanel'. */
  name: string;
  timeoutMs?: number;
}

function hostOf(url: string | URL | Request): string {
  try {
    const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    return new URL(href).host;
  } catch {
    return 'unknown';
  }
}

export async function fetchOut(url: string | URL | Request, init: FetchOutInit): Promise<Response> {
  const { name, timeoutMs = DEFAULT_TIMEOUT_MS, signal: callerSignal, ...rest } = init;
  const controller = new AbortController();
  let timedOut = false;
  // Set once the headers are in: lets the timer and the caller error the body.
  let failBody: ((reason: unknown) => void) | undefined;
  const cleanup = () => {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    const error = new UpstreamTimeoutError(name, hostOf(url), timeoutMs);
    failBody?.(error);
    controller.abort(error);
  }, timeoutMs);
  // Keep the caller's own abort working next to the timeout. Manual wiring
  // instead of AbortSignal.any: not checked on our compatibility date.
  const onCallerAbort = () => {
    failBody?.(callerSignal?.reason);
    controller.abort(callerSignal?.reason);
  };
  if (callerSignal) {
    if (callerSignal.aborted) onCallerAbort();
    else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  let response: Response;
  try {
    response = await fetch(url as RequestInfo, { ...rest, signal: controller.signal });
  } catch (error) {
    cleanup();
    if (timedOut) throw new UpstreamTimeoutError(name, hostOf(url), timeoutMs);
    throw error;
  }
  if (!response.body) {
    cleanup();
    return response;
  }

  // The budget runs on until the body ends or is cancelled.
  const budgeted = new TransformStream<Uint8Array, Uint8Array>({
    start(streamController) {
      failBody = (reason) => {
        try { streamController.error(reason); } catch { /* already closed */ }
      };
    },
    flush() {
      cleanup();
    },
  });
  const body = response.body.pipeThrough(budgeted);
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/** A `fetch`-shaped function with a fixed upstream name and budget, for code that injects `fetchImpl`. */
export function timedFetch(name: string, timeoutMs: number) {
  return (url: string | URL | Request, init?: RequestInit): Promise<Response> =>
    fetchOut(url, { ...init, name, timeoutMs });
}

/**
 * GET `https://<host>/_edge/tenant_info` (Atlassian's public site → cloudId
 * lookup). `host` is the full site host, e.g. `example.atlassian.net`.
 */
export function fetchTenantInfo(host: string): Promise<Response> {
  return fetchOut(`https://${host}/_edge/tenant_info`, {
    name: 'atlassian-tenant-info',
    timeoutMs: TENANT_INFO_TIMEOUT_MS,
    headers: { Accept: 'application/json', 'User-Agent': 'ZenUML-Support-Automation/1.0' },
  });
}
