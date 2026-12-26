import { withDeadline } from '@/lib/withTimeout'
import { callRemote } from '@/utils/requestUtil'
import { claimRejectionReasons, type WelcomeSkipReason } from './skipReasons'
import { claimOnce, type WelcomeIdentity } from './navigation'

const ENDPOINT = '/api/welcome-pilot'
const timedOut = Symbol('welcome claim deadline')
export const WELCOME_DEADLINE_MS = 1500

export async function requestWelcomeClaim(identity: WelcomeIdentity): Promise<'claimed' | WelcomeSkipReason> {
  return claimOnce(identity, async attemptId => {
    try {
      const raw = await withDeadline(callRemote(ENDPOINT, 'POST', { attemptId }), WELCOME_DEADLINE_MS, timedOut)
      if (raw === timedOut) return 'claim_timeout'
      const body: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw
      if (!body || typeof body !== 'object' || !('claimed' in body)) return 'claim_response_invalid'
      if (body.claimed === true) return 'claimed'
      if (body.claimed !== false) return 'claim_response_invalid'
      return claimRejectionReasons.find(reason => 'reason' in body && body.reason === reason) ?? 'claim_denied'
    } catch (error) {
      return error instanceof SyntaxError ? 'claim_response_invalid' : 'claim_failed'
    }
  })
}
