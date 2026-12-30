import type { Frame, Page } from '@playwright/test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDiagramFromByline, frameWithTestId, openBylineModal } from '../e2e-tests/helpers/byline'

vi.mock('../e2e-tests/helpers/starterGallery', () => ({ dismissStarterGalleryIfPresent: async () => {} }))

vi.mock('../e2e-tests/utils/page-creator', () => ({
  PageCreator: class {
    async forgeIdentity() { return { appId: 'app', environmentId: 'staging' } }
  },
}))

function forgeFrame(host: string, environment: string) {
  return {
    url: () => `https://${host}/app/${environment}/build/main/index.html`,
    locator: vi.fn(() => ({ count: async () => 1 })),
  } as unknown as Frame
}

it('returns the configured installation even when a different app frame has the same marker', async () => {
  const host = 'cdn.prod.atlassian-dev.net'
  const qa = forgeFrame(host, 'qa')
  const lookalike = forgeFrame(`${host}.example.test`, 'staging')
  const staging = forgeFrame(host, 'staging')
  const page = { frames: () => [qa, lookalike, staging] } as unknown as Page
  expect(await frameWithTestId(page, 'byline-diagrams', 500)).toBe(staging)
  expect(qa.locator).not.toHaveBeenCalled()
  expect(lookalike.locator).not.toHaveBeenCalled()
})

it('clicks the button whose Forge icon names the configured installation', async () => {
  const qaClick = vi.fn(async () => {})
  const stagingClick = vi.fn(async () => {})
  const staging = forgeFrame('cdn.prod.atlassian-dev.net', 'staging')
  const qaButton = { click: qaClick }
  const stagingButton = { click: stagingClick }
  const candidates = (buttons: typeof qaButton[]) => ({
    count: async () => buttons.length,
    first: () => buttons[0],
    click: () => buttons[0].click(),
    filter: ({ has }: { has?: string }) =>
      candidates(has?.includes('/app/staging/') ? [stagingButton] : buttons),
  })
  const page = {
    frames: () => [staging],
    locator: (selector: string) => selector.includes('img') ? selector : candidates([qaButton, stagingButton]),
    getByRole: () => candidates([qaButton, stagingButton]),
  } as unknown as Page
  expect(await openBylineModal(page, 500)).toBe(staging)
  expect(stagingClick).toHaveBeenCalledOnce()
  expect(qaClick).not.toHaveBeenCalled()
})

/**
 * One page, two installations of the app. A button opens its own installation's
 * byline; that byline's editor publishes into the same installation.
 */
function twoInstallPage() {
  const saved: Record<string, string[]> = { qa: [], staging: [] }
  const frames: Frame[] = []
  const element = (present: () => number, act: { click?: () => void, fill?: (v: string) => void } = {}) => {
    const self = {
      first: () => self,
      count: async () => present(),
      waitFor: async () => {},
      click: async () => act.click?.(),
      fill: async (value: string) => act.fill?.(value),
    }
    return self
  }
  const addFrame = (environment: string, locator: (selector: string) => unknown) => {
    const frame = {
      url: () => `https://id.cdn.prod.atlassian-dev.net/app/${environment}/build/main/index.html`,
      locator,
    } as unknown as Frame
    frames.push(frame)
    return frame
  }
  const openEditor = (environment: string) => {
    let title = ''
    addFrame(environment, selector => selector.startsWith('input')
      ? element(() => 1, { fill: value => { title = value } })
      : element(() => 1, { click: () => saved[environment].push(title) }))
  }
  const openByline = (environment: string) => addFrame(environment, selector => element(
    () => selector.includes('byline-empty"]') && !selector.includes('byline-list') ? 0 : 1,
    { click: () => { if (selector.includes('byline-type-')) openEditor(environment) } },
  ))
  // Document order: the other installation comes first.
  const buttons = (environments: string[]) => ({
    count: async () => environments.length,
    first: () => ({ click: async () => { openByline(environments[0]) } }),
    click: async () => {
      if (environments.length !== 1) throw new Error('strict mode violation')
      openByline(environments[0])
    },
    filter: ({ has }: { has?: string }) =>
      buttons(has ? environments.filter(e => has.includes(`/app/${e}/`)) : environments),
  })
  const page = {
    frames: () => frames,
    locator: (selector: string) => selector.includes('img') ? selector : buttons(['qa', 'staging']),
    getByRole: () => buttons(['qa', 'staging']),
    waitForTimeout: async () => {},
  } as unknown as Page
  return { page, saved }
}

it('saves into the configured installation when two are on the page', async () => {
  const { page, saved } = twoInstallPage()
  const byline = await openBylineModal(page, 500)
  await createDiagramFromByline(page, byline, 'sequence', 'title')
  expect(saved).toEqual({ qa: [], staging: ['title'] })
})

it('still accepts a tunnelled frame, which a local Forge tunnel serves from localhost', async () => {
  const tunnelled = {
    url: () => 'http://localhost:8000/index.html',
    locator: () => ({ count: async () => 1 }),
  } as unknown as Frame
  const page = { frames: () => [tunnelled], waitForTimeout: async () => {} } as unknown as Page
  expect(await frameWithTestId(page, 'send-feedback', 50)).toBe(tunnelled)
})

/** A page whose byline button mounts before it can respond: early clicks open nothing. */
function lateByline({ deadClicks, mounted = true }: { deadClicks: number, mounted?: boolean }) {
  const frames: Frame[] = []
  const click = vi.fn(async () => {
    if (click.mock.calls.length > deadClicks) frames.push(forgeFrame('cdn.prod.atlassian-dev.net', 'staging'))
  })
  const button = { count: async () => mounted ? 1 : 0, click, filter: () => button }
  const page = {
    frames: () => frames,
    locator: () => button,
    waitForTimeout: async (ms: number) => { vi.advanceTimersByTime(ms) },
    url: () => 'https://example.invalid/wiki/pages/1',
    evaluate: async () => ['<button data-testid="byline-forge-app-button">Diagrams Lite - qa icon=/app/qa/'],
  } as unknown as Page
  return { page, click }
}

describe('openBylineModal on a slow page', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('clicks again when the first click opened no modal', async () => {
    const { page, click } = lateByline({ deadClicks: 1 })
    const frame = await openBylineModal(page, 60000)
    expect(frame.url()).toContain('/app/staging/')
    expect(click).toHaveBeenCalledTimes(2)
  })

  it('gives up within the timeout and lists the entries that were on the page', async () => {
    const { page } = lateByline({ deadClicks: 0, mounted: false })
    const started = Date.now()
    await expect(openBylineModal(page, 5000)).rejects.toThrow(/\/app\/staging\/[\s\S]*Diagrams Lite - qa/)
    expect(Date.now() - started).toBeLessThanOrEqual(6000)
  })
})
