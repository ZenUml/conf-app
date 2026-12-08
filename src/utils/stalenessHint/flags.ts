import { getContext } from '@/model/globals/forgeGlobal'
import { readSiteFlags, type FlagClient, type SiteFlagContext } from '@/utils/forgeFlags/siteFlags'

export const STALENESS_HINT_FLAG = 'editor-staleness-hint-enabled'

/** Fail-closed: standalone env, missing cloudId, missing flag, any error => off. */
export async function isStalenessHintEnabled(deps?: {
  createClient?: () => Promise<FlagClient>
  getForgeContext?: () => Promise<SiteFlagContext | undefined>
}): Promise<boolean> {
  const onError = (e: unknown) => console.debug('[staleness-hint] flag off: evaluation failed', e)
  try {
    const context = await (deps?.getForgeContext ?? getContext)()
    return await readSiteFlags(context, (client) => client.checkFlag(STALENESS_HINT_FLAG, false), false, {
      createClient: deps?.createClient,
      onError,
    })
  } catch (e) {
    onError(e)
    return false
  }
}
