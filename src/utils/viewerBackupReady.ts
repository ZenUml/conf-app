import EventBus, { type EventMap } from '@/EventBus';
import { type Diagram, DiagramType } from '@/model/Diagram/Diagram';
import { getDiagramData } from '@/model/Diagram/DiagramTypeConfig';
import { captureMacroType } from '@/model/captureFailure';
import { normalizeCompressedGraphDoc } from '@/utils/viewerLoadOutcome';
import { resolveGraphXml } from '@/utils/graph/boardDocument';

/** Join the fetched source with a successful render, in either order on an SWR hit. */
export function waitForViewerBackup(
  backup: (doc: Diagram) => void | Promise<void>,
): (doc: Diagram | undefined) => void {
  let rendered: EventMap['viewerContentReady'][0] | undefined;
  let fetched: { doc: Diagram; source: string } | undefined;

  function stop() {
    EventBus.$off('viewerContentReady', rememberRender);
    window.removeEventListener('pagehide', stop);
    rendered = undefined;
    fetched = undefined;
  }

  function startIfReady() {
    if (!fetched || !rendered?.element.isConnected || !rendered.element.closest('.screen-capture-content')) return;
    if (rendered.macroType !== captureMacroType(fetched.doc.diagramType) || rendered.source !== fetched.source) return;
    const { doc } = fetched;
    stop();
    void backup(doc);
  }

  function rememberRender(receipt: EventMap['viewerContentReady'][0]) {
    rendered = receipt;
    startIfReady();
  }

  EventBus.$on('viewerContentReady', rememberRender);
  window.addEventListener('pagehide', stop);

  return (doc) => {
    const normalized = normalizeCompressedGraphDoc(doc);
    const source = normalized?.diagramType === DiagramType.Graph
      ? resolveGraphXml(normalized)
      : normalized && getDiagramData(normalized);
    if (!doc || doc.loadError || !source?.trim()) {
      stop();
      return;
    }
    fetched = { doc, source };
    startIfReady();
  };
}
