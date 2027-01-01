// src/utils/documentOpening/openDocument.ts
import { Diagram } from '@/model/Diagram/Diagram';
import { attributionFromCustomContent } from '@/model/DiagramAttribution';
import globals from '@/model/globals';
import { reportOrphanObserved } from '@/utils/orphanTelemetry';
import type { OpenDocumentOptions, OpenOutcome } from './types';

export async function openDocument(opts: OpenDocumentOptions): Promise<OpenOutcome> {
  const { policy, context, pageId, target } = opts;
  const resolved = target.resolveId(context);

  let doc: Diagram | undefined;
  let recoveredFromOrphan = false;
  let directFetchStatus: 'ok' | 'not_found' | 'other_error' | undefined;
  let attribution = null;
  let probeResult;

  if (resolved?.contentId) {
    const { contentId } = resolved;
    const copyCheckMode = policy === 'read' ? 'cross-page-only' : 'full';
    const loaded = await globals.apWrapper.loadCustomContentWithOrphanRecovery(
      pageId, contentId, { copyCheckMode },
    );
    doc = loaded.customContent?.value;
    attribution = attributionFromCustomContent(loaded.customContent);
    directFetchStatus = loaded.directFetchStatus;
    probeResult = loaded.probeResult;

    if (loaded.recoveredFromOrphanId && doc) {
      doc.recoveredFromOrphan = true;
      doc.recoveredFromOrphanId = loaded.recoveredFromOrphanId;
      recoveredFromOrphan = true;
      reportOrphanObserved(pageId, contentId, target.macroType, loaded.probeResult, {
        recoveryUsed: true,
        recoveredId: loaded.customContent?.id != null ? String(loaded.customContent.id) : undefined,
        directFetch: loaded,
      });
    } else if (!doc) {
      reportOrphanObserved(pageId, contentId, target.macroType, loaded.probeResult, {
        recoveryUsed: false,
        directFetch: loaded,
      });
    }
  }

  if (!doc) {
    for (const fallback of target.legacyFallbacks) {
      doc = await fallback({ context, pageId });
      if (doc) {
        recoveredFromOrphan = true;
        break;
      }
    }
  }

  if (!doc) {
    if (!resolved?.contentId && target.onMiss === 'default-doc') {
      return {
        kind: 'opened',
        document: { doc: target.defaultDoc!(), origin: { recoveredFromOrphan: false } },
      };
    }
    // A clean, confirmed-absent primary fetch (directFetchStatus === 'not_found',
    // or no id was ever resolved at all) is CONFIRMED GONE; forbidden/5xx/
    // malformed is indeterminate (content may still exist). Viewers word the
    // two differently; the editor treats both as "not loaded" (Figma 01.05).
    return {
      kind: 'failed',
      error: {
        kind: 'not_found',
        customContentId: resolved?.contentId,
        indeterminate: directFetchStatus === 'other_error',
        ...(probeResult && { probeResult }),
      },
    };
  }

  return {
    kind: 'opened',
    document: {
      doc,
      origin: {
        contentId: resolved?.contentId,
        source: resolved?.source,
        recoveredFromOrphan,
        originalCustomContentId: resolved?.contentId,
        recoveryPageId: pageId,
      },
      ...(attribution ? { attribution } : {}),
    },
  };
}
