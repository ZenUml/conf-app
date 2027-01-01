import { WELCOME_EXPERIMENT } from '../../src/features/liteWelcome/pilot'
import { FULL_INSTALL_IDS } from '../service/fullInstallStatus'
import { json } from '../OkResponse'
import { liteMember, readAssignment, readPilot, readRetries, type VerificationProbe, type WelcomeEnv } from '../service/welcomePilot'
import type { ForgeRequestData } from '../utils/authenticate'
import { requireForgeUserToken } from '../utils/forgeUserToken'

const NO_STORE = { 'Cache-Control': 'no-store' }

export const onRequestPost: PagesFunction<WelcomeEnv, string, ForgeRequestData> = async ({ request, env, data }) => {
  const token = requireForgeUserToken(request)
  if (token instanceof Response) return token
  const fit = data.forgeContext
  if (!liteMember(fit)) return json({ claimed: false }, { headers: NO_STORE })
  const probe: VerificationProbe = { pending: new Set() }
  const reply = (body: { claimed: boolean; reason?: string }) => {
    const retries = readRetries(probe)
    return json({ ...body, ...(retries && { WELCOME_READ_RETRIES: retries }) }, { headers: NO_STORE })
  }
  try {
    const record = await readAssignment(env, fit)
    if (!record || typeof record === 'string') {
      return json({ claimed: false, reason: record ? 'claim_failed' : 'claim_unassigned' }, { headers: NO_STORE })
    }
    const pilot = await readPilot(env, fit, record, probe)
    if (typeof pilot === 'string' || pilot.arm !== 'welcome') {
      return reply({
        claimed: false, reason: typeof pilot === 'object' ? 'claim_ineligible'
          : pilot === 'pilot_verification_failed' ? 'claim_failed' : pilot,
      })
    }
    const attemptId = (await request.json<{ attemptId?: unknown }>().catch(() => null))?.attemptId
    if (typeof attemptId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(attemptId)) {
      return json({ claimed: false }, { status: 400, headers: NO_STORE })
    }
    // Recheck Full in the same write, including a retry of the same claim.
    const result = await env.DB.prepare(`
      INSERT INTO LiteWelcomeClaim (experiment, cloudId, accountId, attemptId)
      SELECT ?1, ?2, ?3, ?4
      WHERE NOT EXISTS (
        SELECT 1 FROM ForgeInstallation WHERE cloudId = ?2 AND appId IN (?5, ?6)
      )
      ON CONFLICT (experiment, cloudId, accountId) DO UPDATE SET attemptId = excluded.attemptId
      WHERE LiteWelcomeClaim.attemptId = excluded.attemptId
    `).bind(WELCOME_EXPERIMENT, fit.cloudId, fit.accountId, attemptId, ...FULL_INSTALL_IDS).run()
    if (!result.success) throw new Error('Welcome claim failed')
    return reply({ claimed: result.meta.changes === 1 })
  } catch {
    return json({ claimed: false }, { status: 503, headers: NO_STORE })
  }
}
