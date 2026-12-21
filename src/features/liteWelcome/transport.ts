import { isLiteWelcomeEnabled } from '@/apis/aiTitleFeatureFlag'
import { withDeadline } from '@/lib/withTimeout'
import { callRemote } from '@/utils/requestUtil'
import { claimOnce, type WelcomeIdentity } from './navigation'
import { parseWelcomePilot } from './pilot'

const ENDPOINT = '/api/welcome-pilot'
export const WELCOME_DEADLINE_MS = 1500

export async function readWelcomePilot() {
  try {
    if (!await withDeadline(isLiteWelcomeEnabled(), WELCOME_DEADLINE_MS, false)) return null
    const raw = await withDeadline(callRemote(ENDPOINT), WELCOME_DEADLINE_MS, null)
    return parseWelcomePilot((typeof raw === 'string' ? JSON.parse(raw) : raw)?.WELCOME_PILOT)
  } catch {
    return null
  }
}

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
