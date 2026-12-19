import forgeGlobal from '@/model/globals/forgeGlobal'
import type { SpaceSummary } from '@/utils/planUsage/diagramLocations'

/** The site's stored-diagram counts as `/api/plan-usage` reports them (refreshed every few hours). */
export interface PlanUsage {
  totalMacros: number
  macrosLimit: number
  overLimitSpaces: Array<{ spaceKey: string; macroCount: number }>
  /** Every space with a reported count; older backends omit it (see below). */
  spaces: SpaceSummary[]
  isStale: boolean | null
}

/**
 * Reads the Lite usage snapshot for one site. Throws on a non-2xx answer, so
 * each caller decides what "unknown" looks like on its own screen.
 */
export async function getPlanUsage(clientDomain: string): Promise<PlanUsage> {
  const response = await fetch(`${forgeGlobal.zenumlRemoteBaseUrl}/api/plan-usage?client=${encodeURIComponent(clientDomain)}`)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const data: any = await response.json()
  const overLimitSpaces = data.overLimitSpaces ?? []
  return {
    totalMacros: data.totalMacros ?? 0,
    macrosLimit: data.macrosLimit ?? 100,
    overLimitSpaces,
    // A backend deployed before `spaces` existed (the Pages and Forge bundles
    // ship in one pipeline but not in one instant) still names the over-limit
    // spaces, so offer those rather than a false "nothing to browse".
    spaces: Array.isArray(data.spaces)
      ? data.spaces
      : overLimitSpaces.map((s: { spaceKey: string; macroCount: number }) => ({ spaceKey: s.spaceKey, macroCount: s.macroCount, lastUpdated: data.lastUpdated ?? null })),
    isStale: data.isStale ?? null,
  }
}
