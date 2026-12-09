import { describe, expect, it } from 'vitest'

import { unplacedBannerMarkerKey, unplacedMarkerKey } from '@/utils/byline/unplacedMarker'
import { userCohortsMarkerKey } from '@/utils/cohorts/userCohorts'
import { continueAttemptsKey } from '@/utils/paywall/continueAttempts'
import { impressionMarkerKey, macroActivityMarkerKey, targetingMarkerKey } from '@/utils/paywall/warningBanner'
import { dismissMarkerKey } from '@/utils/stalenessHint/core'

// Keys already sit in users' browsers. A changed byte orphans a marker:
// a dismissed banner shows again, a counter resets (#862).
describe('marker key strings stay byte-identical', () => {
  const site = { clientDomain: 'a b/c', spaceKey: 'SP~1', pageId: '42', userAccountId: '' }

  it.each([
    ['unplacedMarkerKey', () => unplacedMarkerKey(site), 'bylineUnplaced:a%20b%2Fc:42'],
    ['unplacedBannerMarkerKey', () => unplacedBannerMarkerKey(site), 'bylineUnplacedBanner:a%20b%2Fc:42'],
    ['userCohortsMarkerKey', () => userCohortsMarkerKey('a b/c'), 'userCohorts:a%20b%2Fc'],
    ['userCohortsMarkerKey empty', () => userCohortsMarkerKey(''), 'userCohorts:unknown'],
    ['continueAttemptsKey', () => continueAttemptsKey(site), 'paywallContinueAttempts:a%20b%2Fc:SP~1:unknown'],
    ['targetingMarkerKey', () => targetingMarkerKey(site), 'paywallWarning:a%20b%2Fc:SP~1'],
    ['impressionMarkerKey', () => impressionMarkerKey(site), 'paywallBanner:a%20b%2Fc:SP~1'],
    ['macroActivityMarkerKey', () => macroActivityMarkerKey(site), 'paywallActivity:a%20b%2Fc:SP~1'],
    ['dismissMarkerKey', () => dismissMarkerKey('cc:9', 'a b/c'), 'stalenessHint:a%20b%2Fc:cc%3A9'],
  ])('%s', (_name, build, expected) => {
    expect(build()).toBe(expected)
  })
})
