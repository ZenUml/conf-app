// Who gets diagram comments in a viewer macro (#1047, pins). Loaded after the
// flag and before any other comments code, in this order:
//
//   host page id?  no  -> nothing
//   diagram known (attribution)?  waits; an unsynced macro never asks Confluence
//   GET operations  fails -> one diagram_comment_load_failed (failure_reason "permissions"), nothing
//   may comment?  no  -> nothing: no comments read, no pins, no Comment button
//
// Readers who cannot comment get no entry (owner's ruling; the Conf App
// division chose not to show them a read-only view).
import { watch } from 'vue';
import store from '@/model/store2';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { toMacroType } from '@/utils/byline/pageDiagrams';
import type { MacroTypeValue } from '@/utils/analytics/catalog';
import { commentHostOf, ConfluenceStatusError, readPermissions, type CommentHost, type CommentPermissions } from './permissions';

export type DiagramAttribution = NonNullable<typeof store.state.diagramAttribution>;

export interface CommentGate {
  host: CommentHost;
  permissions: CommentPermissions;
  attribution: DiagramAttribution;
}

/** Resolves when the viewer knows which custom content it shows. */
function whenAttributed(): Promise<DiagramAttribution> {
  return new Promise(resolve => {
    const stop = watch(
      () => store.state.diagramAttribution,
      attribution => {
        if (!attribution) return;
        queueMicrotask(() => stop());
        resolve(attribution);
      },
      { immediate: true },
    );
  });
}

/** The host, permissions and diagram for a reader who may comment; null for everyone else. */
export async function passCommentGate(forgeContext: Record<string, any>): Promise<CommentGate | null> {
  const host = commentHostOf(forgeContext);
  if (!host) return null;
  const attribution = await whenAttributed();
  let permissions: CommentPermissions;
  try {
    permissions = await readPermissions(host);
  } catch (error) {
    console.error('[diagram comments] could not read permissions', error);
    trackAnalyticsEvent('diagram_comment_load_failed', {
      feature_area: 'diagram_comments',
      surface: 'viewer',
      macro_type: toMacroType(store.state.diagram.diagramType) as MacroTypeValue,
      failure_reason: 'permissions',
      ...(error instanceof ConfluenceStatusError ? { http_status: error.status } : {}),
    });
    return null;
  }
  return permissions.comment ? { host, permissions, attribution } : null;
}
