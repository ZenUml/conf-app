import { beforeEach, describe, expect, it, vi } from 'vitest'

const forgeState = vi.hoisted(() => ({ forgeContext: { cloudId: 'cloud-a' } as any }))
vi.mock('@/model/globals/forgeGlobal', () => ({ default: forgeState }))
const resolveAppPageWorkspaceSwitch = vi.fn()
vi.mock('@/apis/aiTitleFeatureFlag', () => ({ resolveAppPageWorkspaceSwitch: () => resolveAppPageWorkspaceSwitch() }))
import {
  _resetAppPageAssignmentForTest,
  appPageArm,
  currentAppPageAssignment,
  decideAppPage,
  resolveAppPageAssignment,
} from './appPageExperiment'
import { appPageArmProp } from './appPageArm'

// 1,000 synthetic cloud ids, shaped like real ones.
const ids = Array.from({ length: 1000 }, (_, i) => `${i.toString(16).padStart(8, '0')}-1111-4222-8333-${(i * 7919).toString(16).padStart(12, '0')}`)

describe('app page A/B assignment', () => {
  beforeEach(() => {
    resolveAppPageWorkspaceSwitch.mockReset()
    _resetAppPageAssignmentForTest()
    forgeState.forgeContext = { cloudId: 'cloud-a' }
  })

  it('puts a site in the same half every time', () => {
    for (const id of ids.slice(0, 50)) expect(appPageArm(id)).toBe(appPageArm(id))
  })

  it('splits sites about in half', () => {
    const newPage = ids.filter((id) => appPageArm(id) === 'new_page').length
    expect(newPage).toBeGreaterThan(450)
    expect(newPage).toBeLessThan(550)
  })

  it('has no half without a cloudId', () => {
    expect(appPageArm(undefined)).toBeUndefined()
    expect(appPageArm('')).toBeUndefined()
    forgeState.forgeContext = {}
    expect(appPageArmProp()).toEqual({})
  })

  it('shows the new page only to the new_page half while the flag is on', () => {
    expect(decideAppPage('new_page', 'on')).toMatchObject({ experimentOn: true, showWorkspace: true })
    expect(decideAppPage('old_page', 'on')).toMatchObject({ experimentOn: true, showWorkspace: false })
    expect(decideAppPage('new_page', 'off')).toMatchObject({ experimentOn: false, showWorkspace: false })
    expect(decideAppPage(undefined, 'on')).toMatchObject({ experimentOn: true, showWorkspace: false })
  })

  it('lets the dev override force either page, outside the experiment', () => {
    expect(decideAppPage('old_page', 'override_on')).toMatchObject({ experimentOn: false, showWorkspace: true })
    expect(decideAppPage('new_page', 'override_off')).toMatchObject({ experimentOn: false, showWorkspace: false })
  })

  it('remembers the resolved assignment for the page events, and fails closed', async () => {
    const arm = appPageArm('cloud-a')
    resolveAppPageWorkspaceSwitch.mockResolvedValue('on')
    await expect(resolveAppPageAssignment()).resolves.toMatchObject({ arm, experimentOn: true, showWorkspace: arm === 'new_page' })
    expect(currentAppPageAssignment()).toMatchObject({ arm, experimentOn: true })
    resolveAppPageWorkspaceSwitch.mockRejectedValue(new Error('x'))
    await expect(resolveAppPageAssignment()).resolves.toMatchObject({ experimentOn: false, showWorkspace: false })
  })
})
