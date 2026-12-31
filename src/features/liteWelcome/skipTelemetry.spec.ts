import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { welcomeSkipTelemetry } from './skipTelemetry'

const identity = { cloudId: 'site', accountId: 'viewer' }
const pilot = { arm: 'welcome', experiment: 'lite-welcome-v1', expires_at: '2099-01-01T00:00:00Z' } as const
const beacon = vi.fn()
const sentKey = 'zenuml.liteWelcome.skip:v1:site:viewer'
const pendingKey = 'zenuml.liteWelcome.skip-pending:v1:site:viewer'
const dayMs = 24 * 60 * 60 * 1000
const pendingReasons = [
  'banner_paywall', 'banner_paywall_admin', 'banner_team_share', 'banner_csat', 'banner_unplaced',
  'banner_insert_hint', 'banner_whats_new', 'banner_route_failed', 'banner_route_empty', 'csat_reply_priority',
  'targeted_survey_priority', 'targeted_survey_timeout',
] as const
const attemptKey = 'zenuml.liteWelcome.v1:attempted:site:viewer'

beforeEach(() => {
  vi.stubEnv('PRODUCT_TYPE', 'lite')
  vi.stubEnv('VITE_MIXPANEL_TOKEN', 'fixture-token')
  vi.stubGlobal('navigator', { sendBeacon: beacon })
  vi.useFakeTimers()
  localStorage.clear()
  beacon.mockReset().mockReturnValue(true)
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks() })

const create = () => welcomeSkipTelemetry(identity, 'page_banner')
const payload = () => beacon.mock.calls.flatMap(([, form]) => JSON.parse(new URLSearchParams(form).get('data')!))

it.each([
  'banner_paywall', 'banner_paywall_admin', 'banner_team_share', 'banner_csat', 'banner_unplaced',
  'banner_insert_hint', 'banner_whats_new', 'banner_route_failed', 'banner_route_empty', 'csat_reply_priority',
  'targeted_survey_priority', 'targeted_survey_timeout', 'targeted_survey_failed', 'pilot_response_invalid',
  'targeted_survey_terminal', 'targeted_survey_property_present', 'targeted_survey_property_timeout',
  'targeted_survey_property_failed',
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

it('keeps the pending reads on a stored late report', () => {
  create().report('pilot_verification_timeout', ['exemptions', 'full_status'])
  const next = create()
  next.remember(pilot)
  next.flush()
  expect(payload()[0].properties).toMatchObject({
    reason: 'pilot_verification_timeout', welcome_pending_reads: ['exemptions', 'full_status'], welcome_skip_backfilled: true,
  })
})

it('keeps the Full status duration of the visit that observed the reason', () => {
  const first = create()
  first.remember(pilot, 1500)
  beacon.mockReturnValueOnce(false)
  first.report('pilot_full_installed')
  const next = create()
  next.remember(pilot, 20)
  next.flush()
  expect(payload().map(row => row.properties.welcome_full_status_ms)).toEqual([1500, 1500])
})

it('records the second reads of the lookup and the claim', () => {
  const telemetry = create()
  telemetry.remember(pilot, 600, ['full_status:second'])
  telemetry.report('claim_failed', undefined, ['claim_full_status:none'])
  expect(payload()[0].properties.welcome_read_retries).toEqual(['full_status:second', 'claim_full_status:none'])
})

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

it('reuses the persisted insert ID if marking a queued submission as sent fails', () => {
  const set = Storage.prototype.setItem
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (key === sentKey) throw new Error('sent marker blocked')
    set.call(this, key, value)
  })
  const first = create()
  first.remember(pilot)
  first.report('creator_failed')
  const [submitted] = payload()
  expect(submitted.properties.$insert_id).toEqual(expect.any(String))
  vi.advanceTimersByTime(dayMs)

  const next = create()
  next.remember(pilot)
  next.report('creator_failed')
  expect(payload().map(row => [row.properties.$insert_id, row.properties.time])).toEqual([
    [submitted.properties.$insert_id, submitted.properties.time],
    [submitted.properties.$insert_id, submitted.properties.time],
  ])
})

it('does not submit a current event if its insert ID cannot be persisted', () => {
  const set = Storage.prototype.setItem
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (key === pendingKey) throw new Error('pending write blocked')
    set.call(this, key, value)
  })
  const verified = create()
  verified.remember(pilot)
  verified.report('creator_failed')
  expect(beacon).not.toHaveBeenCalled()
})

it('submits all 12 retained reasons plus the current reason after confirmation', () => {
  const cold = create()
  for (const reason of pendingReasons) cold.report(reason)
  const verified = create()
  verified.remember(pilot)
  verified.report('creator_failed')
  expect(payload().map(row => [row.properties.reason, row.properties.welcome_skip_backfilled])).toEqual([
    ...pendingReasons.map(reason => [reason, true]),
    ['creator_failed', false],
  ])
})

it('keeps all 12 older reasons if confirmation cannot submit their full queue', () => {
  const cold = create()
  for (const reason of pendingReasons) cold.report(reason)
  beacon.mockReturnValueOnce(false)
  const verified = create()
  verified.remember(pilot)
  verified.report('creator_failed')
  expect(JSON.parse(localStorage.getItem(pendingKey)!)).toMatchObject(pendingReasons.map(reason => ({ reason })))
})

it('keeps observations for 14 days and expires them at the boundary', () => {
  create().report('targeted_survey_failed')
  vi.advanceTimersByTime(dayMs)
  const recent = Date.now()
  create().report('targeted_survey_timeout')
  vi.advanceTimersByTime(13 * dayMs)
  const verified = create()
  verified.remember({ ...pilot, arm: 'control' })
  verified.flush()
  expect(payload()).toMatchObject([{ properties: {
    reason: 'targeted_survey_timeout', time: Math.floor(Date.now() / 1000), welcome_skip_backfilled: true,
    welcome_skip_occurred_at_ms: recent, welcome_arm: 'control',
  } }])
})

it('keeps the newest 12 reasons while confirmation is unavailable', () => {
  const cold = create()
  for (const reason of pendingReasons) cold.report(reason)
  cold.report('targeted_survey_failed')
  expect(beacon).not.toHaveBeenCalled()
  const next = create()
  next.remember(pilot)
  next.flush()
  expect(payload().map(row => row.properties.reason)).toEqual([
    ...pendingReasons.slice(1), 'targeted_survey_failed',
  ])
})

it('clears the queue when known pilot proof expires', () => {
  const cold = create()
  cold.report('targeted_survey_failed')
  const next = create()
  next.remember({ ...pilot, expires_at: new Date(Date.now() + 1000).toISOString() })
  vi.advanceTimersByTime(1000)
  next.flush()
  expect(beacon).not.toHaveBeenCalled()
  expect(localStorage.getItem(pendingKey)).toBeNull()
})

it.each(['STAGING', 'DEVELOPMENT'])('sends no beacon from a %s build', environmentType => {
  const telemetry = welcomeSkipTelemetry({ ...identity, environmentType }, 'page_banner')
  telemetry.remember(pilot)
  telemetry.report('creator_failed')
  expect(beacon).not.toHaveBeenCalled()
})
