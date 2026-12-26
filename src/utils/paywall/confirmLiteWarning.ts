import { withDeadline } from '@/lib/withTimeout'
import { callRemote } from '@/utils/requestUtil'

/**
 * Releases the banner slot when the request never settles. It is not a speed
 * target: the time also covers waiting for the Forge bridge, and a correct
 * answer must still win when it is slow. At 1.5 seconds it did not, and
 * over-limit users lost the warning on slow page loads.
 */
const HUNG_REQUEST_MS = 10_000

/**
 * The targeting marker only nominates a candidate. Each page load needs a current decision.
 * `true`: show the warning. `false`: the server says this site or space must not see it.
 * `undefined`: no usable answer, so the warning stays hidden, but it is not a "no".
 */
export async function confirmLiteWarning(spaceKey: string): Promise<boolean | undefined> {
  if (!/^[A-Za-z0-9_.~-]{1,255}$/.test(spaceKey) || spaceKey === 'unknown') return false
  try {
    const status = await withDeadline(callRemote(`/api/space-status?spaceKey=${encodeURIComponent(spaceKey)}`, 'GET'), HUNG_REQUEST_MS, null)
    if (status?.isPaid === true || status?.paywallExempt === true) return false
    const confirmed = status?.decisionKnown === true && status.isPaid === false && status.paywallExempt === false && !status.error
    return confirmed || undefined
  } catch {
    return undefined
  }
}
