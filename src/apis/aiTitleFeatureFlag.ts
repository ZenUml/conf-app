import { FeatureFlags, type FeatureFlagUser, type ForgeFeatureFlagConfig } from '@forge/bridge'
import forgeGlobal, { getContext } from '@/model/globals/forgeGlobal'

const AI_CHAT_FLAG_ID = 'ai-chat-enabled'
const AI_CHAT_REPAIR_FLAG_ID = 'ai-chat-repair-enabled'
const AI_REPAIR_FLAG_ID = 'ai-repair-enabled'
const ARCHITECTURE_TOKENS_FLAG_ID = 'architecture-tokens-enabled'
const CREATE_GUIDE_FLAG_ID = 'create-guide-enabled'
const TITLE_DRAFT_FLAG_ID = 'title-draft-enabled'
const NO_LICENSE_NOTICE_FLAG_ID = 'no-license-notice-enabled'
const INSERT_HINT_FLAG_ID = 'insert-hint-enabled'
const LOCAL_FIRST_SYNC_FLAG_ID = 'local-first-sync-enabled'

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

function standaloneAiChatRepairEnabled(): boolean {
  try {
    return localStorage.getItem('mockAiChatRepairEnabled') === 'true'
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

async function getFeatureFlagsClient(): Promise<FeatureFlags> {
  if (featureFlags) return featureFlags
  if (!initializePromise) {
    initializePromise = (async () => {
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
        },
      }
      await client.initialize(user, { environment: environmentFromContext(ctx) })
      featureFlags = client
      return client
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
 * Controls whether the syntax-error AI Repair entry point delegates to AI
 * Chat. This does not gate the AI Chat button or syntax repair inside Chat.
 */
export async function isAiChatRepairEnabled(): Promise<boolean> {
  if (!forgeGlobal.isForge) return standaloneAiChatRepairEnabled()

  try {
    const client = await getFeatureFlagsClient()
    return await client.checkFlag(AI_CHAT_REPAIR_FLAG_ID, false)
  } catch (error) {
    console.error('Failed to load AI Chat repair feature flag:', error)
    return false
  }
}

/** Viewer "also appears in other diagrams" context. Pilot-tenant rule in prod; default false. */
export async function isArchitectureTokensEnabled(): Promise<boolean> {
  if (!forgeGlobal.isForge) return false

  const client = await getFeatureFlagsClient()
  return client.checkFlag(ARCHITECTURE_TOKENS_FLAG_ID, false)
}

/**
 * Viewer "Create" button that opens the slash-command creation guide
 * (src/features/createGuide). Fail-closed: a missing flag or a lookup error hides it.
 */
export async function isCreateGuideEnabled(): Promise<boolean> {
  if (!forgeGlobal.isForge) return false

  try {
    const client = await getFeatureFlagsClient()
    return await client.checkFlag(CREATE_GUIDE_FLAG_ID, false)
  } catch (error) {
    console.error('Failed to load Create guide feature flag:', error)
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
 * Rollout gate of the editor "insert a diagram" page banner. Production
 * targets a site whitelist. Fail-closed: a missing flag or a lookup error means
 * no banner on this load. Outside Forge it is off unless
 * localStorage.mockInsertHintEnabled is "true".
 */
export async function isInsertHintEnabled(): Promise<boolean> {
  if (!forgeGlobal.isForge) {
    try {
      return localStorage.getItem('mockInsertHintEnabled') === 'true'
    } catch {
      return false
    }
  }

  try {
    const client = await getFeatureFlagsClient()
    return await client.checkFlag(INSERT_HINT_FLAG_ID, false)
  } catch (error) {
    console.error('Failed to load insert hint feature flag:', error)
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
