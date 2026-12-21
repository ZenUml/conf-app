import { withDeadline } from '@/lib/withTimeout'
import { callRemote } from '@/utils/requestUtil'

/** The targeting marker only nominates a candidate. Each page load needs a current decision. */
export async function confirmLiteWarning(spaceKey: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_.~-]{1,255}$/.test(spaceKey) || spaceKey === 'unknown') return false
  try {
    const status = await withDeadline(callRemote(`/api/space-status?spaceKey=${encodeURIComponent(spaceKey)}`, 'GET'), 1500, null)
    return status?.decisionKnown === true && status.isPaid === false && status.paywallExempt === false && !status.error
  } catch {
    return false
  }
}
