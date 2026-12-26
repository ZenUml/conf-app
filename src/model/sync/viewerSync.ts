// The author's browser on page view (ADR-0013 5.3): read this account's local
// copy for the macro, show its state on the macro, and sync it in the
// background. Runs only where a local copy exists, so nobody else ever sees a
// sync state (P4).

import type ApWrapper2 from '@/model/ApWrapper2';
import type { Diagram } from '@/model/Diagram/Diagram';
import { runBackgroundSync, type SyncResult } from './backgroundSync';
import { findContentByDraftKey } from './draftKeyLookup';
import { readLocalCopy, type LocalCopy, type LocalCopyTarget } from './localCopy';
import { localCopySource, setSyncStatus } from './syncStatus';
import { canEditPageCached } from '@/features/titleDraft/canEdit';
import { classifyCreateNotFound } from '@/model/saveFailureDiagnosis';
import { isLocked, withSyncLock } from './syncLock';
import { localCopyStorageKey } from './localCopy';

export type SyncTrack = (event: any, props: any) => void;

export interface ViewerSyncInput {
  context: any;
  apWrapper: Pick<ApWrapper2, 'request' | 'getMacroContentTypes' | 'createCustomContentV2' | 'getCustomContentRawById' | 'putCustomContentAtVersion' | 'diagnoseCreateNotFound'>;
  target: LocalCopyTarget;
  track: SyncTrack;
  /** Called after a successful create with the new content id (D1 mirror, funnel event). */
  onCreated?: (contentId: string, copy: LocalCopy) => void;
  onUpdated?: () => void;
  /** Called once the copy is synced (e.g. re-render an edit that was PUT). */
  onSynced?: (result: SyncResult) => void;
}

/** This account's local copy for the macro, or null. Never deletes. */
export function readOwnLocalCopy(context: any, target: LocalCopyTarget): LocalCopy | null {
  return readLocalCopy(context?.cloudId, target, context?.accountId);
}

/**
 * Show the state of this account's local copy and sync it once (at most
 * every 5 minutes). Resolves with the sync result, or null when there is no
 * local copy. Never rejects.
 */
export async function runViewerSync(input: ViewerSyncInput, copy?: LocalCopy | null): Promise<SyncResult | null> {
  const found = copy ?? readOwnLocalCopy(input.context, input.target);
  if (!found) {
    setSyncStatus(null, null);
    return null;
  }
  // The page the macro is viewed on now, not the id the editor saw: an editor
  // on a never-published page reports the sentinel "0".
  const viewingPageId = input.context?.extension?.content?.id;
  const own: LocalCopy = viewingPageId && String(viewingPageId) !== '0'
    ? { ...found, pageId: String(viewingPageId) }
    : found;
  setSyncStatus(own.state, own.operation, localCopySource(own.body));
  const api = input.apWrapper;
  let current: any = null;
  try {
    const lockName = `zenuml-sync:${localCopyStorageKey(input.context?.cloudId, input.target).replace(/^zenuml\.sync\./, '')}`;
    const locked = await withSyncLock(lockName, async () => {
      // Re-read inside the lock: another tab may have attempted meanwhile.
      const fresh = readOwnLocalCopy(input.context, input.target);
      if (!fresh) return null;
      const latest: LocalCopy = viewingPageId && String(viewingPageId) !== '0' ? { ...fresh, pageId: String(viewingPageId) } : fresh;
      return runBackgroundSync(latest, {
      cloudId: input.context.cloudId,
      findByDraftKey: (pageId, draftKey) => findContentByDraftKey(pageId, draftKey, {
        request: (url) => api.request(url),
        contentTypes: api.getMacroContentTypes(),
        hostCollection: input.context?.extension?.content?.type === 'blogpost' ? 'blogposts' : 'pages',
      }),
      createContent: async (c) => {
        const saved: any = await api.createCustomContentV2({ ...(c.body as Diagram), title: c.title || (c.body as any).title });
        const id = String(saved.id);
        try { input.onCreated?.(id, c); } catch { /* telemetry only */ }
        return id;
      },
      getVersion: async (contentId) => {
        current = await api.getCustomContentRawById(contentId);
        if (current?.errors) {
          const first = current.errors[0];
          throw Object.assign(new Error(`read before sync failed: ${JSON.stringify(current.errors).slice(0, 200)}`), { status: first?.status });
        }
        const n = current?.version?.number;
        return typeof n === 'number' ? n : undefined;
      },
      updateContent: async (c, nextVersion) => {
        await api.putCustomContentAtVersion(current, { ...(c.body as Diagram), title: c.title || (c.body as any).title }, nextVersion);
        input.onUpdated?.();
      },
      provesNoCreatePermission: async (error) => {
        if (!(error as any)?.errorShape && !classifyCreateNotFound(error)) return false;
        const d: any = await api.diagnoseCreateNotFound();
        return d?.probe_status === 'ok' && d?.can_create_cc_type === false;
      },
      // #1604: this page load's answer, the same one request Edit follows.
      pageEditPermission: () => (latest.pageId && input.context?.accountId
        ? canEditPageCached(String(latest.pageId), input.context.accountId)
        : null),
      onState: (state, c) => setSyncStatus(state, c.operation, localCopySource(c.body)),
      track: input.track,
      surface: 'viewer',
    });
    });
    if (locked === null) return null;
    if (isLocked(locked)) return { outcome: 'locked', state: own.state, copy: own };
    const result = locked;
    if (result.state === 'synced') {
      try { input.onSynced?.(result); } catch { /* follow-up only */ }
    }
    return result;
  } catch (e) {
    console.warn('[sync] background sync crashed', e);
    // Review F3: a started attempt always gets an end event.
    try {
      input.track('diagram_sync_failed', {
        feature_area: 'macro', surface: 'viewer', macro_type: own.macroType,
        operation_mode: own.operation === 'create' ? 'create' : 'edit',
        sync_state: own.state, failure_reason: 'crashed',
        error_message: String((e as any)?.message ?? e).slice(0, 300),
      });
    } catch { /* telemetry only */ }
    setSyncStatus(own.state, own.operation, localCopySource(own.body));
    return null;
  }
}
