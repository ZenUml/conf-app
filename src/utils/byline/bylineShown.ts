import { getBylineHidden } from '@/apis/bylineVisibility'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { withDeadline } from '@/lib/withTimeout'

const DEADLINE_MS = 2000

/**
 * Whether copy may point at the byline entry under the page title. True only
 * when the entries are known to be shown on this site: when they are hidden,
 * unreadable or slow, callers name a way that works either way. Only Lite
 * entries can be hidden (docs/ops/byline-links.md).
 */
export async function canPointToByline(productType: string | undefined): Promise<boolean> {
  if (productType !== 'lite') return true
  if (!forgeGlobal.forgeContext?.accountId) return false
  return withDeadline(getBylineHidden().then((hidden) => !hidden), DEADLINE_MS, false).catch(() => false)
}
