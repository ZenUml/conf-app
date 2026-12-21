import { captureMacroDashboardEvent } from '@/utils/analytics/captureMacroDashboardEvent';
// Glue for every viewer entry (sequence family in forgeIndex, Graph in
// forge-graph-viewer): which local copy belongs to this macro, and kicking
// off the author's background sync with the app's analytics.

import globals from '@/model/globals';
import forgeGlobal from '@/model/globals/forgeGlobal';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { syncCustomContent } from '@/services/CustomContent';
import type { DiagramType } from '@/model/Diagram/Diagram';
import { readOwnLocalCopy, runViewerSync } from './viewerSync';
import type { LocalCopy, LocalCopyTarget } from './localCopy';
import { resolveFlaggedMacro, type FlaggedMacroResolution } from './flaggedMacro';
import { findContentByDraftKey, type DraftKeyLookupResult } from './draftKeyLookup';

export function resolveFlaggedMacroForContext(context: any): Promise<FlaggedMacroResolution> {
  return resolveFlaggedMacro(context, {
    request: (url) => globals.apWrapper.request(url),
    contentTypes: () => globals.apWrapper.getMacroContentTypes(),
  });
}

function reloadMacro(): void {
  try {
    globalThis.location?.reload();
  } catch {
    // the next view shows it
  }
}

/** The content a flagged macro's draftKey names on the host page (memoized), or undefined. */
export async function foundIdForCurrentMacro(): Promise<string | undefined> {
  const { getContext } = await import('@/model/globals/forgeGlobal');
  return (await resolveFlaggedMacroForContext(await getContext())).foundId;
}

/** Look up content by draftKey among the host page's custom content (all diagram types). */
export function findByDraftKeyOnHostPage(context: any) {
  return (pageId: string, draftKey: string): Promise<DraftKeyLookupResult> => findContentByDraftKey(pageId, draftKey, {
    request: (url) => globals.apWrapper.request(url),
    contentTypes: globals.apWrapper.getMacroContentTypes(),
    hostCollection: context?.extension?.content?.type === 'blogpost' ? 'blogposts' : 'pages',
  });
}

/** Local-copy targets of a macro, most specific first. */
export function localCopyTargets(contentId: string | undefined, draftKey: string | null | undefined): LocalCopyTarget[] {
  const targets: LocalCopyTarget[] = [];
  if (contentId) targets.push({ contentId: String(contentId) });
  if (draftKey) targets.push({ draftKey });
  return targets;
}

export function findOwnLocalCopy(context: any, targets: LocalCopyTarget[]): { target: LocalCopyTarget; copy: LocalCopy } | null {
  for (const target of targets) {
    const copy = readOwnLocalCopy(context, target);
    if (copy) return { target, copy };
  }
  return null;
}


/**
 * Viewer surfaces only. Shows this account's sync state on the macro and
 * syncs its local copy in the background. Fire-and-forget; never throws.
 */
export function startAuthorSync(context: any, contentId: string | undefined, draftKey: string | null | undefined): void {
  try {
    const own = findOwnLocalCopy(context, localCopyTargets(contentId, draftKey));
    if (!own) return;
    void runViewerSync({
      context,
      apWrapper: globals.apWrapper,
      target: own.target,
      track: trackAnalyticsEvent,
      onCreated: (id, copy) => {
        // Same follow-ups an editor create owes: the funnel event and the D1 mirror.
        captureMacroDashboardEvent('macro_create_succeeded');
        trackAnalyticsEvent('macro_create_succeeded', {
          feature_area: 'macro',
          surface: 'viewer',
          macro_type: copy.macroType as any,
          operation_mode: 'create',
          sync_outcome: 'created',
          custom_content_id: id,
        });
        const macroUuid = forgeGlobal.forgeContext?.localId || '';
        void syncCustomContent({ id }, copy.body.diagramType as DiagramType, macroUuid);
      },
      onUpdated: () => captureMacroDashboardEvent('macro_save_succeeded'),
      onSynced: (result) => {
        // An edit was PUT: this view still shows the version before it.
        // Reload the macro so it renders what Confluence holds now.
        if (result.outcome === 'updated') reloadMacro();
      },
    }, own.copy);
  } catch (e) {
    console.warn('[sync] could not start the background sync', e);
  }
}
