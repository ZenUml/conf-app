import { beforeEach, describe, expect, it, vi } from 'vitest'

const forgeState = vi.hoisted(() => ({ forgeContext: { accountId: 'acc-1', extension: { type: 'confluence:globalPage' } } as any }))
vi.mock('@/model/globals/forgeGlobal', () => ({ default: forgeState }))
vi.mock('@/model/globals', () => ({ default: { apWrapper: { initializeContext: vi.fn(async () => {}) } } }))
vi.mock('@/utils/window', () => ({ trackEvent: vi.fn() }))
vi.mock('@/utils/analytics/entryPointExposed', () => ({ trackEntryPointExposed: vi.fn() }))
const isAppPageWorkspaceEnabled = vi.fn()
vi.mock('@/apis/aiTitleFeatureFlag', () => ({ isAppPageWorkspaceEnabled: () => isAppPageWorkspaceEnabled() }))
vi.mock('@/components/GetStarted/GetStarted.vue', () => ({ default: { name: 'GetStarted', template: '<div data-testid="old-page" />' } }))
vi.mock('@/components/AppPage/AppPage.vue', () => ({ default: { name: 'AppPage', template: '<div data-testid="new-page" />' } }))
import { trackEvent } from '@/utils/window'
import { handleGetStartedRoute } from './getStarted'

// The unit-test build is the full variant, which ships the Apps page.
describe('handleGetStartedRoute', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>'
    isAppPageWorkspaceEnabled.mockReset()
    forgeState.forgeContext = { accountId: 'acc-1', extension: { type: 'confluence:globalPage' } }
  })

  it('Apps page with the flag on mounts the redesigned page', async () => {
    isAppPageWorkspaceEnabled.mockResolvedValue(true)
    await handleGetStartedRoute()
    expect(document.querySelector('[data-testid="new-page"]')).not.toBeNull()
  })

  it('Apps page with the flag off, or a failed lookup, keeps the old page', async () => {
    isAppPageWorkspaceEnabled.mockResolvedValue(false)
    await handleGetStartedRoute()
    expect(document.querySelector('[data-testid="old-page"]')).not.toBeNull()
    document.body.innerHTML = '<div id="app"></div>'
    isAppPageWorkspaceEnabled.mockRejectedValue(new Error('x'))
    await handleGetStartedRoute()
    expect(document.querySelector('[data-testid="old-page"]')).not.toBeNull()
  })

  it('the admin Get Started page never asks the flag and keeps the old page', async () => {
    forgeState.forgeContext = { accountId: 'acc-1', extension: { type: 'confluence:globalSettings' } }
    await handleGetStartedRoute()
    expect(isAppPageWorkspaceEnabled).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="old-page"]')).not.toBeNull()
    expect(trackEvent).toHaveBeenCalledWith('', 'get_started_route_accessed', 'forge_get_started', expect.objectContaining({ entry_point_surface: 'admin_get_started' }))
  })
})
