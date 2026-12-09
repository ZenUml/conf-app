import { trackEvent } from '@/utils/window';
import { markLegacyRestoredOnThisPage } from '@/utils/legacyBackupEligibility';

export type LegacyMacroKind = 'sequence' | 'graph';
export type LegacySurface = 'viewer' | 'editor';

// ZEN-1170 Defect 1 telemetry. Mirrors the existing orphanTelemetry style
// (legacy trackEvent, not the typed catalog) so this family of events stays
// queryable alongside customcontent_orphan_observed in Mixpanel.

export function reportLegacyContentPropertyRestored(
  surface: LegacySurface,
  macroKind: LegacyMacroKind,
  uuid: string,
  options: { pageId?: string; valueType?: 'object' | 'string_legacy' } = {},
): void {
  // The content property belongs to this page, so its diagram may be backed up
  // here as zenuml-<uuid>.png (legacyBackupEligibility.ts).
  markLegacyRestoredOnThisPage(uuid);
  trackEvent(uuid, 'legacy_content_property_restored', 'info', {
    surface,
    macro_type: macroKind,
    legacy_uuid: uuid,
    ...(options.pageId && { page_id: options.pageId }),
    value_type: options.valueType ?? 'object',
  });
}

export function reportLegacyContentPropertyLoadFailed(
  surface: LegacySurface,
  macroKind: LegacyMacroKind,
  uuid: string,
  reason: 'forbidden' | 'http' | 'parse' | 'thrown',
  options: { pageId?: string; httpStatus?: number } = {},
): void {
  trackEvent(uuid, 'legacy_content_property_load_failed', 'warning', {
    surface,
    macro_type: macroKind,
    legacy_uuid: uuid,
    reason,
    ...(options.pageId && { page_id: options.pageId }),
    ...(options.httpStatus != null && { http_status: options.httpStatus }),
  });
}

export function reportLegacyContentPropertyValueUnexpected(
  surface: LegacySurface,
  macroKind: LegacyMacroKind,
  uuid: string,
  valueType: 'string' | 'null' | 'other',
): void {
  trackEvent(uuid, 'legacy_content_property_value_unexpected', 'warning', {
    surface,
    macro_type: macroKind,
    legacy_uuid: uuid,
    value_type: valueType,
  });
}

export function reportSaveRefusedLegacyLoadBlocked(
  macroKind: string,
  source: string | undefined,
): void {
  trackEvent('save_refused', 'save_refused_legacy_load_blocked', 'warning', {
    macro_type: macroKind,
    source: source ?? 'unknown',
  });
}

// ZEN-1170 Defect 1: emitted when a legacy uuid-only macro is migrated to a
// CustomContent-backed macro via view.submit({config: {customContentId}}).
// Mirrors reportOrphanMacroRepaired (Defect 2b) — only fires when the repair
// surface (inserting or configuring) can actually persist the macro XML.
export function reportLegacyContentPropertyMacroRepaired(
  macroKind: LegacyMacroKind,
  legacyUuid: string,
  newCustomContentId: string,
  options: { pageId?: string } = {},
): void {
  trackEvent(legacyUuid, 'legacy_content_property_macro_repaired', 'info', {
    macro_type: macroKind,
    legacy_uuid: legacyUuid,
    new_custom_content_id: newCustomContentId,
    ...(options.pageId && { page_id: options.pageId }),
  });
}

/**
 * A legacy uuid-only macro whose body was found again as custom content by its
 * uuid. Property names follow docs/analytics/property-naming.md: the recovered
 * id is `recovered_custom_content_id` (G9) and `is_copy` is a real boolean (G10).
 */
export function reportLegacyCustomContentByUuidRestored(
  storageUuid: string,
  surface: LegacySurface,
  macroType: 'sequence' | 'graph' | 'embed' | 'openapi',
  recoveredId: unknown,
  isCopy: unknown,
  pageId?: string,
): void {
  // Only a same-page record may be backed up here; a cross-page copy may come
  // from a more restricted page (legacyBackupEligibility.ts).
  if (!isCopy) markLegacyRestoredOnThisPage(storageUuid);
  trackEvent(storageUuid, 'legacy_custom_content_by_uuid_restored', 'info', {
    surface,
    macro_type: macroType,
    recovered_custom_content_id: String(recoveredId ?? ''),
    is_copy: Boolean(isCopy),
    ...(pageId && { page_id: pageId }),
  });
}
