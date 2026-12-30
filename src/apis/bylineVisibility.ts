import { callRemote } from '@/utils/requestUtil'

/**
 * Whether both Lite byline entries are hidden on this site. Throws when the
 * state could not be read or the answer is not one we know, so "unknown" can
 * never look like shown or hidden. Needs a signed-in viewer: gate anonymous
 * viewers before calling.
 */
export async function getBylineHidden(): Promise<boolean> {
  const data = await callRemote('/api/byline-visibility')
  if (typeof data?.hidden !== 'boolean') throw new Error('byline visibility: unexpected answer')
  return data.hidden
}
