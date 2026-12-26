import { describe, it, expect, beforeEach, vi } from 'vitest'
import { decidePageBanner, resolvePageBanner, handlePageBannerRoute, maybeHandleCsatReply, maybeHandleTargetedSurvey } from './pageBanner'
import globals from '@/model/globals'
import { callRemote } from '@/utils/requestUtil'
import { shouldShowPaywallBanner, deriveWarningBannerIdentity } from '@/utils/paywall/warningBanner'
import { isCurrentUserSpaceAdmin } from '@/utils/paywall/spaceAdminProbe'
import { isCsatPendingFresh, isCsatSuppressed } from '@/utils/csat'

const IDENTITY = { clientDomain: 'example-tenant', spaceKey: 'ENG' }

vi.mock('@/utils/paywall/warningBanner', () => ({
  shouldShowPaywallBanner: vi.fn(),
  deriveWarningBannerIdentity: vi.fn(),
}))
vi.mock('@/utils/paywall/spaceAdminProbe', () => ({ isCurrentUserSpaceAdmin: vi.fn() }))
vi.mock('@/utils/csat', () => ({ isCsatPendingFresh: vi.fn(), isCsatSuppressed: vi.fn() }))
vi.mock('@/utils/byline/unplacedMarker', () => ({
  deriveUnplacedIdentity: vi.fn(),
  isUnplacedBannerCandidate: vi.fn(),
}))
vi.mock('@/model/globals', () => ({
  default: { apWrapper: { initializeContext: vi.fn().mockResolvedValue(undefined) } },
}))
vi.mock('@/components/UpgradePrompt/PaywallWarningBanner.vue', () => ({ default: { name: 'PaywallBanner' } }))
vi.mock('@/components/CSAT/CsatBanner.vue', () => ({ default: { name: 'CsatBanner' } }))
vi.mock('@/model/globals/forgeGlobal', () => ({ default: { forgeContext: { accountId: 'viewer', cloudId: 'site' } } }))
vi.mock('@/utils/requestUtil', () => ({ callRemote: vi.fn() }))
vi.mock('@/components/Byline/UnplacedDiagramsBanner.vue', () => ({ default: { name: 'UnplacedBanner' } }))
vi.mock('@/components/WhatsNew/WhatsNewBanner.vue', () => ({ default: { name: 'WhatsNewBanner' } }))
vi.mock('@/utils/whatsNew/state', () => ({ whatsNewCandidate: vi.fn() }))
vi.mock('@/utils/insertHint', () => ({ isInsertHintPendingNow: vi.fn() }))
vi.mock('@/components/InsertHint/InsertHintPageBanner.vue', () => ({ default: { name: 'InsertHintPageBanner' } }))
const viewClose = vi.fn()
vi.mock('@forge/bridge', () => ({ view: { close: () => viewClose() } }))
vi.mock('@/components/TargetedSurvey/TargetedSurveyBanner.vue', () => ({ default: { name: 'TargetedSurveyBanner' } }))
vi.mock('@/features/targetedSurvey/survey', () => ({ loadTargetedSurvey: vi.fn() }))

// Capture the root props handed to createApp — that is how the audience reaches
// the component, and a silent drop would be invisible in a render assertion.
const mountSpy = vi.fn()
let createdWith: unknown
vi.mock('vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue')>()),
  createApp: (_c: unknown, props: unknown) => {
    createdWith = props
    return { mount: mountSpy }
  },
}))

const paywall = vi.mocked(shouldShowPaywallBanner)
const csat = vi.mocked(isCsatPendingFresh)
const csatSuppressed = vi.mocked(isCsatSuppressed)
const identity = vi.mocked(deriveWarningBannerIdentity)
const isAdmin = vi.mocked(isCurrentUserSpaceAdmin)
const unplacedMarker = await import('@/utils/byline/unplacedMarker')
const unplaced = vi.mocked(unplacedMarker.isUnplacedBannerCandidate)
const unplacedIdentity = vi.mocked(unplacedMarker.deriveUnplacedIdentity)
const UNPLACED_IDENTITY = { clientDomain: 'example-tenant', pageId: 'page-1' }
const whatsNew = vi.mocked((await import('@/utils/whatsNew/state')).whatsNewCandidate)
const insertHint = vi.mocked((await import('@/utils/insertHint')).isInsertHintPendingNow)
const RELEASE = {
  id: '2026-10',
  publishedAt: '2026-10-01',
  headline: 'Two new things',
  items: [{ id: 'a', title: 'A', body: 'Body A' }],
}
const loadSurvey = vi.mocked((await import('@/features/targetedSurvey/survey')).loadTargetedSurvey)

// The mocks keep their return values across tests, and the suite runs in random
// order: put "What's new" back to "nothing to show" before every test.
beforeEach(() => {
  whatsNew.mockReturnValue(null)
  insertHint.mockReturnValue(false)
})

describe('return CSAT banner', () => {
  const remote = vi.mocked(callRemote);
  const initialize = vi.mocked(globals.apWrapper.initializeContext);
  const candidate = { reference: 'CSF-0123456789AB', product: 'lite', replyId: 2, preview: 'We fixed it.' };

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    mountSpy.mockReset();
    initialize.mockReset().mockResolvedValue(undefined);
    remote.mockReset().mockResolvedValue({ pending: false });
  });

  it('mounts the claimed reply ahead of the rating with only GET and PUT', async () => {
    remote.mockResolvedValueOnce({ pending: true }).mockResolvedValueOnce({ followup: candidate });

    expect(await maybeHandleCsatReply('csat')).toBe(true);
    expect(createdWith).toEqual({ replyNotice: candidate });
    expect(mountSpy).toHaveBeenCalledOnce();
    expect(remote.mock.calls.map(([, method]) => method)).toEqual(['GET', 'PUT']);
  });

  it('does not consume the return prompt ahead of a higher-priority banner', async () => {
    expect(await maybeHandleCsatReply('team-share')).toBe(false);
    expect(remote).not.toHaveBeenCalled();
  });

  it('leaves the slot available when there is no return prompt', async () => {
    expect(await maybeHandleCsatReply('none')).toBe(false);
    expect(mountSpy).not.toHaveBeenCalled();
  });

  it('leaves the slot available at the deadline when the claim request hangs', async () => {
    vi.useFakeTimers();
    try {
      let finishPut!: (response: unknown) => void;
      const put = new Promise(resolve => { finishPut = resolve; });
      remote.mockResolvedValueOnce({ pending: true }).mockReturnValueOnce(put);
      const claim = maybeHandleCsatReply('csat');
      await vi.advanceTimersByTimeAsync(1500);
      expect(remote).toHaveBeenCalledWith('/api/csat-followup', 'PUT', {});
      const stillWaiting = Symbol('claim still pending');
      expect(await Promise.race([claim, Promise.resolve(stillWaiting)])).toBe(false);
      finishPut({ followup: candidate });
      await vi.advanceTimersByTimeAsync(0);
      expect(mountSpy).not.toHaveBeenCalled();
      expect(remote).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets the server reject a reply resolved while the banner initializes', async () => {
    let resolved = false;
    initialize.mockImplementationOnce(async () => { resolved = true; });
    remote.mockImplementation(async (_url, method) =>
      method === 'GET' ? { pending: true } : { followup: resolved ? null : candidate });
    expect(await maybeHandleCsatReply('csat')).toBe(false);
    expect(mountSpy).not.toHaveBeenCalled();
  });

  it('skips mounting the claimed reply when navigation removes the banner container', async () => {
    remote.mockResolvedValueOnce({ pending: true }).mockImplementationOnce(async () => {
      document.getElementById('app')?.remove();
      return { followup: candidate };
    });
    expect(await maybeHandleCsatReply('csat')).toBe(false);
    expect(mountSpy).not.toHaveBeenCalled();
    expect(remote).toHaveBeenCalledTimes(2);
  });
});

describe('decidePageBanner — insert hint', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    identity.mockReturnValue(IDENTITY)
    paywall.mockReturnValue(false)
    csat.mockReturnValue(false)
    csatSuppressed.mockReturnValue(false)
    isAdmin.mockReturnValue(false)
    unplaced.mockReturnValue(false)
    unplacedIdentity.mockReturnValue(UNPLACED_IDENTITY)
    whatsNew.mockReturnValue(null)
    insertHint.mockReturnValue(false)
  })

  it('is chosen when it is the only banner pending', () => {
    insertHint.mockReturnValue(true)
    expect(decidePageBanner()).toBe('insert-hint')
  })

  it('sits after the unplaced notice', () => {
    insertHint.mockReturnValue(true)
    unplaced.mockReturnValue(true)
    expect(decidePageBanner()).toBe('unplaced')
  })

  it('outranks What\'s new', () => {
    insertHint.mockReturnValue(true)
    whatsNew.mockReturnValue(RELEASE as never)
    expect(decidePageBanner()).toBe('insert-hint')
  })

  it('yields to the paywall and CSAT', () => {
    insertHint.mockReturnValue(true)
    paywall.mockReturnValue(true)
    expect(decidePageBanner()).toBe('paywall')
    paywall.mockReturnValue(false)
    csat.mockReturnValue(true)
    expect(decidePageBanner()).toBe('csat')
  })

  it('mounts its host component', async () => {
    document.body.innerHTML = '<div id="app"></div>'
    createdWith = undefined
    expect(await handlePageBannerRoute('insert-hint')).toBe('insert-hint')
    expect(mountSpy).toHaveBeenCalled()
  })
})

describe('decidePageBanner — central priority for page-banner slots', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    identity.mockReturnValue(IDENTITY)
    csatSuppressed.mockReturnValue(false)
    isAdmin.mockReturnValue(false)
    unplaced.mockReturnValue(false)
    unplacedIdentity.mockReturnValue(UNPLACED_IDENTITY)
  })

  it('chooses paywall when the paywall warning is eligible', () => {
    paywall.mockReturnValue(true)
    csat.mockReturnValue(false)
    expect(decidePageBanner()).toBe('paywall')
  })

  it('paywall outranks CSAT when BOTH are eligible (no stacking, no defer needed)', () => {
    paywall.mockReturnValue(true)
    csat.mockReturnValue(true)
    expect(decidePageBanner()).toBe('paywall')
    // CSAT is never even consulted once paywall wins.
    expect(csat).not.toHaveBeenCalled()
  })

  it('falls back to CSAT when paywall is not eligible but a fresh CSAT trigger exists', () => {
    paywall.mockReturnValue(false)
    csat.mockReturnValue(true)
    expect(decidePageBanner()).toBe('csat')
  })

  it('chooses none when neither is eligible', () => {
    paywall.mockReturnValue(false)
    csat.mockReturnValue(false)
    expect(decidePageBanner()).toBe('none')
  })

  it('does not spend the slot on a CSAT trigger the user has suppressed', () => {
    // Handing the slot to CsatBanner here wastes it: the component re-reads the
    // same suppression record on mount and closes itself, so the unplaced
    // notice that WOULD have shown never gets its turn.
    paywall.mockReturnValue(false)
    csat.mockReturnValue(true)
    csatSuppressed.mockReturnValue(true)
    unplaced.mockReturnValue(true)
    expect(decidePageBanner()).toBe('unplaced')
  })

  it('threads `now` to both predicates', () => {
    paywall.mockReturnValue(false)
    csat.mockReturnValue(false)
    decidePageBanner(1234)
    expect(paywall).toHaveBeenCalledWith(1234, IDENTITY, false)
    expect(csat).toHaveBeenCalledWith(1234)
  })

  // Phase 5b: without this the admin verdict is resolved but never reaches the
  // gate, and the banner silently stays author-only.
  it('threads the space-admin verdict to the paywall gate', () => {
    paywall.mockImplementation((_now, _id, asAdmin) => asAdmin === true)
    csat.mockReturnValue(false)
    isAdmin.mockReturnValue(true)
    expect(decidePageBanner(1234)).toBe('paywall-admin')
    expect(paywall).toHaveBeenCalledWith(1234, IDENTITY, true)
  })

  // The author gate remains the first route even when the user is also an admin.
  it('reports plain paywall — not paywall-admin — when the author gate already passes', () => {
    paywall.mockReturnValue(true)
    csat.mockReturnValue(false)
    isAdmin.mockReturnValue(true)
    expect(decidePageBanner()).toBe('paywall')
  })

  it('does not consult the admin verdict at all when the author gate passes', () => {
    paywall.mockReturnValue(true)
    csat.mockReturnValue(false)
    decidePageBanner()
    expect(isAdmin).not.toHaveBeenCalled()
  })

  it('chooses none when the user is an admin but the space is not over the limit', () => {
    paywall.mockReturnValue(false)
    csat.mockReturnValue(false)
    isAdmin.mockReturnValue(true)
    expect(decidePageBanner()).toBe('none')
  })

  it('falls through to the unplaced-diagram notice when nothing else is eligible', () => {
    paywall.mockReturnValue(false)
    csat.mockReturnValue(false)
    unplaced.mockReturnValue(true)
    expect(decidePageBanner(1234)).toBe('unplaced')
    expect(unplaced).toHaveBeenCalledWith(UNPLACED_IDENTITY, 1234)
  })

  it('keeps the unplaced notice BELOW the paywall warning and CSAT', () => {
    // It is the only one of the three that keeps: the diagram is still saved
    // and still unplaced tomorrow, and the banner re-arms itself. A CSAT
    // trigger's window closes, and a paywall block is happening right now.
    paywall.mockReturnValue(false)
    csat.mockReturnValue(true)
    unplaced.mockReturnValue(true)
    expect(decidePageBanner()).toBe('csat')

    paywall.mockReturnValue(true)
    expect(decidePageBanner()).toBe('paywall')
  })

  it('never even reads the marker while a higher banner is eligible', () => {
    paywall.mockReturnValue(true)
    expect(decidePageBanner()).toBe('paywall')
    expect(unplaced).not.toHaveBeenCalled()
  })
})

describe('page-banner targeted survey fallback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    document.body.innerHTML = '<div id="app"></div>'
    identity.mockReturnValue(IDENTITY)
    isAdmin.mockReturnValue(false)
    paywall.mockReturnValue(false)
    csat.mockReturnValue(false)
    unplaced.mockReturnValue(false)
    unplacedIdentity.mockReturnValue(UNPLACED_IDENTITY)
    loadSurvey.mockResolvedValue({ survey: {
      uuid: '71861d63-dc0b-4a75-8a04-724711577d70', revision: 1,
      expiresAt: '2099-01-01T00:00:00.000Z', title: 'Help us improve ZenUML',
      question: 'What could we improve?', options: [{ id: 'editing', label: 'Editing diagrams' }],
    }, terminalKey: 'synthetic-key' })
  })

  it.each(['lite', 'full'])('mounts the fallback in %s after existing banners decline', async (product) => {
    expect(decidePageBanner()).toBe('none')
    vi.stubEnv('PRODUCT_TYPE', product)
    const report = vi.fn(() => false as const)
    expect(await maybeHandleTargetedSurvey(undefined, report)).toBe('survey')
    vi.unstubAllEnvs()
    expect(report).toHaveBeenCalledExactlyOnceWith('targeted_survey_priority')
    expect(report.mock.invocationCallOrder[0]).toBeGreaterThan(mountSpy.mock.invocationCallOrder[0])
    expect(loadSurvey).toHaveBeenCalledOnce()
    expect(mountSpy).toHaveBeenCalledOnce()
    expect(createdWith).toMatchObject({ terminalKey: 'synthetic-key' })
  })

  it('reports a rejected survey mount before closing the existing slot', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'lite')
    try {
      const report = vi.fn(() => false as const)
      mountSpy.mockImplementationOnce(() => { throw new Error('mount failed') })
      expect(await maybeHandleTargetedSurvey(undefined, report)).toBe('survey')
      expect(report).toHaveBeenCalledExactlyOnceWith('banner_route_failed')
      expect(report.mock.invocationCallOrder[0]).toBeLessThan(viewClose.mock.invocationCallOrder[0])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('never loads it in Diagramly', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'diagramly')
    expect(await maybeHandleTargetedSurvey()).toBeUndefined()
    vi.unstubAllEnvs()
    expect(loadSurvey).not.toHaveBeenCalled()
  })
})

describe('handlePageBannerRoute — paywall audiences', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    createdWith = undefined
    document.body.innerHTML = '<div id="app"></div>'
    csat.mockReturnValue(false)
    unplaced.mockReturnValue(false)
    unplacedIdentity.mockReturnValue(UNPLACED_IDENTITY)
  })

  it('mounts the admin banner with the space-admin audience', async () => {
    await expect(handlePageBannerRoute('paywall-admin')).resolves.toBe('paywall-admin')
    expect(mountSpy).toHaveBeenCalledOnce()
    // The audience is handed to the component, never re-derived inside it.
    expect(createdWith).toEqual({ isSpaceAdmin: true })
  })

  it('mounts the author banner without space-admin props', async () => {
    await expect(handlePageBannerRoute('paywall')).resolves.toBe('paywall')
    expect(createdWith).toEqual({ confirmedSpaceKey: undefined })
  })

  it('tells the unplaced banner which store admitted it', async () => {
    // Re-deriving this inside the component would cost a property read on the
    // one path that has no property.
    await expect(handlePageBannerRoute('unplaced')).resolves.toBe('unplaced')
    expect(mountSpy).toHaveBeenCalledOnce()
    expect(createdWith).toEqual({ source: 'marker' })
  })

  it('mounts the same component for the gated module, reading the page property', async () => {
    await expect(handlePageBannerRoute('unplaced-property')).resolves.toBe('unplaced-property')
    expect(mountSpy).toHaveBeenCalledOnce()
    expect(createdWith).toEqual({ source: 'property' })
  })
})

describe('"What\'s new" — lowest-priority page-banner slot', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    createdWith = undefined
    document.body.innerHTML = '<div id="app"></div>'
    identity.mockReturnValue(IDENTITY)
    paywall.mockReturnValue(false)
    isAdmin.mockReturnValue(false)
    csat.mockReturnValue(false)
    csatSuppressed.mockReturnValue(false)
    unplaced.mockReturnValue(false)
    unplacedIdentity.mockReturnValue(UNPLACED_IDENTITY)
    whatsNew.mockReturnValue(null)
  })

  it('takes the slot when nothing else wants it', () => {
    whatsNew.mockReturnValue(RELEASE)
    expect(decidePageBanner(1234)).toBe('whats-new')
    expect(whatsNew).toHaveBeenCalledWith(1234)
  })

  it('stays none when there is no candidate release', () => {
    expect(decidePageBanner()).toBe('none')
  })

  it('yields to every other banner', () => {
    whatsNew.mockReturnValue(RELEASE)
    unplaced.mockReturnValue(true)
    expect(decidePageBanner()).toBe('unplaced')
    csat.mockReturnValue(true)
    expect(decidePageBanner()).toBe('csat')
    paywall.mockReturnValue(true)
    expect(decidePageBanner()).toBe('paywall')
  })

  it('is not even consulted when a higher banner wins', () => {
    paywall.mockReturnValue(true)
    decidePageBanner()
    expect(whatsNew).not.toHaveBeenCalled()
  })

  it('hands the release to the component', async () => {
    whatsNew.mockReturnValue(RELEASE)
    await expect(handlePageBannerRoute('whats-new', 1234)).resolves.toBe('whats-new')
    expect(mountSpy).toHaveBeenCalledOnce()
    expect(createdWith).toEqual({ release: RELEASE })
    expect(viewClose).not.toHaveBeenCalled()
  })

  it('closes instead of mounting an empty strip if the release lapsed', async () => {
    await expect(handlePageBannerRoute('whats-new')).resolves.toBe('none')
    expect(mountSpy).not.toHaveBeenCalled()
    expect(viewClose).toHaveBeenCalledOnce()
  })
})


describe('server-confirmed page banner', () => {
  beforeEach(() => {
    identity.mockReturnValue(IDENTITY)
    paywall.mockReturnValue(true)
    csat.mockReturnValue(true)
    csatSuppressed.mockReturnValue(false)
    vi.mocked(callRemote).mockReset()
  })

  it('rechecks on each page load and preserves the next eligible banner', async () => {
    vi.mocked(callRemote)
      .mockResolvedValueOnce({ isPaid: false, decisionKnown: true, paywallExempt: false })
      .mockResolvedValueOnce({ isPaid: false, decisionKnown: true, paywallExempt: true })
    expect(await resolvePageBanner()).toEqual({ choice: 'paywall', confirmedSpaceKey: 'ENG' })
    expect(await resolvePageBanner()).toEqual({ choice: 'csat', confirmedSpaceKey: undefined })
    expect(callRemote).toHaveBeenCalledTimes(2)
  })

  const UNPAID = { isPaid: false, decisionKnown: true, paywallExempt: false }
  /** Decide the slot when the answer takes `ms`; `mountSpy` tells what was drawn meanwhile. */
  async function decideAfter(ms: number, answer: () => unknown) {
    vi.useFakeTimers()
    try {
      vi.mocked(callRemote).mockImplementationOnce(() => new Promise((resolve, reject) => {
        setTimeout(() => { try { resolve(answer()) } catch (e) { reject(e) } }, ms)
      }))
      let settled = false
      const banner = resolvePageBanner().finally(() => { settled = true })
      if (ms > 0) {
        await vi.advanceTimersByTimeAsync(ms - 1)
        expect(settled).toBe(false)
      }
      await vi.advanceTimersByTimeAsync(1)
      return await banner
    } finally {
      vi.useRealTimers()
    }
  }

  it.each([0, 1200, 2000, 5000])('shows the warning when the correct answer takes %i ms', async (ms) => {
    expect(await decideAfter(ms, () => UNPAID)).toEqual({ choice: 'paywall', confirmedSpaceKey: 'ENG' })
  })

  describe.each([0, 1200, 2000, 5000])('never warns after %i ms', (ms) => {
    it.each([
      ['a paid space', { ...UNPAID, isPaid: true, source: 'space_license' }],
      ['a paid user', { ...UNPAID, isPaid: true, source: 'user_license' }],
      ['a site on a Full or Diagramly trial', { ...UNPAID, isPaid: true, source: 'paid_rail' }],
      ['an exempt site', { ...UNPAID, paywallExempt: true }],
      ['a site whose exemption is unknown', { ...UNPAID, paywallExempt: undefined }],
      ['an incomplete decision', { ...UNPAID, decisionKnown: false }],
      ['an error body', { ...UNPAID, error: 'internal_error' }],
      ['an empty answer', null],
    ])('%s', async (_name, answer) => {
      expect(await decideAfter(ms, () => answer)).toMatchObject({ choice: 'csat', confirmedSpaceKey: undefined })
    })

    it('a failed request', async () => {
      const failed = () => { throw new Error('offline') }
      expect(await decideAfter(ms, failed)).toMatchObject({ choice: 'csat', confirmedSpaceKey: undefined })
    })
  })

  it('gives the slot away once when no answer comes, and a later answer does not take it back', async () => {
    document.body.innerHTML = '<div id="app"></div>'
    mountSpy.mockReset()
    vi.useFakeTimers()
    try {
      let answer!: (value: unknown) => void
      vi.mocked(callRemote).mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
      const pending = resolvePageBanner()
      await vi.advanceTimersByTimeAsync(9_999)
      expect(mountSpy).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      const { choice, confirmedSpaceKey } = await pending
      expect(choice).toBe('csat')
      await handlePageBannerRoute('csat', Date.now(), confirmedSpaceKey)
      expect(mountSpy).toHaveBeenCalledOnce()

      // The user may be writing feedback now: the warning waits for the next load.
      answer(UNPAID)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(mountSpy).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
})
