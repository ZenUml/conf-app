import { FeatureFlags, type FeatureFlagUser, type ForgeFeatureFlagConfig } from '@forge/bridge'
import forgeGlobal, { getContext } from '@/model/globals/forgeGlobal'
import { WELCOME_ROLLOUT_FLAG } from '@/features/liteWelcome/pilot'
import getFeatureFlagsForCurrentDomain from '@/apis/featureFlags'

const AI_CHAT_FLAG_ID = 'ai-chat-enabled'
const AI_REPAIR_FLAG_ID = 'ai-repair-enabled'
const TITLE_DRAFT_FLAG_ID = 'title-draft-enabled'
const NO_LICENSE_NOTICE_FLAG_ID = 'no-license-notice-enabled'
const INSERT_HINT_FLAG_ID = 'insert-hint-enabled'
const LOCAL_FIRST_SYNC_FLAG_ID = 'local-first-sync-enabled'
const APP_PAGE_WORKSPACE_FLAG_ID = 'app-page-workspace-enabled'

let featureFlags: FeatureFlags | undefined
let initializePromise: Promise<FeatureFlags> | undefined

function standaloneAiRepairEnabled(): boolean {
  try {
    return localStorage.getItem('mockAiRepairEnabled') !== 'false'
  } catch {
    return true
  }
}

function standaloneAiChatEnabled(): boolean {
  try {
    return localStorage.getItem('mockAiChatEnabled') !== 'false'
  } catch {
    return false
  }
}

// Defaults OFF everywhere: standalone dev opts in only through an explicit
// localStorage override.
function standaloneNoLicenseNoticeEnabled(): boolean {
  try {
    return localStorage.getItem('mockNoLicenseNoticeEnabled') === 'true'
  } catch {
    return false
  }
}

function environmentFromContext(ctx: any): ForgeFeatureFlagConfig['environment'] {
  const environment = String(ctx?.environmentType || 'development').toLowerCase()
  if (environment === 'staging' || environment === 'production') return environment
  return 'development'
}

async function createFeatureFlagsClient(extraAttributes: Record<string, string> = {}): Promise<FeatureFlags> {
  const ctx = await getContext()
  const client = new FeatureFlags()
  const installContext = `ari:cloud:confluence::site/${ctx.cloudId}`
  const user: FeatureFlagUser = {
    identifiers: {
      installContext,
      accountId: ctx.accountId,
    },
    attributes: {
      installContext,
      accountId: ctx.accountId,
      ...extraAttributes,
    },
  }
  await client.initialize(user, { environment: environmentFromContext(ctx) })
  return client
}

async function getFeatureFlagsClient(): Promise<FeatureFlags> {
  if (featureFlags) return featureFlags
  if (!initializePromise) {
    initializePromise = (async () => {
      featureFlags = await createFeatureFlagsClient()
      return featureFlags
    })()
  }

  try {
    return await initializePromise
  } catch (error) {
    initializePromise = undefined
    throw error
  }
}

export async function isAiRepairEnabled(): Promise<boolean> {
  if (!forgeGlobal.isForge) return standaloneAiRepairEnabled()

  const client = await getFeatureFlagsClient()
  return client.checkFlag(AI_REPAIR_FLAG_ID, false)
}

/**
 * AI Chat is independently gated from AI Title and AI Repair. A Forge flag
 * lookup failure must keep Chat disabled so callers can preserve the existing
 * editor and AI Repair behavior.
 */
export async function isAiChatEnabled(): Promise<boolean> {
  if (!forgeGlobal.isForge) return standaloneAiChatEnabled()

  try {
    const client = await getFeatureFlagsClient()
    return await client.checkFlag(AI_CHAT_FLAG_ID, false)
  } catch (error) {
    console.error('Failed to load AI Chat feature flag:', error)
    return false
  }
}

/**
 * The title-first diagram offer on the page banner. Fail-closed: a missing flag
 * or a lookup error means no offer, and no draft lookup, on this page load.
 */
export async function isTitleDraftEnabled(): Promise<boolean> {
  if (!forgeGlobal.isForge) return false

  try {
    const client = await getFeatureFlagsClient()
    return await client.checkFlag(TITLE_DRAFT_FLAG_ID, false)
  } catch (error) {
    console.error('Failed to load title draft feature flag:', error)
    return false
  }
}

/**
 * Full variant "no active license" watermark + upgrade strip in the viewer.
 * Fail-closed: a missing flag or a lookup error means no notice.
 */
export async function isNoLicenseNoticeEnabled(): Promise<boolean> {
  if (!forgeGlobal.isForge) return standaloneNoLicenseNoticeEnabled()

  try {
    const client = await getFeatureFlagsClient()
    return await client.checkFlag(NO_LICENSE_NOTICE_FLAG_ID, false)
  } catch (error) {
    console.error('Failed to load no-license notice feature flag:', error)
    return false
  }
}

/**
 * How a site gets the insert hint (docs/features/insert-hint.md):
 * - `site_rule`: the site is on a hand-kept `insert-hint-enabled` rule (Rule 2,
 *   Rule 3; installContext lists).
 * - `new_install`: the first-touch worker enabled this new install for this
 *   product (KV, read through /feature-flags INSERT_HINT_AUTO), and the flag's
 *   production rule on the attribute `insertHintAuto = new-install` passes.
 */
export type InsertHintRollout = 'site_rule' | 'new_install'
const INSERT_HINT_AUTO_ATTRIBUTE = { insertHintAuto: 'new-install' }

/**
 * Rollout gate of the editor "insert a diagram" page banner. Fail-closed: a
 * missing flag, a lookup error or a backend error means no banner on this load
 * (null). The flag stays the kill switch for both paths: the backend record
 * alone never shows the hint. Outside Forge it is off unless
 * localStorage.mockInsertHintEnabled is "true".
 */
export async function resolveInsertHintRollout(): Promise<InsertHintRollout | null> {
  if (!forgeGlobal.isForge) {
    try {
      return localStorage.getItem('mockInsertHintEnabled') === 'true' ? 'site_rule' : null
    } catch {
      return null
    }
  }

  try {
    const client = await getFeatureFlagsClient()
    if (client.checkFlag(INSERT_HINT_FLAG_ID, false)) return 'site_rule'
  } catch (error) {
    console.error('Failed to load insert hint feature flag:', error)
    return null
  }

  try {
    const product = import.meta.env.PRODUCT_TYPE
    if (product !== 'lite' && product !== 'diagramly') return null
    const products = await newInstallProducts()
    if (!products?.includes(product)) return null
    const autoClient = await createFeatureFlagsClient(INSERT_HINT_AUTO_ATTRIBUTE)
    try {
      return autoClient.checkFlag(INSERT_HINT_FLAG_ID, false) ? 'new_install' : null
    } finally {
      autoClient.shutdown()
    }
  } catch (error) {
    console.error('Failed to check the insert hint for a new install:', error)
    return null
  }
}

// Every edit-page load on a site without a site rule would otherwise call the
// backend. The answer changes at most once a day (first-touch runs daily), so
// it is kept per site in localStorage for 12 hours. apis/featureFlags answers {}
// on an HTTP error, which is cached like "not enabled": at worst a 12-hour delay.
const INSERT_HINT_AUTO_CACHE_MS = 12 * 60 * 60 * 1000

async function newInstallProducts(): Promise<string[] | null> {
  const ctx = await getContext()
  const cacheKey = `insert_hint_auto-${ctx.cloudId}`
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null')
    if (cached && Array.isArray(cached.products) && Date.now() - cached.checkedAt < INSERT_HINT_AUTO_CACHE_MS) {
      return cached.products
    }
  } catch {
    // Unreadable cache: ask the backend.
  }
  const flags = (await getFeatureFlagsForCurrentDomain(['INSERT_HINT_AUTO'])) as Record<string, unknown> | undefined
  if (!flags || typeof flags !== 'object') return null
  const products = Array.isArray(flags.INSERT_HINT_AUTO) ? (flags.INSERT_HINT_AUTO as string[]) : []
  try {
    localStorage.setItem(cacheKey, JSON.stringify({ products, checkedAt: Date.now() }))
  } catch {
    // Storage unavailable: fine, ask again next time.
  }
  return products
}

/** Low-cost site allowlist and kill switch for the Lite welcome pilot. */
export async function isLiteWelcomeEnabled(): Promise<boolean> {
  if (!forgeGlobal.isForge || import.meta.env.PRODUCT_TYPE !== 'lite') return false
  try {
    return await (await getFeatureFlagsClient()).checkFlag(WELCOME_ROLLOUT_FLAG, false) === true
  } catch {
    return false
  }
}

export function resetFeatureFlagsForTests(): void {
  featureFlags?.shutdown()
  featureFlags = undefined
  initializePromise = undefined
}

/**
 * ADR-0013 release 3 kill switch (review B2): commit after a failed content
 * write, flagged macros (draftKey without content id) and NEW background
 * syncs. Off = release 2 behaviour. Readers of flagged macros and the sync of
 * copies that already exist are NOT behind it, so nothing already committed
 * is stranded and an older-looking path never treats a flagged macro as new.
 * Fail-closed. `localStorage['zenuml.localFirstSync'] = 'on' | 'off'` overrides
 * it outside production only (PR environments, recordings).
 */
/** Publish never waits longer than this on the flag; no answer reads OFF. */
export const LOCAL_FIRST_FLAG_TIMEOUT_MS = 1500
let localFirstPromise: Promise<boolean> | undefined

export function resetLocalFirstSyncFlagForTests(): void {
  localFirstPromise = undefined
}

async function readLocalFirstSyncFlag(): Promise<boolean> {
  let ctx: any
  try {
    ctx = await getContext()
  } catch {
    ctx = undefined
  }
  // The override applies only where the environment is POSITIVELY known to be
  // development or staging; an unknown environment counts as production.
  const env = String(ctx?.environmentType || '').toLowerCase()
  if (!forgeGlobal.isForge || env === 'development' || env === 'staging') {
    try {
      const override = localStorage.getItem('zenuml.localFirstSync')
      if (override === 'on') return true
      if (override === 'off') return false
    } catch {
      // no override
    }
    if (!forgeGlobal.isForge) return false
  }
  try {
    const client = await getFeatureFlagsClient()
    return await client.checkFlag(LOCAL_FIRST_SYNC_FLAG_ID, false)
  } catch (error) {
    console.error('Failed to load local-first sync feature flag:', error)
    return false
  }
}

/**
 * ADR-0013 release 3 kill switch (review B2): commit after a failed content
 * write, flagged macros (draftKey without content id) and NEW background
 * syncs. Off = release 2 behaviour. Readers of flagged macros and the sync of
 * copies that already exist are NOT behind it, so nothing already committed
 * is stranded and an older-looking path never treats a flagged macro as new.
 * Fail-closed, and bounded: the editors prime it at open, and Publish never
 * waits on it longer than LOCAL_FIRST_FLAG_TIMEOUT_MS (no answer = OFF).
 * `localStorage['zenuml.localFirstSync'] = 'on' | 'off'` overrides it in
 * development and staging only (PR environments, recordings).
 */
export function isLocalFirstSyncEnabled(): Promise<boolean> {
  if (!localFirstPromise) {
    localFirstPromise = Promise.race([
      readLocalFirstSyncFlag(),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), LOCAL_FIRST_FLAG_TIMEOUT_MS)),
    ])
  }
  return localFirstPromise
}

/** The app page never waits longer than this on the flag; no answer reads OFF. */
export const APP_PAGE_WORKSPACE_FLAG_TIMEOUT_MS = 1500

async function readAppPageWorkspaceFlag(): Promise<boolean> {
  let ctx: any
  try {
    ctx = await getContext()
  } catch {
    ctx = undefined
  }
  // Same override rule as local-first sync: only where the environment is
  // positively development or staging, so a screenshot or review can show the
  // new page without turning the flag on for anyone else.
  const env = String(ctx?.environmentType || '').toLowerCase()
  if (!forgeGlobal.isForge || env === 'development' || env === 'staging') {
    try {
      const override = localStorage.getItem('zenuml.appPageWorkspace')
      if (override === 'on') return true
      if (override === 'off') return false
    } catch {
      // no override
    }
    if (!forgeGlobal.isForge) return false
  }
  try {
    const client = await getFeatureFlagsClient()
    return await client.checkFlag(APP_PAGE_WORKSPACE_FLAG_ID, false)
  } catch (error) {
    console.error('Failed to load app page workspace feature flag:', error)
    return false
  }
}

/**
 * The redesigned app page (usage, my diagrams, create, Use with AI) instead of
 * the static Get Started page, on the Apps-menu page of Lite and Full.
 * Fail-closed and bounded: a missing flag, an error or no answer within
 * APP_PAGE_WORKSPACE_FLAG_TIMEOUT_MS shows the old page.
 * `localStorage['zenuml.appPageWorkspace'] = 'on' | 'off'` overrides it in
 * development and staging only.
 */
export function isAppPageWorkspaceEnabled(): Promise<boolean> {
  return Promise.race([
    readAppPageWorkspaceFlag(),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), APP_PAGE_WORKSPACE_FLAG_TIMEOUT_MS)),
  ])
}
