import { describe, expect, it } from 'vitest'
import { licenseNoticeOccurrence, licenseNoticeShownOfDay } from './noticeOccurrence'
import { LICENSE_NOTICE_REPEAT_SAMPLE_RATE } from '@/utils/analytics/eventSampling'

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  }
}

const NOV_16 = () => Date.parse('2026-11-16T02:00:00Z')
const NOV_17 = () => Date.parse('2026-11-17T00:00:01Z')
const scope = { clientDomain: 'example', macroKey: 'cc-1', surface: 'viewer' as const }
const keep = () => 0
const drop = () => 0.5

// 2026-11-16: one enforced Lite site sent 15,440 license_notice_shown and
// 15,710 license_notice_evaluated over only 4,905 user x macro keys. The first
// notice per browser x macro x UTC day is the evidence that a viewer saw it;
// repeats are sampled like macro_viewed repeats.
describe('licenseNoticeOccurrence', () => {
  it('always sends the first notice of a macro today, marked first', () => {
    expect(licenseNoticeOccurrence('shown', scope, { storage: memoryStorage(), clock: NOV_16, random: drop }))
      .toEqual({ view_of_day: 'first' })
  })

  it('drops a repeat outside the sample', () => {
    const storage = memoryStorage()
    licenseNoticeOccurrence('shown', scope, { storage, clock: NOV_16, random: drop })
    expect(licenseNoticeOccurrence('shown', scope, { storage, clock: NOV_16, random: drop })).toBeNull()
  })

  it('sends a sampled repeat with its sample_rate', () => {
    const storage = memoryStorage()
    licenseNoticeOccurrence('shown', scope, { storage, clock: NOV_16, random: drop })
    expect(licenseNoticeOccurrence('shown', scope, { storage, clock: NOV_16, random: keep }))
      .toEqual({ view_of_day: 'repeat', sample_rate: LICENSE_NOTICE_REPEAT_SAMPLE_RATE })
  })

  it('counts shown and evaluated separately, and starts over the next UTC day', () => {
    const storage = memoryStorage()
    licenseNoticeOccurrence('shown', scope, { storage, clock: NOV_16, random: drop })
    expect(licenseNoticeOccurrence('evaluated', scope, { storage, clock: NOV_16, random: drop }))
      .toEqual({ view_of_day: 'first' })
    expect(licenseNoticeOccurrence('shown', scope, { storage, clock: NOV_17, random: drop }))
      .toEqual({ view_of_day: 'first' })
  })

  it('does not share its record with macro_viewed', () => {
    const storage = memoryStorage()
    licenseNoticeOccurrence('shown', scope, { storage, clock: NOV_16, random: drop })
    expect(storage.getItem('zenuml.macroViewedToday:example')).toBeNull()
  })

  it('sends at full rate, unmarked, when it cannot tell first from repeat', () => {
    expect(licenseNoticeOccurrence('shown', { ...scope, macroKey: null }, { storage: memoryStorage(), clock: NOV_16, random: drop }))
      .toEqual({})
    expect(licenseNoticeOccurrence('shown', scope, { storage: null, clock: NOV_16, random: drop })).toEqual({})
  })
})

// 2026-12-01..03: license_notice_shown was ~4,050 events a day, 97% from one
// enforced Lite site, over only ~250 user x day pairs: a reader sees the notice
// on every diagram they open. The question it answers is "did this person see
// the notice on this site today", so it is sent once per user x site x UTC day.
describe('licenseNoticeShownOfDay', () => {
  const user = { clientDomain: 'example', accountId: 'acc-1' }

  it('sends the first notice of the day for a user on a site', () => {
    expect(licenseNoticeShownOfDay(user, { storage: memoryStorage(), clock: NOV_16 }))
      .toEqual({ view_of_day: 'first' })
  })

  it('sends no event for a second notice for the same user and site on the same day', () => {
    const storage = memoryStorage()
    licenseNoticeShownOfDay(user, { storage, clock: NOV_16 })
    expect(licenseNoticeShownOfDay(user, { storage, clock: NOV_16 })).toBeNull()
  })

  it('sends again on a new UTC day', () => {
    const storage = memoryStorage()
    licenseNoticeShownOfDay(user, { storage, clock: NOV_16 })
    expect(licenseNoticeShownOfDay(user, { storage, clock: NOV_17 })).toEqual({ view_of_day: 'first' })
  })

  it('uses the UTC calendar day, not local time: 23:59:59Z and 00:00:00Z are two days', () => {
    const storage = memoryStorage()
    const lastSecond = () => Date.parse('2026-11-16T23:59:59Z')
    const firstSecond = () => Date.parse('2026-11-17T00:00:00Z')
    expect(licenseNoticeShownOfDay(user, { storage, clock: NOV_16 })).toEqual({ view_of_day: 'first' })
    expect(licenseNoticeShownOfDay(user, { storage, clock: lastSecond })).toBeNull()
    expect(licenseNoticeShownOfDay(user, { storage, clock: firstSecond })).toEqual({ view_of_day: 'first' })
  })

  it('sends again on another site', () => {
    const storage = memoryStorage()
    licenseNoticeShownOfDay(user, { storage, clock: NOV_16 })
    expect(licenseNoticeShownOfDay({ ...user, clientDomain: 'other' }, { storage, clock: NOV_16 }))
      .toEqual({ view_of_day: 'first' })
  })

  it('sends again for another user in the same browser', () => {
    const storage = memoryStorage()
    licenseNoticeShownOfDay(user, { storage, clock: NOV_16 })
    expect(licenseNoticeShownOfDay({ ...user, accountId: 'acc-2' }, { storage, clock: NOV_16 }))
      .toEqual({ view_of_day: 'first' })
  })

  it('sends at full rate, unmarked, when the browser cannot remember', () => {
    expect(licenseNoticeShownOfDay(user, { storage: null, clock: NOV_16 })).toEqual({})
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => {} }
    expect(licenseNoticeShownOfDay(user, { storage: broken, clock: NOV_16 })).toEqual({})
  })
})
