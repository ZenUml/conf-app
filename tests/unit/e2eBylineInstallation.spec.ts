import type { Frame, Page } from '@playwright/test'
import { expect, it, vi } from 'vitest'
import { frameWithTestId, openBylineModal } from '../e2e-tests/helpers/byline'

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
