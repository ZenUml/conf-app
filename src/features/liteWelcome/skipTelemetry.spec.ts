import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { welcomeSkipTelemetry } from './skipTelemetry'

const identity = { cloudId: 'site', accountId: 'viewer' }
const pilot = { arm: 'welcome', experiment: 'lite-welcome-v1', expires_at: '2099-01-01T00:00:00Z' } as const
const beacon = vi.fn()
const attemptKey = 'zenuml.liteWelcome.v1:attempted:site:viewer'

beforeEach(() => {
  vi.stubEnv('PRODUCT_TYPE', 'lite')
  vi.stubEnv('VITE_MIXPANEL_TOKEN', 'fixture-token')
  vi.stubGlobal('navigator', { sendBeacon: beacon })
  vi.useFakeTimers()
  localStorage.clear()
  beacon.mockReset().mockReturnValue(true)
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers() })

const create = () => welcomeSkipTelemetry(identity, 'page_banner')
const payload = () => beacon.mock.calls.flatMap(([, form]) => JSON.parse(new URLSearchParams(form).get('data')!))

it.each([
  'banner_paywall', 'banner_paywall_admin', 'banner_team_share', 'banner_csat', 'banner_unplaced',
  'banner_insert_hint', 'banner_whats_new', 'banner_route_failed', 'banner_route_empty', 'csat_reply_priority',
  'targeted_survey_priority', 'targeted_survey_timeout', 'targeted_survey_failed', 'pilot_response_invalid',
  'pilot_assignment_timeout', 'pilot_assignment_failed',
] as const)(
  'buffers cold %s and backfills it only after a new visit confirms the pilot', reason => {
    localStorage.setItem(attemptKey, 'attempt')
    const occurredAt = Date.now()
    create().report(reason)
    expect(beacon).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    const next = create()
    next.remember(pilot)
    next.flush()
    expect(payload()).toEqual([{
      event: 'welcome_skipped', properties: expect.objectContaining({
        reason, welcome_skip_backfilled: true, welcome_skip_occurred_at_ms: occurredAt,
        user_account_id: 'viewer', cloud_id: 'site',
      }),
    }])
    next.report(reason)
    expect(beacon).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(attemptKey)).toBe('attempt')
  },
)

it('keeps a nonpilot site silent and clears an unconfirmed visit before a later opt-in', () => {
  create().report('targeted_survey_failed')
  const notAssigned = create()
  notAssigned.forget()
  notAssigned.report('pilot_unassigned')
  const next = create()
  next.remember(pilot)
  next.flush()
  expect(beacon).not.toHaveBeenCalled()
})

it.each(['rejection', 'exception'])('retries a beacon %s on a later confirmed visit', failure => {
  if (failure === 'rejection') beacon.mockReturnValueOnce(false)
  else beacon.mockImplementationOnce(() => { throw new Error('blocked') })
  const first = create()
  first.remember(pilot)
  first.report('creator_failed')
  expect(beacon).toHaveBeenCalledTimes(1)
  const next = create()
  next.remember(pilot)
  next.flush()
  expect(beacon).toHaveBeenCalledTimes(2)
  expect(payload().map(e => e.properties.welcome_skip_backfilled)).toEqual([false, true])
})

it('drops expired observations and caps the most recent pending reasons', () => {
  const cold = create()
  cold.report('context_unavailable')
  vi.advanceTimersByTime(24 * 60 * 60 * 1000)
  for (const reason of [
    'banner_paywall', 'banner_paywall_admin', 'banner_team_share', 'banner_csat', 'banner_unplaced',
    'banner_insert_hint', 'banner_whats_new', 'banner_route_failed', 'banner_route_empty', 'csat_reply_priority',
    'targeted_survey_priority', 'targeted_survey_timeout', 'targeted_survey_failed',
  ] as const) cold.report(reason)
  expect(beacon).not.toHaveBeenCalled()
  const next = create()
  next.remember(pilot)
  next.flush()
  expect(payload().map(event => event.properties.reason)).toHaveLength(12)
  expect(payload().map(event => event.properties.reason)).not.toContain('context_unavailable')
  expect(payload().map(event => event.properties.reason)).not.toContain('banner_paywall')
})
