// Editor open (ADR-0013): the author's own unsynced Publish is the content
// they expect to see, not the older version Confluence still holds.
// - edit, nobody published meanwhile (loaded version == the copy's base):
//   the editor opens on the local copy;
// - edit, someone else published a newer version (conflict): nothing is
//   overwritten; the copy is offered through the existing restore banner
//   (owner 2026-12-05);
// - create (flagged, not found on the page): forgeIndex already mounted the
//   copy as the doc.

import { findOwnLocalCopy, localCopyTargets } from './authorSync';
import { clearLocalCopy, type LocalCopy } from './localCopy';
import { sameDiagramContent } from './backgroundSync';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';

const NOT_CONTENT = new Set(['id', 'source', 'isCopy', 'copyReason', 'recoveredFromOrphan', 'recoveredFromOrphanId', 'legacyLoadBlocked', 'loadError', 'isNew']);

export function contentFieldsOf(body: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(body ?? {})) if (!NOT_CONTENT.has(k)) out[k] = v;
  return out;
}

export interface EditorSeedResult<T> {
  doc: T;
  seeded: 'auto' | 'conflict' | null;
  copy?: LocalCopy;
}

export function seedEditorDocFromLocalCopy<T extends Record<string, any>>(input: {
  context: any;
  doc: T;
  contentId: string | undefined;
  draftKey: string | null | undefined;
  loadedVersion: number | undefined;
}): EditorSeedResult<T> {
  if (!input.contentId) return { doc: input.doc, seeded: null };
  const own = findOwnLocalCopy(input.context, localCopyTargets(input.contentId, null));
  if (!own || own.copy.operation !== 'update') {
    // A flagged macro whose content was found by draftKey, while this browser
    // still holds the create it kept: the same content is simply synced; a
    // different one is a conflict, offered and never applied.
    const created = input.draftKey ? findOwnLocalCopy(input.context, localCopyTargets(undefined, input.draftKey)) : null;
    if (!created || created.copy.operation !== 'create') return { doc: input.doc, seeded: null };
    if (sameDiagramContent(input.doc, created.copy.body)) {
      clearLocalCopy(input.context?.cloudId, created.target);
      try {
        trackAnalyticsEvent('diagram_sync_succeeded', {
          feature_area: 'macro', surface: 'editor', macro_type: created.copy.macroType as any,
          operation_mode: 'create', sync_outcome: 'found_existing', from_sync_state: created.copy.state,
          custom_content_id: String(input.contentId),
        });
      } catch { /* telemetry only */ }
      return { doc: input.doc, seeded: null };
    }
    return { doc: input.doc, seeded: 'conflict', copy: created.copy };
  }
  const copy = own.copy;
  const unchanged = copy.state !== 'conflict' && copy.state !== 'refused'
    && copy.baseVersion !== undefined
    && input.loadedVersion !== undefined
    && input.loadedVersion === copy.baseVersion;
  if (unchanged) {
    return { doc: { ...input.doc, ...contentFieldsOf(copy.body), title: copy.title || input.doc.title }, seeded: 'auto', copy };
  }
  return { doc: input.doc, seeded: 'conflict', copy };
}
