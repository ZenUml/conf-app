import { callRemote } from '@/utils/requestUtil'

export interface BylineVisibility {
  /** Both Lite byline entries are hidden on the whole site. */
  hidden: boolean
  /** The viewer is a Confluence admin; `null` when the check failed. */
  canManage: boolean | null
}

/**
 * Reads the Lite site switch. Throws when the state could not be read or the
 * answer is not one we know, so "unknown" can never look like shown or hidden.
 * Needs a signed-in viewer: gate anonymous viewers before calling.
 */
export async function getBylineVisibility(): Promise<BylineVisibility> {
  const data = await callRemote('/api/byline-visibility')
  if (typeof data?.hidden !== 'boolean') throw new Error('byline visibility: unexpected answer')
  return { hidden: data.hidden, canManage: typeof data.canManage === 'boolean' ? data.canManage : null }
}

/** Confluence admins only; the backend checks again. Throws unless the write was confirmed. */
export async function setBylineHidden(hidden: boolean): Promise<void> {
  const data = await callRemote('/api/byline-visibility', 'POST', { hidden })
  if (data?.hidden !== hidden) throw new Error('byline visibility: write not confirmed')
}
