import type { ICustomContentV2 } from '@/model/ICustomContent'
import type { AnalyticsEventName, MacroTypeValue } from '@/utils/analytics/catalog'
import type { AnalyticsProperties } from '@/utils/analytics/types'
import { trackAnalyticsEvent, trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent'
import { toMacroType } from '@/utils/byline/pageDiagrams'
import { VersionHistoryError } from '@/utils/versionHistory'

export type HistoryMode = NonNullable<AnalyticsProperties['version_history_mode']>
export type HistorySurface = 'viewer' | 'fullscreen'

export function historyProperties(
  surface: HistorySurface, current: ICustomContentV2, selected: number, mode?: HistoryMode,
): AnalyticsProperties {
  return {
    feature_area: 'macro',
    surface,
    macro_type: toMacroType(current.value.diagramType) as MacroTypeValue,
    custom_content_id: String(current.id),
    latest_version_number: current.version.number,
    version_number: selected,
    is_historical: selected !== current.version.number,
    ...(mode && { version_history_mode: mode }),
  }
}

export function restoreFailureReason(error: unknown) {
  return error instanceof VersionHistoryError ? error.reason : 'unknown'
}

// Inline Versions lives in a short-lived Forge iframe. Bypass the SDK batch
// queue there and let the caller await the bounded beacon before view.close().
export function trackHistory(
  name: Extract<AnalyticsEventName, `version_history_${string}` | `version_restore_${string}`>,
  properties: AnalyticsProperties,
) {
  if (properties.surface === 'viewer') return trackBeforeCommit(name, properties)
  trackAnalyticsEvent(name, properties)
}
