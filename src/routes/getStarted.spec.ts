import { beforeEach, describe, expect, it, vi } from 'vitest'

const forgeState = vi.hoisted(() => ({ forgeContext: { accountId: 'acc-1', extension: { type: 'confluence:globalPage' } } as any }))
vi.mock('@/model/globals/forgeGlobal', () => ({ default: forgeState }))
vi.mock('@/model/globals', () => ({ default: { apWrapper: { initializeContext: vi.fn(async () => {}) } } }))
vi.mock('@/utils/window', () => ({ trackEvent: vi.fn() }))
vi.mock('@/utils/analytics/entryPointExposed', () => ({ trackEntryPointExposed: vi.fn() }))
const resolveAppPageAssignment = vi.fn()
vi.mock('@/utils/appPageExperiment', () => ({ resolveAppPageAssignment: () => resolveAppPageAssignment() }))
vi.mock('@/components/GetStarted/GetStarted.vue', () => ({ default: { name: 'GetStarted', template: '<div data-testid="old-page" />' } }))
vi.mock('@/components/AppPage/AppPage.vue', () => ({ default: { name: 'AppPage', template: '<div data-testid="new-page" />' } }))
import { trackEvent } from '@/utils/window'
import { handleGetStartedRoute } from './getStarted'

// The unit-test build is the full variant, which ships the Apps page.
describe('handleGetStartedRoute', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>'
    resolveAppPageAssignment.mockReset()
    forgeState.forgeContext = { accountId: 'acc-1', extension: { type: 'confluence:globalPage' } }
  })

  it('Apps page in the new_page half, test running, mounts the redesigned page', async () => {
    resolveAppPageAssignment.mockResolvedValue({ arm: 'new_page', experimentOn: true, showWorkspace: true, switchState: 'on' })
    await handleGetStartedRoute()
    expect(document.querySelector('[data-testid="new-page"]')).not.toBeNull()
  })

  it('Apps page in the old_page half, or a failed lookup, keeps the old page', async () => {
    resolveAppPageAssignment.mockResolvedValue({ arm: 'old_page', experimentOn: true, showWorkspace: false, switchState: 'on' })
    await handleGetStartedRoute()
    expect(document.querySelector('[data-testid="old-page"]')).not.toBeNull()
    document.body.innerHTML = '<div id="app"></div>'
    resolveAppPageAssignment.mockRejectedValue(new Error('x'))
    await handleGetStartedRoute()
    expect(document.querySelector('[data-testid="old-page"]')).not.toBeNull()
  })

  it('the admin Get Started page never takes part and keeps the old page', async () => {
    forgeState.forgeContext = { accountId: 'acc-1', extension: { type: 'confluence:globalSettings' } }
    await handleGetStartedRoute()
    expect(resolveAppPageAssignment).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="old-page"]')).not.toBeNull()
    expect(trackEvent).toHaveBeenCalledWith('', 'get_started_route_accessed', 'forge_get_started', expect.objectContaining({ entry_point_surface: 'admin_get_started' }))
  })
})
