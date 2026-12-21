import { withDeadline } from '@/lib/withTimeout'
import { callRemote } from '@/utils/requestUtil'
import { claimOnce, type WelcomeIdentity } from './navigation'

const ENDPOINT = '/api/welcome-pilot'
export const WELCOME_DEADLINE_MS = 1500

export async function requestWelcomeClaim(identity: WelcomeIdentity): Promise<boolean> {
  try {
    return await claimOnce(identity, async attemptId => {
      const raw = await withDeadline(callRemote(ENDPOINT, 'POST', { attemptId }), WELCOME_DEADLINE_MS, null)
      return (typeof raw === 'string' ? JSON.parse(raw) : raw)?.claimed === true
    })
  } catch {
    return false
  }
}
