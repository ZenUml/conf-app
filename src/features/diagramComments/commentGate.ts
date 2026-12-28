// Who gets diagram comments in a viewer macro (#1047, pins). Loaded after the
// flag and before any other comments code, in this order:
//
//   host page id?  no  -> nothing
//   diagram and its version known (attribution)?  waits; an unsynced macro never asks Confluence
//   GET operations  fails -> one diagram_comment_load_failed (failure_reason "permissions"), read-only
//   may comment?  no  -> read-only: pins, cards and the list, no way to write
//
// F26 (owner, 2026-12-11; Figma 07.08 panel H): a reader who can view the page
// but not comment reads the pins and threads. A failed permission read fails
// closed to read-only: not hidden, and never writable. Confluence refuses the
// writes for such a reader too; the read-only UI only keeps them from trying.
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

const READ_ONLY: CommentPermissions = { comment: false, edit: false };

/** Resolves when the viewer knows which custom content it shows, and which version of it. */
function whenAttributed(): Promise<DiagramAttribution> {
  return new Promise(resolve => {
    const stop = watch(
      () => store.state.diagramAttribution,
      attribution => {
        // A cache entry may predate `version`; without it no pin can be judged.
        if (!attribution?.version) return;
        queueMicrotask(() => stop());
        resolve(attribution);
      },
      { immediate: true },
    );
  });
}

/** The host, permissions and diagram for a signed-in reader; null when the macro has no host page. */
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
    permissions = READ_ONLY;
  }
  return { host, permissions, attribution };
}
