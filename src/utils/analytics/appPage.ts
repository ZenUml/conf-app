import forgeGlobal from '@/model/globals/forgeGlobal'
import globals from '@/model/globals'
import { getClientDomain } from '@/utils/ContextParameters/ContextParameters'
import { forgeRequest } from '@/utils/requestUtil'
import { getPlanUsage, type PlanUsage } from '@/apis/planUsage'
import { isViewerSiteAdmin } from '@/utils/siteAdmin'
import { withDeadline } from '@/lib/withTimeout'
import { trackAnalyticsEvent } from './trackAnalyticsEvent'
import { currentAppPageAssignment } from '@/utils/appPageExperiment'
import type { AnalyticsProperties } from './types'

/**
 * The app's own page (Confluence Apps menu -> "ZenUML Lite" / "ZenUML") and
 * the admin Get Started page render the same component. Three events measure
 * it (catalog.ts): `app_page_viewed` once per mount, `app_page_section_shown`
 * once per section per mount when it scrolls into view, and
 * `app_page_action_clicked` on every control. All three carry the same
 * segmentation, so a funnel can split by entry, variant (`product_type`),
 * admin, usage state and whether the viewer has diagrams of their own.
 */
export type AppPageSurface = 'apps_page' | 'admin_get_started'

/** Which design rendered: the static onboarding page, or the usage-and-diagrams workspace. */
export type AppPageLayout = 'get_started' | 'workspace'

export type AppPageUsageState =
  // Lite: at least one space over the per-space limit.
  | 'over_limit'
  // Lite: no space over the limit.
  | 'within_limit'
  // Full: no per-space limit.
  | 'no_limit'
  // Lite usage could not be read before the view event was sent.
  | 'unknown'

export interface AppPageFacts {
  isSiteAdmin: boolean | null
  usageState: AppPageUsageState
  overLimitSpaceCount?: number
  siteMacroCount?: number
  hasOwnDiagrams: boolean | null
}

// Upper bound on how long app_page_context_loaded waits for the facts above.
// Neither the page nor app_page_viewed waits for them; a slow lookup costs a
// segment (`unknown` / omitted), not an event.
export const APP_PAGE_FACTS_DEADLINE_MS = 3000

export function currentAppPageSurface(): AppPageSurface {
  return forgeGlobal.forgeContext?.extension?.type === 'confluence:globalPage' ? 'apps_page' : 'admin_get_started'
}

async function hasOwnDiagrams(): Promise<boolean | null> {
  if (!forgeGlobal.forgeContext?.accountId) return null
  try {
    const types = globals.apWrapper.buildDiagramSearchTypesClause()
    const cql = `(${types}) and contributor = currentUser()`
    const body = await forgeRequest(`/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=1`)
    if (!Array.isArray(body?.results)) return null
    return body.results.length > 0
  } catch {
    return null
  }
}

type UsageFacts = Pick<AppPageFacts, 'usageState' | 'overLimitSpaceCount' | 'siteMacroCount'>

/** The usage segment from a /api/plan-usage answer; `null` = the read failed. */
export function usageFactsFrom(usage: PlanUsage | null, productType: string | undefined): UsageFacts {
  if (productType !== 'lite') return { usageState: 'no_limit' }
  if (!usage) return { usageState: 'unknown' }
  return {
    usageState: usage.overLimitSpaces.length > 0 ? 'over_limit' : 'within_limit',
    overLimitSpaceCount: usage.overLimitSpaces.length,
    siteMacroCount: usage.totalMacros,
  }
}

async function usageFacts(productType: string | undefined): Promise<UsageFacts> {
  if (productType !== 'lite') return { usageState: 'no_limit' }
  const usage = await getPlanUsage(getClientDomain() || 'unknown_atlassian_domain').catch(() => null)
  return usageFactsFrom(usage, productType)
}

/**
 * Reads the segmentation facts; every lookup is best-effort and never throws.
 * `productType` is a parameter because the build replaces
 * import.meta.env.PRODUCT_TYPE with a literal (see productType.ts).
 */
export async function loadAppPageFacts(productType: string | undefined = import.meta.env.PRODUCT_TYPE): Promise<AppPageFacts> {
  const [isSiteAdmin, usage, own] = await Promise.all([isViewerSiteAdmin(), usageFacts(productType), hasOwnDiagrams()])
  return { isSiteAdmin, ...usage, hasOwnDiagrams: own }
}

export type AppPageSection =
  // layout get_started
  | 'hero'
  | 'features'
  | 'tutorial'
  | 'resources'
  // layout workspace
  | 'header'
  | 'usage'
  | 'recent'
  | 'start'
  | 'use_with_ai'
  | 'getting_started'
  | 'help'
  | 'site_stats'
  | 'create_dialog'

export type AppPageAction =
  // Resource links (both layouts)
  | 'docs'
  | 'video'
  | 'community'
  | 'report_issue'
  // layout workspace
  // "Create a diagram" opened the create dialog; `create_type` is a type chip
  // (carries macro_type); `example` is an example row in the empty state.
  | 'create'
  | 'create_type'
  | 'example'
  // Inside the create dialog: a type tab, Copy example, the video link, close.
  | 'create_dialog_tab'
  | 'copy_example'
  | 'watch_video'
  | 'create_dialog_closed'
  // Recent diagrams: a row (carries recent_tab, macro_type), a tab switch.
  | 'recent_diagram'
  | 'recent_tab'
  | 'view_locations'
  // Usage block (Lite)
  | 'open_plan_usage'
  | 'unlock_space'
  | 'request_full'
  | 'marketplace'
  | 'compare_plans'
  | 'connect_ai'
  | 'getting_started_toggle'
  | 'help_toggle'

export interface AppPageTracker {
  /** Records the facts that later events carry, and reports them once (app_page_context_loaded). */
  setFacts(facts: AppPageFacts): void
  viewed(): void
  sectionShown(section: AppPageSection, extra?: Partial<AnalyticsProperties>): void
  actionClicked(action: AppPageAction, section: AppPageSection, extra?: Partial<AnalyticsProperties>): void
}

// Whether the A/B test ran for this site on this load (the flag was on and no
// override). Omitted on the admin Get Started page, which never takes part.
// The half itself, `app_page_arm`, is added to every event in trackAnalyticsEvent.
function experimentProps(): Partial<AnalyticsProperties> {
  const assignment = currentAppPageAssignment()
  return assignment ? { is_app_page_experiment_on: assignment.experimentOn } : {}
}

export function createAppPageTracker(surface: AppPageSurface, layout: AppPageLayout): AppPageTracker {
  let facts: AppPageFacts | null = null
  let viewedSent = false
  let contextSent = false
  const sectionsSent = new Set<AppPageSection>()

  function props(extra: Partial<AnalyticsProperties> = {}): AnalyticsProperties {
    return {
      feature_area: 'app_page',
      surface: surface === 'apps_page' ? 'dashboard' : 'get_started',
      entry_point_surface: surface,
      app_page_layout: layout,
      ...experimentProps(),
      ...(facts
        ? {
            usage_state: facts.usageState,
            ...(facts.isSiteAdmin !== null ? { is_site_admin: facts.isSiteAdmin } : {}),
            ...(facts.hasOwnDiagrams !== null ? { has_own_diagrams: facts.hasOwnDiagrams } : {}),
            ...(facts.overLimitSpaceCount !== undefined ? { over_limit_space_count: facts.overLimitSpaceCount } : {}),
            ...(facts.siteMacroCount !== undefined ? { site_macro_count: facts.siteMacroCount } : {}),
          }
        : {}),
      ...extra,
    }
  }

  return {
    setFacts(next) {
      facts = next
      if (contextSent) return
      contextSent = true
      trackAnalyticsEvent('app_page_context_loaded', props())
    },
    // Sent at mount, before any lookup: a visitor who leaves within the first
    // seconds (for example straight on to Plan and usage) still counts. Until
    // 2026-12-20 it waited up to 3 s for the facts, and those visitors were
    // lost, more of them in the new_page half, whose facts load slower.
    viewed() {
      if (viewedSent) return
      viewedSent = true
      trackAnalyticsEvent('app_page_viewed', props())
    },
    sectionShown(section, extra) {
      if (sectionsSent.has(section)) return
      sectionsSent.add(section)
      trackAnalyticsEvent('app_page_section_shown', props({ app_page_section: section, ...extra }))
    },
    actionClicked(action, section, extra) {
      trackAnalyticsEvent('app_page_action_clicked', props({ app_page_section: section, app_page_action: action, ...extra }))
    },
  }
}

/**
 * Sends app_page_viewed now, then app_page_context_loaded once the facts
 * load or APP_PAGE_FACTS_DEADLINE_MS passes (with whatever is known). Later
 * section and click events carry the facts too. A late answer still reaches
 * the events after it.
 */
export async function trackAppPageViewed(
  tracker: AppPageTracker,
  facts: Promise<AppPageFacts> = loadAppPageFacts(),
  productType: string | undefined = import.meta.env.PRODUCT_TYPE,
): Promise<void> {
  tracker.viewed()
  const loaded = await withDeadline(facts, APP_PAGE_FACTS_DEADLINE_MS, null).catch(() => null)
  tracker.setFacts(loaded ?? { isSiteAdmin: null, usageState: productType === 'lite' ? 'unknown' : 'no_limit', hasOwnDiagrams: null })
  if (!loaded) void facts.then((f) => tracker.setFacts(f)).catch(() => {})
}

// Half the section on screen, or a tall section's first 240px.
const SHOWN_RATIO = 0.5
const SHOWN_MIN_PX = 240

/**
 * Calls `onShown` once for each `[data-app-page-section]` element under
 * `root` the first time it is on screen. The Apps page iframe grows to its
 * content and Confluence scrolls the outer page, so the observer uses the
 * implicit root: for a cross-origin iframe that is the top-level viewport.
 * Returns a disconnect function.
 */
export function observeAppPageSections(root: HTMLElement, onShown: (section: AppPageSection) => void): () => void {
  const elements = Array.from(root.querySelectorAll<HTMLElement>('[data-app-page-section]'))
  const sectionOf = (el: Element) => el.getAttribute('data-app-page-section') as AppPageSection
  if (typeof IntersectionObserver === 'undefined') {
    elements.forEach((el) => onShown(sectionOf(el)))
    return () => {}
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        if (entry.intersectionRatio < SHOWN_RATIO && entry.intersectionRect.height < SHOWN_MIN_PX) continue
        observer.unobserve(entry.target)
        onShown(sectionOf(entry.target))
      }
    },
    { threshold: [0, 0.25, SHOWN_RATIO, 1] },
  )
  elements.forEach((el) => observer.observe(el))
  return () => observer.disconnect()
}
