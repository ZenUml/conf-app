import { trackEvent } from '@/utils/window';
import type ApWrapper2 from '@/model/ApWrapper2';

export type OrphanDiagramKind = 'sequence' | 'graph' | 'openapi' | 'embed';

/**
 * `macro_type` is the canonical name for the diagram kind
 * (docs/analytics/property-naming.md, G3). `diagram_kind` is still sent beside it
 * so saved reports keep working during the dual-write window.
 *
 * TODO(property-naming G3): stop sending `diagram_kind` on 2027-01-05
 * (30 days after the release that added `macro_type`).
 */
export function diagramKindProps(kind: OrphanDiagramKind): { macro_type: OrphanDiagramKind; diagram_kind: OrphanDiagramKind } {
  return { macro_type: kind, diagram_kind: kind };
}

export type ProbeResult = Awaited<ReturnType<ApWrapper2['probeOrphanRecovery']>>;

/**
 * Direct by-id fetch diagnostics, exactly as loadCustomContentWithOrphanRecovery
 * returns them. Callers pass their `loaded` result straight through; only these
 * six fields are read.
 */
export interface DirectFetchDetail {
  directFetchStatus?: 'ok' | 'not_found' | 'other_error';
  directFetchHttpStatus?: number;
  directFetchErrorCode?: string;
  directFetchErrorClass?: 'thrown' | 'structured' | 'malformed';
  directFetchErrorName?: string;
  directFetchErrorMessage?: string;
}

function directFetchProps(detail: DirectFetchDetail | undefined) {
  if (!detail) return {};
  return {
    ...(detail.directFetchStatus && { direct_fetch_status: detail.directFetchStatus }),
    ...(detail.directFetchHttpStatus !== undefined && { direct_fetch_http_status: detail.directFetchHttpStatus }),
    ...(detail.directFetchErrorCode && { direct_fetch_error_code: detail.directFetchErrorCode }),
    ...(detail.directFetchErrorClass && { direct_fetch_error_class: detail.directFetchErrorClass }),
    ...(detail.directFetchErrorName && { direct_fetch_error_name: detail.directFetchErrorName }),
    ...(detail.directFetchErrorMessage && { direct_fetch_error_message: detail.directFetchErrorMessage }),
  };
}

/**
 * Fire a Mixpanel `customcontent_orphan_observed` event after a viewer/editor
 * encounters a customContentId that no longer resolves. Caller hands us the
 * probe result it already has from loadCustomContentWithOrphanRecovery — we
 * don't re-probe, so no extra API calls.
 *
 * Set `recoveryUsed: true` when the caller used a recovered child CC for
 * render/edit (Defect 2b recovery applied). Set `false` (default) when the
 * probe ran but recovery was not used (no candidate, ambiguous, or probe
 * failed). The same event covers both cases so Mixpanel queries can compute
 * recovery rate as `count where recovery_used=true / count(all)`.
 *
 * `options.directFetch` carries the by-id fetch outcome (status / HTTP status /
 * error code / error class). A 403, 429, 5xx, thrown request or malformed body
 * (`directFetchStatus: 'other_error'`) skips the probe and is reported as
 * `customcontent_fetch_unavailable` instead (#1014).
 *
 * Best-effort. Delegates to trackEvent, which never throws synchronously
 * (fire-and-forget async internally), so it can never re-crash the caller.
 *
 * INVARIANT — fire at most ONCE per macro load. Every macro type has exactly
 * one owner for this event: forgeIndex.ts (the shared Custom UI entry) owns it
 * for the sequence family it renders itself, and each dedicated viewer/editor
 * entry (forge-graph-*, forge-swagger-*, forge-embed-*, forge-asyncapi-*) owns
 * it for its own type. The shared entry MUST NOT call this for a macro it
 * delegates (it gates the load on isSequenceFamilyEntry), otherwise
 * non-sequence macros double-count and the extra event is mislabeled
 * diagram_kind='sequence'. The recovery-rate metric is
 * `count(recovery_used=true) / count(all)`; keeping this event single-fire per
 * load keeps that ratio meaningful.
 */
export function reportOrphanObserved(
  pageId: string | undefined,
  orphanId: string,
  diagramKind: OrphanDiagramKind,
  probeResult: ProbeResult | undefined,
  options: { recoveryUsed?: boolean; recoveredId?: string; directFetch?: DirectFetchDetail } = {},
): void {
  // #1014: a by-id fetch that failed without proving the content absent (429,
  // 403, 5xx, thrown, malformed) is not an orphan — the content may well
  // exist. loadCustomContentWithOrphanRecovery refuses to probe in this case,
  // so report it under its own event and keep customcontent_orphan_observed
  // for "confirmed gone". Without this, a rate-limited site's 429s read as an
  // orphan spike.
  if (!probeResult && options.directFetch?.directFetchStatus === 'other_error') {
    trackEvent(orphanId, 'customcontent_fetch_unavailable', 'warning', {
      ...diagramKindProps(diagramKind),
      ...(pageId && { page_id: pageId }),
      ...directFetchProps(options.directFetch),
    });
    return;
  }
  if (!pageId || !probeResult) {
    // Two distinct reasons we couldn't probe:
    //   - no_page_id:       context.extension.content.id was undefined at call time
    //   - no_probe_result:  pageId was present but no probe result reached us, and the
    //                       caller passed no 'other_error' fetch detail (that case
    //                       returned above as customcontent_fetch_unavailable).
    trackEvent(orphanId, 'customcontent_orphan_observed', 'warning', {
      ...diagramKindProps(diagramKind),
      recoverable: !pageId ? 'probe_skipped_no_page_id' : 'probe_skipped_no_probe_result',
      recovery_used: false,
      ...(pageId && { page_id: pageId }),
      ...directFetchProps(options.directFetch),
    });
    return;
  }
  trackEvent(orphanId, 'customcontent_orphan_observed', 'warning', {
    ...diagramKindProps(diagramKind),
    page_id: pageId,
    recoverable: String(probeResult.recoverable),
    candidate_count: probeResult.candidateCount,
    page_children_total: probeResult.pageChildrenTotal,
    recovery_used: Boolean(options.recoveryUsed),
    ...(options.recoveredId && { recovered_custom_content_id: options.recoveredId }),
    ...(probeResult.truncated && { truncated: true }),
    ...(probeResult.probeError && { probe_error_message: probeResult.probeError }),
    ...directFetchProps(options.directFetch),
  });
}

/**
 * Fire `customcontent_orphan_macro_repaired` once the editor save path has
 * rewritten the macro's customContentId via view.submit({config:...}) so
 * future visits skip the probe altogether. Separate event from the observed
 * one because repair only happens on Save, not on every view.
 */
export function reportOrphanMacroRepaired(
  pageId: string | undefined,
  oldOrphanId: string,
  newId: string,
  diagramKind: OrphanDiagramKind,
): void {
  trackEvent(oldOrphanId, 'customcontent_orphan_macro_repaired', 'info', {
    ...diagramKindProps(diagramKind),
    ...(pageId && { page_id: pageId }),
    old_custom_content_id: oldOrphanId,
    new_custom_content_id: newId,
  });
}
