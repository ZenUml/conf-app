import { beforeEach, describe, expect, it, vi } from 'vitest'

const show = (showWorkspace: boolean) => ({ arm: showWorkspace ? 'new_page' : 'old_page', experimentOn: true, showWorkspace, switchState: 'on' })
const isAppPageWorkspaceEnabled = vi.fn()
vi.mock('@/utils/appPageExperiment', () => ({ resolveAppPageAssignment: () => isAppPageWorkspaceEnabled() }))
import { isAppDashboardLocation, paywallYieldsToAppPage } from './appPageYield'

const APP_PAGE = 'https://example.atlassian.net/wiki/apps/8ad26115/5ea0d957/zenuml-dashboard'
const CONTENT_PAGE = 'https://example.atlassian.net/wiki/spaces/ENG/pages/123/Design'

describe('paywall strip on the app page', () => {
  beforeEach(() => {
    isAppPageWorkspaceEnabled.mockReset()
    isAppPageWorkspaceEnabled.mockResolvedValue(show(true))
  })

  it('recognises only the app dashboard route', () => {
    expect(isAppDashboardLocation(APP_PAGE)).toBe(true)
    expect(isAppDashboardLocation(`${APP_PAGE}?x=1`)).toBe(true)
    expect(isAppDashboardLocation(APP_PAGE.replace('zenuml-dashboard', 'zenuml-plan-usage'))).toBe(false)
    expect(isAppDashboardLocation(CONTENT_PAGE)).toBe(false)
    expect(isAppDashboardLocation(undefined)).toBe(false)
    expect(isAppDashboardLocation('not a url')).toBe(false)
  })

  it('yields both paywall audiences there when this site is shown the new page', async () => {
    await expect(paywallYieldsToAppPage('paywall', APP_PAGE)).resolves.toBe(true)
    await expect(paywallYieldsToAppPage('paywall-admin', APP_PAGE)).resolves.toBe(true)
  })

  it('keeps the strip for the old_page half, or when the lookup throws', async () => {
    isAppPageWorkspaceEnabled.mockResolvedValueOnce(show(false))
    await expect(paywallYieldsToAppPage('paywall', APP_PAGE)).resolves.toBe(false)
    isAppPageWorkspaceEnabled.mockRejectedValueOnce(new Error('x'))
    await expect(paywallYieldsToAppPage('paywall', APP_PAGE)).resolves.toBe(false)
  })

  it('never looks the flag up on a content page or for another banner', async () => {
    await expect(paywallYieldsToAppPage('paywall', CONTENT_PAGE)).resolves.toBe(false)
    await expect(paywallYieldsToAppPage('csat', APP_PAGE)).resolves.toBe(false)
    expect(isAppPageWorkspaceEnabled).not.toHaveBeenCalled()
  })
})
