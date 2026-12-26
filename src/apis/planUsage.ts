import { callRemote } from '@/utils/requestUtil'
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
 * Reads the Lite usage snapshot of the current site, which the backend takes
 * from the Forge invocation token. Throws on a non-2xx answer, so
 * each caller decides what "unknown" looks like on its own screen.
 */
export async function getPlanUsage(): Promise<PlanUsage> {
  const data = await callRemote('/api/plan-usage')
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
