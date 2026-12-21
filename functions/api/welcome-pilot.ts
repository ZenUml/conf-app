import { parseWelcomePilot, WELCOME_CANDIDATE_LIMIT, WELCOME_EXPERIMENT } from '../../src/features/liteWelcome/pilot'
import { json } from '../OkResponse'
import { insertHintAutoKey } from '../service/insertHintAuto'
import type { ForgeRequestContext, ForgeRequestData } from '../utils/authenticate'
import { isSamplePageDiagramRaw } from '../../src/utils/samplePageContent'
import { requireForgeUserToken } from '../utils/forgeUserToken'

interface Env {
  KV_FEATURE_FLAGS: KVNamespace
  DB: D1Database
}

const LITE_APP_ID = '8ad26115-211f-4216-971b-0540f606303d'
const NO_STORE = { 'Cache-Control': 'no-store' }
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

async function readPilot(env: Env, fit: ForgeRequestContext & { cloudId: string }) {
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

function liteMember(fit: ForgeRequestContext | undefined): fit is ForgeRequestContext & {
  accountId: string; cloudId: string
} {
  return fit?.forgeAppId === LITE_APP_ID && fit.invocationSource === 'frontend' && !!fit.cloudId && !!fit.accountId
}

export const onRequestGet: PagesFunction<Env, string, ForgeRequestData> = async ({ request, env, data }) => {
  const token = requireForgeUserToken(request)
  if (token instanceof Response) return token
  const fit = data.forgeContext
  if (!liteMember(fit)) return json({}, { headers: NO_STORE })
  try {
    const pilot = await readPilot(env, fit)
    return json(pilot ? { WELCOME_PILOT: pilot } : {}, { headers: NO_STORE })
  } catch {
    return json({}, { status: 503, headers: NO_STORE })
  }
}

export const onRequestPost: PagesFunction<Env, string, ForgeRequestData> = async ({ request, env, data }) => {
  const token = requireForgeUserToken(request)
  if (token instanceof Response) return token
  const fit = data.forgeContext
  if (!liteMember(fit)) return json({ claimed: false }, { headers: NO_STORE })
  try {
    const pilot = await readPilot(env, fit)
    if (pilot?.arm !== 'welcome') return json({ claimed: false }, { headers: NO_STORE })
    // A retry can recover only its own lost reply. Legacy clients without a
    // token keep the original one-shot semantics (NULL never equals NULL).
    const text = await request.text()
    const body = text ? JSON.parse(text) : null
    const attemptId = body?.attemptId ?? null
    if (attemptId !== null && (typeof attemptId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(attemptId))) {
      return json({ claimed: false }, { status: 400, headers: NO_STORE })
    }
    // Rows are indexed by cloudId and appId. The mirror stores Forge UUIDs
    // even though SQLite gives appId integer affinity for legacy Connect rows.
    // Sample diagrams are created in Confluence and may be mirrored later.
    const mirrored = await env.DB.prepare(`
      SELECT contentId, latestVersionNumber, pageId,
        CASE WHEN length(body) <= 131072 THEN body ELSE NULL END AS body
      FROM CustomContent WHERE cloudId = ?1 AND appId = ?2
      LIMIT ?3
    `).bind(fit.cloudId, fit.forgeAppId, WELCOME_CANDIDATE_LIMIT)
      .all<{ contentId: string; latestVersionNumber: number; pageId: string; body: string | null }>()
    if (!mirrored.success || mirrored.results.length >= WELCOME_CANDIDATE_LIMIT) {
      return json({ claimed: false }, { headers: NO_STORE })
    }
    const samples = []
    for (const row of mirrored.results) {
      const body = row.body ? JSON.parse(row.body) : null
      if (!isSamplePageDiagramRaw(body?.raw?.value, row.pageId)) {
        return json({ claimed: false }, { headers: NO_STORE })
      }
      samples.push({ id: row.contentId, version: row.latestVersionNumber })
    }
    // Admit once across tabs and devices. Also reject a user diagram inserted
    // after the bounded mirror check or a sample version we did not check.
    const result = await env.DB.prepare(`
      INSERT INTO LiteWelcomeClaim (experiment, cloudId, accountId, attemptId)
      SELECT ?1, ?2, ?3, ?6
      WHERE NOT EXISTS (
        SELECT 1 FROM CustomContent AS content WHERE cloudId = ?2 AND appId = ?4
        AND NOT EXISTS (
          SELECT 1 FROM json_each(?5) AS sample
          WHERE json_extract(sample.value, '$.id') = content.contentId
          AND json_extract(sample.value, '$.version') = content.latestVersionNumber
        )
      )
      ON CONFLICT (experiment, cloudId, accountId) DO UPDATE SET attemptId = excluded.attemptId
      WHERE LiteWelcomeClaim.attemptId = excluded.attemptId
    `).bind(WELCOME_EXPERIMENT, fit.cloudId, fit.accountId, fit.forgeAppId, JSON.stringify(samples), attemptId).run()
    if (!result.success) throw new Error('Welcome claim failed')
    return json({ claimed: result.meta.changes === 1 }, { headers: NO_STORE })
  } catch {
    return json({ claimed: false }, { status: 503, headers: NO_STORE })
  }
}
