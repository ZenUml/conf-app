import type { ForgeRequestContext } from '../utils/authenticate'
import { insertHintAutoKey } from './insertHintAuto'
import { parseWelcomePilot } from '../../src/features/liteWelcome/pilot'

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

export async function readPilot(env: WelcomeEnv, fit: ForgeRequestContext & { cloudId: string }) {
  // Both sources are tied to the verified FIT. The D1 mapping handles extension
  // invocations that carry the installation but omit siteUrl.
  let site = siteSubdomain(fit.siteUrl)
  if (!site && !fit.siteUrl) {
    const row = await env.DB.prepare('SELECT clientDomain FROM AtlassianInstance WHERE cloudId = ?1')
      .bind(fit.cloudId).first<{ clientDomain: string }>()
    if (row?.clientDomain) site = siteSubdomain(`https://${row.clientDomain}`)
  }
  if (!site) return null
  const raw = await env.KV_FEATURE_FLAGS.get(`welcome:pilot:v1:${site}`)
  const pilot = raw && parseWelcomePilot(JSON.parse(raw))
  if (!pilot) return null

  // The operational tool checks team size, page editors, prior saves and
  // cohort assignment. Recheck the first-touch record on every admission.
  const auto = await env.KV_FEATURE_FLAGS.get(insertHintAutoKey(site))
  if (!auto) return null
  const { products, cloud_id, start, source } = JSON.parse(auto)
  const startMs = typeof start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(start) ? Date.parse(start) : NaN
  return cloud_id === fit.cloudId && source === 'first-touch'
    && Array.isArray(products) && products.includes('lite')
    && Date.now() - startMs >= 3 * DAY_MS ? pilot : null
}

export function liteMember(fit: ForgeRequestContext | undefined): fit is ForgeRequestContext & {
  accountId: string; cloudId: string; forgeAppId: string
} {
  return fit?.forgeAppId === LITE_APP_ID && fit.invocationSource === 'frontend' && !!fit.cloudId && !!fit.accountId
}
