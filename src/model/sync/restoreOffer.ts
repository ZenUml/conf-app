// Conflict (owner 2026-12-05): the author's unsynced edit is never written
// over a newer version. The editor offers it through the existing restore
// banner by writing it into the editor's draft slot; the banner's own logic
// then shows it (newer than the saved version, and different).

import { saveDraftSync, type Draft } from '@/utils/draftStore';
import { DiagramType } from '@/model/Diagram/Diagram';
import { getCodeFromDiagram } from '@/model/Diagram/DiagramTypeConfig';
import type { LocalCopy } from './localCopy';

const TEXT_TYPES = [DiagramType.Sequence, DiagramType.Mermaid, DiagramType.PlantUml, DiagramType.Markdown];

export function draftFromLocalCopy(copy: LocalCopy): Omit<Draft, 'savedAt'> {
  const body: any = copy.body ?? {};
  if (body.diagramType === DiagramType.Graph) {
    return {
      code: body.graphEditorMode === 'board' ? (body.boardGraphXml || '') : (body.graphXml || ''),
      title: copy.title || body.title || '',
      ...(body.graphEditorMode ? { graphEditorMode: body.graphEditorMode } : {}),
    };
  }
  const type = (body.diagramType || DiagramType.Sequence) as DiagramType;
  const buffers: Record<string, string> = {};
  for (const t of TEXT_TYPES) {
    const code = getCodeFromDiagram(body, t);
    if (code) buffers[t] = code;
  }
  return { code: getCodeFromDiagram(body, type), title: copy.title || body.title || '', diagramType: type, buffers };
}

export function offerLocalCopyThroughRestoreBanner(scope: string, cloudId: string | undefined, copy: LocalCopy): void {
  if (!cloudId) return;
  saveDraftSync(scope, cloudId, draftFromLocalCopy(copy));
}
