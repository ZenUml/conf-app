// Conflict (owner 2026-12-05): the author's unsynced edit is never written
// over a newer version. The editor offers it through the existing restore
// banner by writing it into the editor's draft slot; the banner's own logic
// then shows it (newer than the saved version, and different).

import { saveDraftSync, type Draft } from '@/utils/draftStore';
import { DiagramType } from '@/model/Diagram/Diagram';
import { getCodeFromDiagram } from '@/model/Diagram/DiagramTypeConfig';
import EventBus from '@/EventBus';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { clearLocalCopy, targetOf, type LocalCopy } from './localCopy';

const TEXT_TYPES = [DiagramType.Sequence, DiagramType.Mermaid, DiagramType.PlantUml, DiagramType.Markdown];

export function draftFromLocalCopy(copy: LocalCopy): Omit<Draft, 'savedAt'> {
  const body: any = copy.body ?? {};
  if (body.diagramType === DiagramType.Graph) {
    return {
      code: body.graphEditorMode === 'board' ? (body.boardGraphXml || '') : (body.graphXml || ''),
      title: copy.title || body.title || '',
      ...(body.graphEditorMode ? { graphEditorMode: body.graphEditorMode } : {}),
      ...(copy.baseVersion !== undefined ? { baseVersion: copy.baseVersion } : {}),
      ...(copy.state === 'conflict' ? { conflict: true } : {}),
    };
  }
  const type = (body.diagramType || DiagramType.Sequence) as DiagramType;
  const buffers: Record<string, string> = {};
  for (const t of TEXT_TYPES) {
    const code = getCodeFromDiagram(body, t);
    if (code) buffers[t] = code;
  }
  return {
    code: getCodeFromDiagram(body, type),
    title: copy.title || body.title || '',
    diagramType: type,
    buffers,
    ...(copy.baseVersion !== undefined ? { baseVersion: copy.baseVersion } : {}),
    ...(copy.state === 'conflict' ? { conflict: true } : {}),
  };
}

function existingDraftCode(scope: string, cloudId: string): string | null {
  try {
    const raw = localStorage.getItem(`zenuml.draft.${cloudId}.${scope}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return typeof parsed?.code === 'string' ? parsed.code : null;
  } catch {
    return null;
  }
}

/**
 * Offer the copy in the banner of `scope` (it carries its base version, so the
 * banner marks the conflict). Never overwrites the author's typing (review
 * item 4): when the slot already holds a different draft, nothing is written
 * and the copy waits for a later open. Discard clears the copy (the author's
 * decision). Restore does NOT: the copy stays until a Publish succeeds, so
 * closing the editor after Restore loses nothing. Returns true when offered.
 */
export function offerLocalCopyThroughRestoreBanner(scope: string, cloudId: string | undefined, copy: LocalCopy): boolean {
  if (!cloudId) return false;
  const draft = draftFromLocalCopy(copy);
  const existing = existingDraftCode(scope, cloudId);
  if (existing !== null && existing !== draft.code) return false;
  saveDraftSync(scope, cloudId, draft);
  const settle = (payload: any) => {
    if (payload?.scope !== scope) return;
    EventBus.$off('draft-discard', settle);
    clearLocalCopy(cloudId, targetOf(copy));
    try {
      trackAnalyticsEvent('diagram_sync_conflict_resolved', {
        feature_area: 'macro',
        surface: 'editor',
        macro_type: copy.macroType as any,
        conflict_resolution: 'discarded',
        ...(copy.contentId ? { custom_content_id: copy.contentId } : {}),
      });
    } catch { /* telemetry only */ }
  };
  EventBus.$on('draft-discard', settle);
  return true;
}
