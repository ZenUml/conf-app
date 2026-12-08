// A Publish that reached Confluence makes every local copy this browser kept
// for the macro synced. Cleared before the commit (view.submit can destroy the
// iframe), and recorded (review F3): the transition to Synced, and the end of
// a conflict when the author published their own version. The copies are
// cleared synchronously; the returned promise settles once the events are
// handed to sendBeacon (bounded), and the caller awaits it before the commit
// (#112: an event fired and left in Mixpanel's batch queue died with the
// iframe).

import { trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent';
import { clearLocalCopy, readLocalCopy, type LocalCopyTarget } from './localCopy';

export function clearCopiesAfterPublish(input: {
  cloudId: string | undefined;
  accountId: string | undefined;
  contentId: string | undefined;
  draftKey: string | undefined;
  macroType: string;
}): Promise<number> {
  if (!input.cloudId) return Promise.resolve(0);
  const targets: LocalCopyTarget[] = [];
  if (input.contentId) targets.push({ contentId: String(input.contentId) });
  if (input.draftKey) targets.push({ draftKey: input.draftKey });
  let cleared = 0;
  const sends: Promise<void>[] = [];
  for (const target of targets) {
    const own = readLocalCopy(input.cloudId, target, input.accountId);
    clearLocalCopy(input.cloudId, target);
    if (!own) continue;
    cleared++;
    const base = {
      feature_area: 'macro' as const,
      surface: 'editor' as const,
      macro_type: input.macroType as any,
      operation_mode: own.operation === 'create' ? 'create' as const : 'edit' as const,
      ...(input.contentId ? { custom_content_id: String(input.contentId) } : {}),
    };
    try {
      sends.push(trackBeforeCommit('diagram_sync_succeeded', { ...base, sync_outcome: 'published', from_sync_state: own.state, local_copy_age_ms: Math.max(0, Date.now() - own.keptAt) }));
      if (own.state === 'conflict') {
        sends.push(trackBeforeCommit('diagram_sync_conflict_resolved', { ...base, conflict_resolution: 'published' }));
      }
    } catch {
      // telemetry only
    }
  }
  return Promise.all(sends).then(() => cleared, () => cleared);
}
