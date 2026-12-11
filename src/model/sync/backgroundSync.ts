// ADR-0013 5.3: the author's browser syncs its local copy in the background on
// page view. At most once per 5 minutes per diagram per browser (the attempt
// time is stored BEFORE the request, so two tabs never both create); no
// give-up limit.
//
// - create: look up by draftKey on the host page first (5.5). Found and the
//   same content: synced, nothing written. Found and different: conflict,
//   the copy is kept. Not found: create with the draftKey in the body.
// - update (edit of an existing diagram): PUT to the same content, but only
//   when Confluence still holds the version the edit started from. A newer
//   version (someone else published meanwhile) is a conflict: the copy is
//   kept and nothing is overwritten (batch 1, G2).
// - failure: Not synced yet, except when the probe PROVES the author lacks
//   the create permission (E1): Failed.
// - success: the local copy is cleared.
//
// - no page edit permission (#1604): the write gate answered "cannot update".
//   The copy is kept, marked no_edit_permission, and not tried again until
//   this page load's answer is "yes"; then it syncs in that view. A "no"
//   blocks a not-yet-synced copy before any write.
//
// Every state transition is reported through `track` (P6).

import {
  clearLocalCopy,
  readLocalCopy,
  isSyncDue,
  targetOf,
  updateLocalCopy,
  type LocalCopy,
  type LocalCopyFailure,
} from './localCopy';
import type { DraftKeyLookupResult } from './draftKeyLookup';
import { classifyPublishFailure } from '@/model/saveFailureDiagnosis';
import { isNoPageEditPermissionError, type PageEditPermission } from '@/features/titleDraft/canEdit';

export type SyncState = 'syncing' | 'synced' | 'not_synced' | 'failed' | 'conflict' | 'refused' | 'no_edit_permission';
export type SyncOutcome = 'throttled' | 'locked' | 'created' | 'updated' | 'found_existing' | 'conflict' | 'failed' | 'superseded' | 'refused' | 'blocked';

export interface SyncDeps {
  cloudId: string;
  now?: () => number;
  findByDraftKey: (pageId: string, draftKey: string) => Promise<DraftKeyLookupResult>;
  /** POST the body (it carries the draftKey). Returns the new content id. */
  createContent: (copy: LocalCopy) => Promise<string>;
  /** Current version number of an existing content, undefined when unknown. */
  getVersion: (contentId: string) => Promise<number | undefined>;
  /** PUT at exactly `nextVersion`, with no conflict retry of its own. */
  updateContent: (copy: LocalCopy, nextVersion: number) => Promise<void>;
  /** After a failed create: does the probe PROVE the create permission is missing? */
  provesNoCreatePermission?: (error: unknown) => Promise<boolean>;
  /**
   * This page load's page edit answer for this page and account: the one
   * request per load that Edit also follows (canEditPageCached).
   */
  pageEditPermission?: () => PageEditPermission | null | Promise<PageEditPermission | null>;
  onState?: (state: SyncState, copy: LocalCopy) => void;
  /** trackAnalyticsEvent in the app; injected for tests. */
  track?: (event: any, props: any) => void;
  surface?: 'viewer' | 'editor';
}

export interface SyncResult {
  outcome: SyncOutcome;
  state: SyncState;
  contentId?: string;
  copy: LocalCopy;
}

// Ids, timestamps and the editor/load-time fields the persistence layer
// strips before writing (ApWrapper2.sanitizeCustomContentBody), so a body we
// created ourselves compares equal to the copy it came from.
const VOLATILE_KEYS = new Set([
  'id', 'updatedAt', 'isNew', 'version', 'savedAt', 'source', 'isCopy', 'copyReason',
  'recoveredFromOrphan', 'recoveredFromOrphanId', 'legacyLoadBlocked', 'loadError',
  'typeRequested', 'titleDraftPristine', 'compressed',
]);

function stable(value: any): any {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const k of Object.keys(value).sort()) {
      if (VOLATILE_KEYS.has(k) || value[k] === undefined) continue;
      out[k] = stable(value[k]);
    }
    return out;
  }
  return typeof value === 'string' ? value.replace(/\s+$/, '') : value;
}

/** Same diagram content, ignoring ids, timestamps and trailing whitespace. */
export function sameDiagramContent(a: Record<string, any>, b: Record<string, any>): boolean {
  return JSON.stringify(stable(a)) === JSON.stringify(stable(b));
}

function httpStatusOf(error: any): number | undefined {
  const s = error?.status ?? error?.statusCode ?? error?.responseHttpStatus;
  return typeof s === 'number' ? s : undefined;
}

export async function runBackgroundSync(input: LocalCopy, deps: SyncDeps): Promise<SyncResult> {
  const now = deps.now ?? Date.now;
  const track = deps.track ?? (() => {});
  const operationMode = input.operation === 'create' ? 'create' : 'edit';
  const base = {
    feature_area: 'macro',
    surface: deps.surface ?? 'viewer',
    macro_type: input.macroType,
    operation_mode: operationMode,
    ...(input.contentId ? { custom_content_id: input.contentId } : {}),
  };

  if (input.state === 'conflict') {
    return { outcome: 'conflict', state: 'conflict', copy: input };
  }
  // Review item 5: a permanent refusal is not retried; the author publishes again.
  if (input.state === 'refused') {
    return { outcome: 'refused', state: 'refused', copy: input };
  }
  const permission = (await deps.pageEditPermission?.()) ?? null;
  if (input.state === 'no_edit_permission' && permission !== 'yes') {
    return { outcome: 'blocked', state: 'no_edit_permission', copy: input };
  }
  if (permission === 'no') {
    const blocked = updateLocalCopy(deps.cloudId, input, { state: 'no_edit_permission', failure: undefined });
    deps.onState?.('no_edit_permission', blocked);
    return { outcome: 'blocked', state: 'no_edit_permission', copy: blocked };
  }
  // A blocked copy was never tried for want of permission: on "yes" it syncs now.
  if (input.state !== 'no_edit_permission' && !isSyncDue(input, now())) {
    return { outcome: 'throttled', state: input.state, copy: input };
  }

  const attemptStartedAt = now();
  let copy = updateLocalCopy(deps.cloudId, input, {
    lastAttemptAt: attemptStartedAt,
    attemptCount: (input.attemptCount ?? 0) + 1,
  });
  deps.onState?.('syncing', copy);
  track('diagram_sync_started', {
    ...base,
    from_sync_state: input.state,
    sync_attempt_count: copy.attemptCount,
    local_copy_age_ms: Math.max(0, attemptStartedAt - copy.keptAt),
  });

  // Review B1: a newer copy may have been kept (a later failed Publish in
  // this browser) while this attempt's request was in flight. Never write
  // over it or clear it: report `superseded` and let the next view sync it.
  // A copy that is gone was cleared by a successful Publish meanwhile: also
  // superseded (writing the old copy back would show a false conflict).
  const GONE = Symbol('gone');
  const supersededBy = (): LocalCopy | typeof GONE | null => {
    const stored = readLocalCopy(deps.cloudId, targetOf(copy), copy.accountId);
    if (!stored) return GONE;
    return stored.keptAt !== copy.keptAt ? stored : null;
  };
  const superseded = (newer: LocalCopy | typeof GONE): SyncResult => {
    if (newer === GONE) {
      deps.onState?.('synced', copy);
      track('diagram_sync_superseded', { ...base, sync_attempt_count: copy.attemptCount, local_copy_age_ms: Math.max(0, now() - copy.keptAt) });
      return { outcome: 'superseded', state: 'synced', copy };
    }
    deps.onState?.(newer.state, newer);
    track('diagram_sync_superseded', {
      ...base,
      sync_attempt_count: copy.attemptCount,
      local_copy_age_ms: Math.max(0, now() - copy.keptAt),
    });
    return { outcome: 'superseded', state: newer.state, copy: newer };
  };

  const succeed = (outcome: SyncOutcome, contentId: string): SyncResult => {
    const newer = supersededBy();
    if (newer) return superseded(newer);
    clearLocalCopy(deps.cloudId, targetOf(copy));
    deps.onState?.('synced', copy);
    track('diagram_sync_succeeded', {
      ...base,
      custom_content_id: contentId,
      sync_outcome: outcome,
      sync_attempt_count: copy.attemptCount,
      local_copy_age_ms: Math.max(0, now() - copy.keptAt),
      sync_duration_ms: Math.max(0, now() - attemptStartedAt),
    });
    return { outcome, state: 'synced', contentId, copy };
  };

  const conflict = (reason: string, contentId?: string): SyncResult => {
    const newer = supersededBy();
    if (newer) return superseded(newer);
    copy = updateLocalCopy(deps.cloudId, copy, { state: 'conflict' });
    deps.onState?.('conflict', copy);
    track('diagram_sync_conflict_detected', {
      ...base,
      ...(contentId ? { custom_content_id: contentId } : {}),
      conflict_reason: reason,
      sync_attempt_count: copy.attemptCount,
    });
    return { outcome: 'conflict', state: 'conflict', contentId, copy };
  };

  try {
    if (copy.operation === 'create') {
      if (!copy.draftKey || !copy.pageId) throw new Error('local copy has no draftKey or page');
      const found = await deps.findByDraftKey(copy.pageId, copy.draftKey);
      if (found.status === 'failed') throw new Error(`draftKey lookup failed: ${found.error}`);
      if (found.status === 'found') {
        if (sameDiagramContent(found.match.value, copy.body)) return succeed('found_existing', found.match.id);
        return conflict('found_different', found.match.id);
      }
      const id = await deps.createContent(copy);
      return succeed('created', id);
    }

    const contentId = copy.contentId as string;
    const current = await deps.getVersion(contentId);
    if (current === undefined) throw new Error('current version unknown');
    if (copy.baseVersion !== undefined && current > copy.baseVersion) {
      return conflict('newer_version', contentId);
    }
    await deps.updateContent(copy, current + 1);
    return succeed('updated', contentId);
  } catch (error: any) {
    let failure: LocalCopyFailure | undefined;
    if (copy.operation === 'create' && deps.provesNoCreatePermission) {
      try {
        if (await deps.provesNoCreatePermission(error)) failure = 'no_create_permission';
      } catch {
        // an unproven cause stays silent
      }
    }
    if (error?.isVersionConflict === true) return conflict('version_conflict', copy.contentId);
    const newer = supersededBy();
    if (newer) return superseded(newer);
    if (isNoPageEditPermissionError(error)) {
      copy = updateLocalCopy(deps.cloudId, copy, { state: 'no_edit_permission', failure: undefined });
      deps.onState?.('no_edit_permission', copy);
      track('diagram_sync_failed', {
        ...base,
        sync_state: 'no_edit_permission',
        failure_reason: 'no_page_edit_permission',
        error_message: String(error?.message ?? error).slice(0, 300),
        sync_attempt_count: copy.attemptCount,
      });
      return { outcome: 'blocked', state: 'no_edit_permission', copy };
    }
    if (!failure && classifyPublishFailure(error) === 'refused') failure = 'permanent_4xx';
    const state: SyncState = failure === 'permanent_4xx' ? 'refused' : failure ? 'failed' : 'not_synced';
    copy = updateLocalCopy(deps.cloudId, copy, { state, failure });
    deps.onState?.(state, copy);
    const http = httpStatusOf(error);
    track('diagram_sync_failed', {
      ...base,
      sync_state: state,
      ...(failure ? { failure_reason: failure } : {}),
      ...(http !== undefined ? { http_status: http } : {}),
      ...(error?.errorShape ? { error_shape: error.errorShape } : {}),
      error_message: String(error?.message ?? error).slice(0, 300),
      sync_attempt_count: copy.attemptCount,
    });
    return { outcome: state === 'refused' ? 'refused' : 'failed', state, copy };
  }
}
