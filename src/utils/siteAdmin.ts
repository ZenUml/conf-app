import forgeGlobal from '@/model/globals/forgeGlobal'
import { forgeRequest } from '@/utils/requestUtil'

// The same group names the Diagramly demo-page resolver treats as site admins
// (src/createDemoPage.js isCallerSiteAdmin). Read as the user with the
// read:confluence-groups scope the app already has.
const SITE_ADMIN_GROUP_RE = /^(site-admins|confluence-admins(-.+)?|confluence-administrators)$/

let cached: { accountId: string; result: Promise<boolean | null> } | null = null

/**
 * Whether the signed-in viewer belongs to a site or Confluence admin group.
 * `null` when it cannot be told: no signed-in user, or the lookup failed.
 * Analytics segmentation only; never gate an action on it.
 */
export function isViewerSiteAdmin(): Promise<boolean | null> {
  const accountId = forgeGlobal.forgeContext?.accountId
  if (!accountId) return Promise.resolve(null)
  if (cached && cached.accountId === accountId) return cached.result
  const result = (async () => {
    try {
      const body = await forgeRequest(`/wiki/rest/api/user/memberof?accountId=${encodeURIComponent(accountId)}&start=0&limit=200`)
      if (!Array.isArray(body?.results)) return null
      return body.results.some((g: any) => typeof g?.name === 'string' && SITE_ADMIN_GROUP_RE.test(g.name))
    } catch {
      return null
    }
  })()
  cached = { accountId, result }
  return result
}

export function _resetSiteAdminCacheForTest(): void {
  cached = null
}
