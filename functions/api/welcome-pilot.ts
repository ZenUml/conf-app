import { WELCOME_CANDIDATE_LIMIT, WELCOME_EXPERIMENT } from '../../src/features/liteWelcome/pilot'
import { FULL_INSTALL_IDS } from '../service/fullInstallStatus'
import { json } from '../OkResponse'
import { liteMember, readAssignment, readPilot, type WelcomeEnv } from '../service/welcomePilot'
import type { ForgeRequestData } from '../utils/authenticate'
import { isSamplePageDiagramRaw } from '../../src/utils/samplePageContent'
import { requireForgeUserToken } from '../utils/forgeUserToken'

const NO_STORE = { 'Cache-Control': 'no-store' }

export const onRequestPost: PagesFunction<WelcomeEnv, string, ForgeRequestData> = async ({ request, env, data }) => {
  const token = requireForgeUserToken(request)
  if (token instanceof Response) return token
  const fit = data.forgeContext
  if (!liteMember(fit)) return json({ claimed: false }, { headers: NO_STORE })
  try {
    const record = await readAssignment(env, fit)
    const pilot = await readPilot(env, fit, record)
    if (pilot?.arm !== 'welcome') return json({ claimed: false }, { headers: NO_STORE })
    const attemptId = (await request.json<{ attemptId?: unknown }>().catch(() => null))?.attemptId
    if (typeof attemptId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(attemptId)) {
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
      AND NOT EXISTS (
        SELECT 1 FROM ForgeInstallation WHERE cloudId = ?2 AND appId IN (?7, ?8)
      )
      ON CONFLICT (experiment, cloudId, accountId) DO UPDATE SET attemptId = excluded.attemptId
      WHERE LiteWelcomeClaim.attemptId = excluded.attemptId
    `).bind(WELCOME_EXPERIMENT, fit.cloudId, fit.accountId, fit.forgeAppId, JSON.stringify(samples), attemptId, ...FULL_INSTALL_IDS).run()
    if (!result.success) throw new Error('Welcome claim failed')
    return json({ claimed: result.meta.changes === 1 }, { headers: NO_STORE })
  } catch {
    return json({ claimed: false }, { status: 503, headers: NO_STORE })
  }
}
