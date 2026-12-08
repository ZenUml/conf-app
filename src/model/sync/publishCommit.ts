// ADR-0013 5.1, release 3. The content write failed after the silent retries.
// Publish still takes effect:
//   1. content write (with retries)        <- already failed when this runs
//   2. local copy written synchronously and read back
//   3. commit the macro (view.submit, or view.close on a surface that cannot
//      submit)
//   nothing after the commit: it can destroy the iframe.
// Only when step 2 fails (no local copy can be kept) does Publish NOT close:
// the user's work could be lost, which is the one case that may interrupt
// (P3).

import { writeLocalCopySync, type LocalCopy, type LocalCopyFailure } from './localCopy';

export type FailedPublishResult = 'committed' | 'local-copy-failed' | 'commit-failed';

export interface FailedPublishInput {
  cloudId: string | null | undefined;
  accountId: string | null | undefined;
  pageId?: string;
  macroType: string;
  operation: 'create' | 'update';
  draftKey?: string;
  contentId?: string;
  baseVersion?: number;
  title: string;
  /** The diagram body the editor tried to save. */
  body: Record<string, any>;
  /** Commit the macro: view.submit(config) or view.close(). Called last. */
  commit: () => Promise<unknown>;
  /**
   * Called after the local copy is proven, before the commit (draft clear,
   * journey end). A returned promise is awaited within the same deadline as
   * the deferred event: the commit can destroy the iframe.
   */
  beforeCommit?: () => void | Promise<void>;
  /**
   * trackBeforeCommit in the app; injected for tests. The deferred event is
   * awaited before the commit (#112): the commit can destroy the iframe.
   */
  track?: (event: any, props: any) => void | Promise<void>;
  now?: () => number;
  error?: unknown;
  /** E1: the probe proved the author cannot create; the copy starts Failed. */
  failure?: LocalCopyFailure;
}

/** Upper bound on waiting for the events sent before the commit (shared). */
export const DEFERRED_EVENT_WAIT_MS = 1500;

async function settleWithin(p: void | Promise<void>, ms: number): Promise<void> {
  if (!p || typeof (p as any).then !== 'function') return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([p, new Promise<void>((r) => { timer = setTimeout(r, ms); })]);
  } catch {
    // telemetry only
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function commitFailedPublish(input: FailedPublishInput): Promise<FailedPublishResult> {
  const track = input.track ?? (() => {});
  const operationMode = input.operation === 'create' ? 'create' : 'edit';
  const base = {
    feature_area: 'macro',
    surface: 'editor',
    macro_type: input.macroType,
    operation_mode: operationMode,
    ...(input.contentId ? { custom_content_id: input.contentId } : {}),
  };
  const keyed = input.operation === 'create' ? !!input.draftKey : !!input.contentId;
  const copy: LocalCopy = {
    v: 1,
    operation: input.operation,
    ...(input.draftKey ? { draftKey: input.draftKey } : {}),
    ...(input.contentId ? { contentId: input.contentId } : {}),
    ...(input.baseVersion !== undefined ? { baseVersion: input.baseVersion } : {}),
    accountId: input.accountId ?? '',
    ...(input.pageId ? { pageId: input.pageId } : {}),
    macroType: input.macroType,
    title: input.title,
    body: input.body,
    keptAt: (input.now ?? Date.now)(),
    attemptCount: 0,
    state: input.failure ? 'failed' : 'not_synced',
    ...(input.failure ? { failure: input.failure } : {}),
  };
  const kept = keyed && !!input.cloudId && !!input.accountId && writeLocalCopySync(input.cloudId, copy);
  if (!kept) {
    track('local_copy_write_failed', {
      ...base,
      failure_reason: !keyed ? 'no_key' : !input.cloudId ? 'no_cloud_id' : !input.accountId ? 'no_account' : 'storage_write_failed',
    });
    return 'local-copy-failed';
  }
  const err: any = input.error;
  const status = err?.status ?? err?.statusCode;
  // Awaited, bounded by one shared deadline: the commit below can destroy the
  // iframe (#112).
  const deadline = Date.now() + DEFERRED_EVENT_WAIT_MS;
  await settleWithin(track('diagram_sync_deferred', {
    ...base,
    sync_state: copy.state,
    ...(input.failure ? { failure_reason: input.failure } : {}),
    ...(typeof status === 'number' ? { http_status: status } : {}),
    ...(err?.errorShape ? { error_shape: err.errorShape } : {}),
  }), deadline - Date.now());
  let before: void | Promise<void>;
  try {
    before = input.beforeCommit?.();
  } catch {
    // telemetry and draft clearing must not block the commit
  }
  await settleWithin(before, Math.max(0, deadline - Date.now()));
  try {
    await input.commit();
    return 'committed';
  } catch (e: any) {
    // Review F3: the deferred event above was followed by a commit that did
    // not land; the copy is kept and the editor stays open.
    track('diagram_sync_failed', {
      ...base,
      sync_state: copy.state,
      failure_reason: 'commit_failed',
      error_message: String(e?.message ?? e).slice(0, 300),
    });
    return 'commit-failed';
  }
}
