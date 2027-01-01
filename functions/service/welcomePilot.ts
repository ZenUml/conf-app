import { exemptionCover } from './paywallEnforcement'
import { readFullStatus } from './fullInstallStatus'
import type { ForgeRequestContext } from '../utils/authenticate'
import { insertHintAutoKey } from './insertHintAuto'
import { parseWelcomePilot, type WelcomePilot } from '../../src/features/liteWelcome/pilot'
import type { PilotVerificationResult, VerificationRead } from '../../src/features/liteWelcome/skipReasons'

export interface WelcomeEnv {
  KV_FEATURE_FLAGS: KVNamespace
  DB: D1Database
}

const LITE_APP_ID = '8ad26115-211f-4216-971b-0540f606303d'
const DAY_MS = 86_400_000
// A single read can hang while the others answer. Finished Full status reads stay under this.
const SECOND_READ_MS = 600

function siteSubdomain(siteUrl?: string): string | undefined {
  if (!siteUrl) return undefined
  try {
    const url = new URL(siteUrl)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return undefined
    return /^([a-z0-9][a-z0-9-]*)\.atlassian\.net$/.exec(url.hostname)?.[1]
  } catch {
    return undefined
  }
}

export async function readAssignment(env: WelcomeEnv, fit: ForgeRequestContext) {
  const site = siteSubdomain(fit.siteUrl)
  if (!site) return null
  const raw = await env.KV_FEATURE_FLAGS.get(`welcome:pilot:v1:${site}`)
  if (!raw) return null
  const value = JSON.parse(raw)
  const pilot = parseWelcomePilot(value, -Infinity)
  if (!pilot) return 'pilot_assignment_failed' as const
  return Date.parse(pilot.expires_at) > Date.now()
    ? { site, pilot, firstTouchWaivedFor: value.first_touch_waived_for as unknown } : null
}

/**
 * A read still unanswered after SECOND_READ_MS is sent once more, and the first good
 * answer wins. A failure before that is the result, as is a failure of both.
 * Reads only: never pass a write.
 */
function readTwiceIfSlow<T>(
  read: () => Promise<T>, good: (value: T) => boolean, note: (winner: 'first' | 'second' | 'none') => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let open = 0
    let sentTwice = false
    let done = false
    const finish = (winner: 'first' | 'second' | 'none') => {
      done = true
      clearTimeout(timer)
      if (sentTwice) note(winner)
    }
    const send = (attempt: 'first' | 'second') => {
      open++
      read().then(value => {
        open--
        if (done || (!good(value) && open)) return
        finish(good(value) ? attempt : 'none')
        resolve(value)
      }, error => {
        open--
        if (done || open) return
        finish('none')
        reject(error)
      })
    }
    const timer = setTimeout(() => { sentTwice = true; note('none'); send('second') }, SECOND_READ_MS)
    send('first')
  })
}

/** Filled while verification runs, for the lookup's diagnostics. */
export interface VerificationProbe {
  /** Reads still in flight. */
  pending: Set<VerificationRead>
  /** Set only once the Full status read has finished. */
  fullStatusMs?: number
  /** Reads sent a second time, and which attempt answered. */
  secondReads?: Partial<Record<VerificationRead, 'first' | 'second' | 'none'>>
}

export const readRetries = ({ secondReads }: VerificationProbe) =>
  secondReads && Object.entries(secondReads).map(([read, winner]) => `${read}:${winner}`)

export async function readPilot(
  env: WelcomeEnv, fit: ForgeRequestContext & { cloudId: string },
  record: { site: string; pilot: WelcomePilot; firstTouchWaivedFor: unknown },
  probe: VerificationProbe = { pending: new Set() },
): Promise<WelcomePilot | PilotVerificationResult> {
  const { site, pilot, firstTouchWaivedFor } = record

  // The operational tool checks team size, page editors, prior saves and
  // cohort assignment. Recheck the first-touch record on every admission.
  // A Full installation can outlive the trial window. Suppress even an old
  // installation (including a possible uninstall) or an unknown decision.
  const track = <T>(name: VerificationRead, read: () => Promise<T>, good: (value: T) => boolean = () => true) => {
    const started = Date.now()
    probe.pending.add(name)
    return readTwiceIfSlow(read, good, winner => { (probe.secondReads ??= {})[name] = winner }).finally(() => {
      probe.pending.delete(name)
      if (name === 'full_status') probe.fullStatusMs = Date.now() - started
    })
  }
  const [auto, exemptions, full] = await Promise.all([
    track('first_touch', () => env.KV_FEATURE_FLAGS.get(insertHintAutoKey(site))),
    track('exemptions', () => env.KV_FEATURE_FLAGS.get('PAYWALL_EXEMPTIONS')),
    // readFullStatus reports an error as 'unknown', so that is not an answer.
    track('full_status', () => readFullStatus(env.DB, fit.cloudId), status => status !== 'unknown'),
  ])
  if (full === 'unknown') return 'pilot_verification_failed'
  // The owner can waive an absent record for a site installed before these
  // records began. The waiver names the cloud ID, which replaces the site check
  // below. A stored record always decides, waiver or not.
  if (!auto && firstTouchWaivedFor !== fit.cloudId) return 'pilot_first_touch_missing'
  if (full === 'installed') return 'pilot_full_installed'
  const exempt = exemptionCover(exemptions, site)
  if (exempt !== 'no') return exempt === 'unknown' ? 'pilot_verification_failed' : 'pilot_exempt'
  if (!auto) return pilot
  const { products, cloud_id, start, source } = JSON.parse(auto)
  const startMs = typeof start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(start) ? Date.parse(start) : NaN
  if (cloud_id !== fit.cloudId || source !== 'first-touch' || !Array.isArray(products)
    || !products.includes('lite') || !Number.isFinite(startMs)) return 'pilot_first_touch_ineligible'
  return Date.now() - startMs >= 3 * DAY_MS ? pilot : 'pilot_waiting_period'
}

export function liteMember(fit: ForgeRequestContext | undefined): fit is ForgeRequestContext & {
  accountId: string; cloudId: string; forgeAppId: string
} {
  return fit?.forgeAppId === LITE_APP_ID && fit.invocationSource === 'frontend' && !!fit.cloudId && !!fit.accountId
}
