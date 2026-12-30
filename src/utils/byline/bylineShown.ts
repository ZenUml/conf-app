import { getBylineVisibility } from '@/apis/bylineVisibility'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { withDeadline } from '@/lib/withTimeout'

const DEADLINE_MS = 2000

/**
 * Whether copy may point at the byline entry under the page title. True only
 * when the site switch is known to be on: when it is off, unreadable or slow,
 * callers name a way that works either way. Only Lite has the switch.
 */
export async function canPointToByline(productType: string | undefined): Promise<boolean> {
  if (productType !== 'lite') return true
  if (!forgeGlobal.forgeContext?.accountId) return false
  return withDeadline(getBylineVisibility().then((v) => !v.hidden), DEADLINE_MS, false).catch(() => false)
}
