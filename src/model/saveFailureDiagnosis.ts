// Diagnosis of a failed custom-content CREATE that Confluence answered with a
// 404 NOT_FOUND envelope.
//
// Why this exists (2026-08-29 incident, one Lite tenant, 47 save_failed in a
// day = 58% of its save attempts): every event carried the same
// `[{"status":404,"code":"NOT_FOUND","title":"Not Found","detail":null}]` and
// nothing else, so the cause had to be reproduced by hand. On lite-stg
// (2026-08-30, four space-permission sets) that bare envelope came back only
// when the caller lacked the space's "Add attachments" permission — a user
// holding "Add pages" could still edit the page and PUT an existing diagram,
// but could not POST a new one. A page id that does not resolve for the caller
// (bogus id, another user's unpublished draft) returns a DIFFERENT, descriptive
// title ("Unable to find container content…"), and an unknown type is a 400.
// Confluence exposes the same verdict read-only: GET /rest/api/content/{id}
// ?expand=operations lists `create / <our custom-content type>` only alongside
// `create / attachment`.
//
// Everything in this module is pure so the classification and the message
// choice are unit-testable without the wrapper; ApWrapper2.diagnoseCreateNotFound
// performs the single probe request and feeds its body through
// parseContentOperations.

import { NO_PAGE_EDIT_PERMISSION_MESSAGE, isNoPageEditPermissionError } from '@/features/titleDraft/canEdit';
import type { CreateNotFoundShape, MacroTypeValue, SaveFailureProbeStatus, SpaceProbeStatus, Surface } from '@/utils/analytics/catalog';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';

export interface SaveFailureDiagnosis {
  probe_status: SaveFailureProbeStatus;
  page_reachable?: boolean;
  page_status?: string;
  probe_http_status?: number;
  can_create_cc_type?: boolean;
  can_create_attachment?: boolean;
  can_create_page?: boolean;
  can_update_page?: boolean;
  /** Host page `createdAt` (ISO) when the probe could read the page. */
  page_created_at?: string;
  /**
   * Control read of the host SPACE, made only when the page probe answered
   * page_unreachable. `ok` while the page is unreachable points at a
   * page-level cause; `not_visible` says the caller lost the whole space at
   * that moment (Confluence could not settle the user's permissions).
   */
  space_probe_status?: SpaceProbeStatus;
  space_probe_http_status?: number;
  /** Real HTTP status and Atlassian trace id of the two probe GETs. */
  probe_response_status?: number;
  probe_trace_id?: string;
  draft_probe_response_status?: number;
  draft_probe_trace_id?: string;
}

export const GENERIC_SAVE_FAILED_MESSAGE = 'Failed to save. Please try again.';

/**
 * Classify the 404 NOT_FOUND envelope on an error thrown by
 * ApWrapper2.assertSavedCustomContent (`status` / `code` / `responseErrors`).
 * Returns undefined when the error is not a 404 NOT_FOUND envelope at all
 * (network failure, 400, 5xx) — those are not this module's business.
 */
export function classifyCreateNotFound(error: any): CreateNotFoundShape | undefined {
  const first = Array.isArray(error?.responseErrors) ? error.responseErrors[0] : undefined;
  const status = error?.status ?? first?.status;
  const code = error?.code ?? first?.code;
  if (status !== 404 || code !== 'NOT_FOUND') return undefined;
  const title = String(first?.title ?? '');
  if (title === 'Not Found') return 'bare_not_found';
  if (title.startsWith('Unable to find container content')) return 'container_not_found';
  return 'other';
}

/**
 * Read the caller's own operations on the host page out of a
 * `GET /api/v2/pages/{id}?include-operations=true` body (`operations.results`),
 * or the older v1 `?expand=operations` body (`operations` array). `ccType` is
 * the fully qualified custom-content type the failed POST used
 * (ApWrapper2.getCustomContentType()).
 */
export function parseContentOperations(body: any, ccType: string): SaveFailureDiagnosis {
  if (!body || typeof body !== 'object') return { probe_status: 'failed' };
  // forgeRequest returns the parsed body regardless of HTTP status. A v1
  // error arrives as `{ statusCode, message, … }`; a v2 error as
  // `{ errors: [{ status, code, title }] }`. Neither carries content fields.
  const httpStatus: number | undefined =
    typeof body.statusCode === 'number' ? body.statusCode
    : Array.isArray(body.errors) && typeof body.errors[0]?.status === 'number' ? body.errors[0].status
    : undefined;
  if (httpStatus !== undefined && httpStatus >= 400) {
    return { probe_status: 'page_unreachable', page_reachable: false, probe_http_status: httpStatus };
  }
  const base: SaveFailureDiagnosis = {
    probe_status: 'failed',
    page_reachable: true,
    page_status: typeof body.status === 'string' ? body.status : undefined,
  };
  if (typeof body.createdAt === 'string') base.page_created_at = body.createdAt;
  const operations: any[] | undefined = Array.isArray(body.operations)
    ? body.operations
    : Array.isArray(body.operations?.results) ? body.operations.results : undefined;
  // An empty list proves nothing — every reachable page lists at least
  // `read/page` — and `ok` + all-false would name a permission the probe never
  // saw. Keep it inconclusive so the generic copy is shown.
  if (!operations || operations.length === 0) return base;
  const has = (operation: string, targetType: string) =>
    operations.some((op: any) => op?.operation === operation && op?.targetType === targetType);
  return {
    ...base,
    probe_status: 'ok',
    can_create_cc_type: has('create', ccType),
    can_create_attachment: has('create', 'attachment'),
    can_create_page: has('create', 'page'),
    can_update_page: has('update', 'page'),
  };
}

/**
 * Read the space control probe: `GET /api/v2/spaces/{id}` (a space body) or
 * `GET /api/v2/spaces?keys=…` (a `results` listing, empty when the caller
 * cannot see the space). Error envelopes keep their HTTP status.
 */
export function parseSpaceProbe(body: any): Pick<SaveFailureDiagnosis, 'space_probe_status' | 'space_probe_http_status'> {
  if (!body || typeof body !== 'object') return { space_probe_status: 'failed' };
  const httpStatus: number | undefined =
    typeof body.statusCode === 'number' ? body.statusCode
    : Array.isArray(body.errors) && typeof body.errors[0]?.status === 'number' ? body.errors[0].status
    : undefined;
  if (httpStatus !== undefined && httpStatus >= 400) {
    return { space_probe_status: 'not_visible', space_probe_http_status: httpStatus };
  }
  if (Array.isArray(body.results)) {
    return { space_probe_status: body.results.length > 0 ? 'ok' : 'not_visible' };
  }
  if (body.id !== undefined || typeof body.key === 'string') return { space_probe_status: 'ok' };
  return { space_probe_status: 'failed' };
}

/**
 * True for the one failure that is retried automatically: Confluence answered
 * the create with the bare "Not Found" envelope AND the host page probe could
 * not see the page either. No stable permission state gives both answers — a
 * page the caller cannot see answers "Unable to find container content"
 * (container_not_found), and a missing "Add attachments" permission leaves
 * the page readable (lite-stg, 2026-12-05). Production saw it in bursts that
 * cleared on their own within minutes (one tenant for an hour on 2026-10-29,
 * the whole fleet during the 2026-11-23 Atlassian auth incident), while users
 * clicked Publish 20–30 times. Every other shape is final and never retried.
 */
export function isTransientAccessFailure(
  shape: CreateNotFoundShape | undefined,
  diagnosis: SaveFailureDiagnosis | undefined,
): boolean {
  return shape === 'bare_not_found' && diagnosis?.probe_status === 'page_unreachable';
}

/**
 * The toast / dialog copy for a failed save. Only a probe that positively
 * shows the caller cannot create our type names the permission; every other
 * outcome keeps the historical generic text so an unproven cause is never
 * presented as fact.
 */
export function userMessageForSaveFailure(diagnosis: SaveFailureDiagnosis | undefined): string {
  if (!diagnosis) return GENERIC_SAVE_FAILED_MESSAGE;
  // An unreachable page used to say "publish it first". Drafts are supported
  // (lite-stg 2026-12-05), so that advice was wrong; keep the generic copy.
  if (diagnosis.probe_status === 'ok' && diagnosis.can_create_cc_type === false) {
    return "Failed to save: you don't have the \"Add attachments\" permission in this space, which Confluence requires to create a diagram. Ask a space admin to grant it — retrying will not help.";
  }
  return GENERIC_SAVE_FAILED_MESSAGE;
}

export interface SaveFailureContext {
  surface: Surface;
  macro_type?: MacroTypeValue;
}

export interface CreateNotFoundProber {
  diagnoseCreateNotFound(): Promise<SaveFailureDiagnosis>;
}

/** Upper bound on the probe; the toast must not wait on a wedged request. */
export const DEFAULT_PROBE_TIMEOUT_MS = 3000;

/**
 * The one call every editor's save catch block makes. For a create-time 404
 * it runs the operations probe (time-capped), records the verdict on
 * `save_failed_diagnosed`, and returns the copy to show; for any other error
 * it returns the generic copy without a request or an event. Never rejects.
 */
/**
 * Property name on a thrown save error that saveWithTransientRetry has
 * already probed and recorded; diagnoseSaveFailure returns it as-is so one
 * failed POST never produces two save_failed_diagnosed events.
 */
export const DIAGNOSED_MESSAGE_KEY = 'diagnosedSaveFailureMessage';

/** Set on the final error when the automatic retries gave up on the transient-access shape. */
export const TRANSIENT_GIVE_UP_KEY = 'transientAccessGaveUp';

/**
 * True when saveWithTransientRetry rethrew after giving up on the
 * transient-access shape. Editors then show the sticky notice
 * (utils/syncFailedLine.ts, after flushing the draft) instead of the timed toast.
 */
export function isTransientAccessGiveUp(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as any)[TRANSIENT_GIVE_UP_KEY] === true);
}

interface RetryContext {
  auto_retry_attempt?: number;
  auto_retry_scheduled?: boolean;
}

async function probeAndRecord(
  error: any,
  shape: CreateNotFoundShape,
  ctx: SaveFailureContext,
  prober: CreateNotFoundProber,
  timeoutMs: number,
  retry: RetryContext = {},
  decideRetry?: (diagnosis: SaveFailureDiagnosis) => boolean,
): Promise<{ diagnosis: SaveFailureDiagnosis; retry: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<SaveFailureDiagnosis>((resolve) => {
    timer = setTimeout(() => resolve({ probe_status: 'failed' }), timeoutMs);
  });
  let diagnosis: SaveFailureDiagnosis;
  try {
    diagnosis = await Promise.race([prober.diagnoseCreateNotFound(), timeout]);
  } catch {
    diagnosis = { probe_status: 'failed' };
  } finally {
    if (timer) clearTimeout(timer);
  }
  const willRetry = decideRetry ? decideRetry(diagnosis) : false;
  trackAnalyticsEvent('save_failed_diagnosed', {
    feature_area: 'macro',
    surface: ctx.surface,
    macro_type: ctx.macro_type,
    error_shape: shape,
    error_code: error?.code ?? undefined,
    // Real HTTP status and Atlassian trace id of the failed write.
    response_http_status: error?.responseHttpStatus ?? undefined,
    trace_id: error?.traceId ?? undefined,
    trace_header: error?.traceHeader ?? undefined,
    ...retry,
    ...(decideRetry ? { auto_retry_scheduled: willRetry } : {}),
    ...diagnosis,
  });
  return { diagnosis, retry: willRetry };
}

/**
 * The one call every editor's save catch block makes. For a create-time 404
 * it runs the operations probe (time-capped), records the verdict on
 * `save_failed_diagnosed`, and returns the copy to show; for any other error
 * it returns the generic copy without a request or an event. An error that
 * saveWithTransientRetry already diagnosed returns its recorded copy without
 * probing again. Never rejects.
 */
export async function diagnoseSaveFailure(
  error: any,
  ctx: SaveFailureContext,
  prober: CreateNotFoundProber,
  opts: { timeoutMs?: number } = {},
): Promise<string> {
  if (typeof error?.[DIAGNOSED_MESSAGE_KEY] === 'string') return error[DIAGNOSED_MESSAGE_KEY];
  if (isNoPageEditPermissionError(error)) return NO_PAGE_EDIT_PERMISSION_MESSAGE;
  const shape: CreateNotFoundShape | undefined = error?.errorShape ?? classifyCreateNotFound(error);
  if (!shape) return GENERIC_SAVE_FAILED_MESSAGE;
  const { diagnosis } = await probeAndRecord(error, shape, ctx, prober, opts.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS);
  if (error && typeof error === 'object') {
    try { error[SAVE_DIAGNOSIS_KEY] = diagnosis; } catch { /* frozen error */ }
  }
  return userMessageForSaveFailure(diagnosis);
}

/**
 * Pauses before each automatic retry: three retries, about 15 s in all with
 * the requests. The user is watching "Publishing…", so the editor is not kept
 * busy longer; longer outages are left to the background sync (release 3).
 */
export const AUTO_RETRY_DELAYS_MS: readonly number[] = [2_000, 4_000, 8_000];

export interface SaveRetryNotice {
  /** 1-based number of the retry about to run. */
  attempt: number;
  maxAttempts: number;
  delayMs: number;
}

export interface SaveWithTransientRetryOptions {
  delaysMs?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
  /** Called before each pause, so the Publish button can say it is retrying. */
  onRetry?: (notice: SaveRetryNotice) => void;
  timeoutMs?: number;
  /** Release 3: also retry 429 / 5xx / network / timeout. Default false = release 2. */
  retryServerAndNetwork?: boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Structured probe result attached to a final save error (see provesNoCreatePermission). */
export const SAVE_DIAGNOSIS_KEY = 'saveFailureDiagnosis';

/**
 * ADR-0013 E1: true only when the probe PROVED the caller cannot create our
 * content type on a reachable page (no "Add attachments"). Every other cause
 * is unproven and stays silent.
 */
export function provesNoCreatePermission(error: unknown): boolean {
  const d = error && typeof error === 'object' ? (error as any)[SAVE_DIAGNOSIS_KEY] : undefined;
  return !!d && d.probe_status === 'ok' && d.can_create_cc_type === false;
}

function statusOf(error: any): number | undefined {
  const raw = error?.status ?? error?.statusCode ?? error?.responseHttpStatus;
  const n = typeof raw === 'string' ? Number(raw) : raw;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
}

/**
 * Release 3 (owner 2026-12-05): failure classes retried silently in the same
 * ~15 s window as the transient-access 404 — 429, 5xx, a network failure and
 * a Forge bridge timeout. A 4xx validation answer is not one of them.
 */
export function isTransientServerOrNetworkFailure(error: any): boolean {
  // ADR-0013: the draftKey lookup before a create failed (listing 5xx,
  // network). Retry it in the same window rather than committing at once.
  if (error?.name === 'DraftKeyLookupFailedError') return true;
  const status = statusOf(error);
  if (status !== undefined) return status === 429 || status >= 500;
  const name = String(error?.name ?? '');
  const message = String(error?.message ?? error ?? '');
  if (name === 'TypeError' && /failed to fetch|networkerror|load failed|network request failed/i.test(message)) return true;
  if (name === 'TimeoutError' || /timed? ?out/i.test(message)) return true;
  return false;
}

/**
 * Run `save`; when it fails with the transient-access shape
 * (isTransientAccessFailure) wait and run it again, up to
 * AUTO_RETRY_DELAYS_MS.length times. The caller's editor state is untouched:
 * `save` reads it afresh on each attempt. Every create 404 is probed and
 * recorded once (save_failed_diagnosed with auto_retry_attempt /
 * auto_retry_scheduled). Any other failure is rethrown at once, unprobed when
 * it is not a create 404. The final error carries the toast copy under
 * DIAGNOSED_MESSAGE_KEY so the caller's diagnoseSaveFailure does not probe a
 * second time.
 */
export async function saveWithTransientRetry<T>(
  save: () => Promise<T>,
  ctx: SaveFailureContext,
  prober: CreateNotFoundProber,
  opts: SaveWithTransientRetryOptions = {},
): Promise<T> {
  const delays = opts.delaysMs ?? AUTO_RETRY_DELAYS_MS;
  const sleep = opts.sleep ?? defaultSleep;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  for (let attempt = 0; ; attempt++) {
    try {
      return await save();
    } catch (error: any) {
      const shape: CreateNotFoundShape | undefined = error?.errorShape ?? classifyCreateNotFound(error);
      if (!shape) {
        if (opts.retryServerAndNetwork === true && attempt < delays.length && isTransientServerOrNetworkFailure(error)) {
          const delayMs = delays[attempt];
          opts.onRetry?.({ attempt: attempt + 1, maxAttempts: delays.length, delayMs });
          await sleep(delayMs);
          continue;
        }
        throw error;
      }
      const canRetry = attempt < delays.length;
      const { diagnosis, retry } = await probeAndRecord(
        error, shape, ctx, prober, timeoutMs,
        { auto_retry_attempt: attempt },
        (d) => canRetry && isTransientAccessFailure(shape, d),
      );
      if (!retry) {
        if (error && typeof error === 'object') {
          try {
            error[DIAGNOSED_MESSAGE_KEY] = userMessageForSaveFailure(diagnosis);
            error[TRANSIENT_GIVE_UP_KEY] = isTransientAccessFailure(shape, diagnosis);
            error[SAVE_DIAGNOSIS_KEY] = diagnosis;
          } catch { /* frozen error */ }
        }
        throw error;
      }
      const delayMs = delays[attempt];
      opts.onRetry?.({ attempt: attempt + 1, maxAttempts: delays.length, delayMs });
      await sleep(delayMs);
    }
  }
}

export type PublishFailureClass = 'commit' | 'commit-failed-permission' | 'refused';

/**
 * ADR-0013 release 3 (review items 5 and 9): what a failed Publish does after
 * the silent retries.
 * - `commit-failed-permission`: the probe PROVED the author cannot create our
 *   type (E1). Commit and close; the macro shows Failed with the cause.
 * - `refused`: a permanent answer (4xx other than the bare transient 404, 409
 *   and 429; a 404 naming a missing container). The write is invalid, so it
 *   is refused (E2): the editor stays open, nothing is committed, and nothing
 *   retries it forever.
 * - `commit`: everything else (transient access, 409, 429, 5xx, network,
 *   timeout, unknown). Commit and close; the author's browser syncs later.
 */
export function classifyPublishFailure(error: unknown): PublishFailureClass {
  // Refused before any write; a later sync could never land it.
  if (isNoPageEditPermissionError(error)) return 'refused';
  if (provesNoCreatePermission(error)) return 'commit-failed-permission';
  const e: any = error;
  const raw = e?.status ?? e?.statusCode ?? e?.responseHttpStatus;
  const status = typeof raw === 'string' ? Number(raw) : raw;
  if (typeof status !== 'number' || !Number.isFinite(status)) return 'commit';
  if (status === 404) {
    const shape = e?.errorShape ?? classifyCreateNotFound(e);
    return shape === 'container_not_found' ? 'refused' : 'commit';
  }
  if (status === 409 || status === 429) return 'commit';
  if (status >= 400 && status < 500) return 'refused';
  return 'commit';
}
