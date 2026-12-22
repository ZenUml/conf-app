import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { trackAnalyticsEventBeforeUnload } from '@/utils/analytics/trackAnalyticsEvent'
import { welcomeSkipTelemetry } from './skipTelemetry'

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEventBeforeUnload: vi.fn() }))
const identity = { cloudId: 'site', accountId: 'viewer' }
const pilot = { arm: 'welcome', experiment: 'lite-welcome-v1', expires_at: '2099-01-01T00:00:00Z' } as const
const attemptKey = 'zenuml.liteWelcome.v1:attempted:site:viewer'
const track = vi.mocked(trackAnalyticsEventBeforeUnload)
beforeEach(() => {
  track.mockReset().mockResolvedValue(undefined)
  localStorage.clear()
})
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

it('is silent without an active proof for the same account and never changes the admission marker', () => {
  localStorage.setItem(attemptKey, 'attempt')
  const t = welcomeSkipTelemetry(identity, 'page_banner')
  expect(t.report('banner_team_share')).toBe(false)
  expect(track).not.toHaveBeenCalled()
  t.remember(pilot)
  expect(welcomeSkipTelemetry({ ...identity, accountId: 'other' }, 'page_banner').report('banner_team_share')).toBe(false)
  expect(track).not.toHaveBeenCalled()
  t.report('banner_team_share')
  welcomeSkipTelemetry(identity, 'welcome_dialog').report('banner_team_share')
  t.remember(pilot)
  t.report('banner_team_share')
  expect(track).toHaveBeenCalledExactlyOnceWith('welcome_skipped', {
    feature_area: 'lite_welcome', surface: 'page_banner', welcome_experiment: 'lite-welcome-v1',
    welcome_arm: 'welcome', cloud_id: 'site', user_account_id: 'viewer', reason: 'banner_team_share',
  })
  expect(localStorage.getItem(attemptKey)).toBe('attempt')
})

it('allows distinct reasons, expires proof after 24 hours, and recognizes a confirmed control arm', () => {
  vi.useFakeTimers()
  const t = welcomeSkipTelemetry(identity, 'page_banner')
  t.remember({ ...pilot, arm: 'control' })
  t.report('pilot_control')
  t.report('targeted_survey_failed')
  expect(track).toHaveBeenCalledTimes(2)
  expect(track.mock.calls[0][1].welcome_arm).toBe('control')
  vi.advanceTimersByTime(24 * 60 * 60 * 1000)
  t.report('title_draft_priority')
  expect(track).toHaveBeenCalledTimes(2)
  t.remember(pilot)
  t.forget()
  t.report('title_draft_priority')
  expect(track).toHaveBeenCalledTimes(2)
})

it('does not await telemetry and fails closed on storage and analytics errors', () => {
  const t = welcomeSkipTelemetry(identity, 'page_banner')
  t.remember(pilot)
  track.mockRejectedValueOnce(new Error('offline'))
  expect(t.report('creator_failed')).toBe(false)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
  expect(t.report('claim_failed')).toBe(false)
  expect(track).toHaveBeenCalledTimes(1)
})
