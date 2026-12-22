import { exemptionCover } from './paywallEnforcement'
import { readFullStatus } from './fullInstallStatus'
import type { ForgeRequestContext } from '../utils/authenticate'
import { insertHintAutoKey } from './insertHintAuto'
import { parseWelcomePilot, type WelcomePilot } from '../../src/features/liteWelcome/pilot'
import type { PilotVerificationResult } from '../../src/features/liteWelcome/skipReasons'

export interface WelcomeEnv {
  KV_FEATURE_FLAGS: KVNamespace
  DB: D1Database
}

const LITE_APP_ID = '8ad26115-211f-4216-971b-0540f606303d'
const DAY_MS = 86_400_000

function siteSubdomain(siteUrl?: string): string | undefined {
  if (!siteUrl) return undefined
  try {
    const url = new URL(siteUrl)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return undefined
    return /^([a-z0-9][a-z0-9-]*)\.atlassian\.net$/.exec(url.hostname)?.[1]
  } catch {
    return undefined
  }
}

export async function readAssignment(env: WelcomeEnv, fit: ForgeRequestContext) {
  const site = siteSubdomain(fit.siteUrl)
  if (!site) return null
  const raw = await env.KV_FEATURE_FLAGS.get(`welcome:pilot:v1:${site}`)
  if (raw == null) return null
  const pilot = parseWelcomePilot(JSON.parse(raw), -Infinity)
  if (!pilot) return 'pilot_assignment_failed' as const
  return Date.parse(pilot.expires_at) > Date.now() ? { site, pilot } : null
}

export async function readPilot(
  env: WelcomeEnv, fit: ForgeRequestContext & { cloudId: string }, record: { site: string; pilot: WelcomePilot },
): Promise<WelcomePilot | PilotVerificationResult> {
  const { site, pilot } = record

  // The operational tool checks team size, page editors, prior saves and
  // cohort assignment. Recheck the first-touch record on every admission.
  // A Full installation can outlive the trial window. Suppress even an old
  // installation (including a possible uninstall) or an unknown decision.
  const [auto, exemptions, full] = await Promise.all([
    env.KV_FEATURE_FLAGS.get(insertHintAutoKey(site)),
    env.KV_FEATURE_FLAGS.get('PAYWALL_EXEMPTIONS'),
    readFullStatus(env.DB, fit.cloudId),
  ])
  if (full === 'unknown') return 'pilot_verification_failed'
  if (!auto) return 'pilot_first_touch_missing'
  if (full === 'installed') return 'pilot_full_installed'
  const exempt = exemptionCover(exemptions, site)
  if (exempt !== 'no') return exempt === 'unknown' ? 'pilot_verification_failed' : 'pilot_exempt'
  const { products, cloud_id, start, source } = JSON.parse(auto)
  const startMs = typeof start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(start) ? Date.parse(start) : NaN
  if (cloud_id !== fit.cloudId || source !== 'first-touch' || !Array.isArray(products)
    || !products.includes('lite') || !Number.isFinite(startMs)) return 'pilot_first_touch_ineligible'
  return Date.now() - startMs >= 3 * DAY_MS ? pilot : 'pilot_waiting_period'
}

export function liteMember(fit: ForgeRequestContext | undefined): fit is ForgeRequestContext & {
  accountId: string; cloudId: string; forgeAppId: string
} {
  return fit?.forgeAppId === LITE_APP_ID && fit.invocationSource === 'frontend' && !!fit.cloudId && !!fit.accountId
}
