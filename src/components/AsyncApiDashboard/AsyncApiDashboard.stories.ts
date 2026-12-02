import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import AsyncApiDashboard from './AsyncApiDashboard.vue'
import globals from '@/model/globals'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { resetStubResponses, stubResponses } from '@/stubs/forge-bridge'

/**
 * The AsyncAPI variant's space page ("My API Documents").
 *
 * The REAL component and the REAL ApWrapper2.searchCustomContent run here; only
 * the Confluence REST responses are stubbed (via the @forge/bridge stub's
 * `stubResponses.confluence`). The site in this story holds 600 API docs, so
 * `GET /wiki/api/v2/custom-content` answers in three pages of at most 250 and
 * links each page to the next with `_links.next`. The newest doc,
 * "Order Events API", is on the last page.
 *
 * Before the pagination fix the dashboard read only the first page: it showed
 * 250 documents and searching "Order" found nothing.
 */

const TOTAL_DOCS = 600
const PAGE_SIZE = 250
const PAGE_COUNT = 60
const NEWEST_TITLE = 'Order Events API'
const BASE = 'https://example-tenant.atlassian.net/wiki'

function doc(n: number) {
  const title = n === TOTAL_DOCS ? NEWEST_TITLE : `Test API ${n}`
  const code = `asyncapi: 3.0.0\ninfo:\n  title: ${title}\n  version: 1.0.${n}\nchannels: {}\n`
  const pageId = String(1000 + (n % PAGE_COUNT))
  const day = String(1 + (n % 28)).padStart(2, '0')
  return {
    id: String(500000 + n),
    title,
    status: 'current',
    pageId,
    createdAt: `2026-11-${day}T10:00:00.000Z`,
    version: { number: 1, createdAt: `2026-11-${day}T10:00:00.000Z` },
    body: { raw: { value: JSON.stringify({ diagramType: 'AsyncAPI', code, title }) } },
  }
}

function customContentPage(index: number) {
  const from = index * PAGE_SIZE + 1
  const to = Math.min(TOTAL_DOCS, from + PAGE_SIZE - 1)
  const results = Array.from({ length: to - from + 1 }, (_, i) => doc(from + i))
  const hasNext = to < TOTAL_DOCS
  return {
    results,
    _links: hasNext
      ? { next: `/wiki/api/v2/custom-content?type=stub&cursor=p${index + 2}`, base: BASE }
      : { base: BASE },
  }
}

function configureStory() {
  resetStubResponses()
  forgeGlobal.isForge = false
  forgeGlobal.forgeContext = {
    accountId: 'storybook-user',
    siteUrl: 'https://example-tenant.atlassian.net',
    extension: { space: { key: 'SD' } },
  } as any
  ;(globals.apWrapper as any).initializeContext = async () => {}
  ;(globals.apWrapper as any).getCurrentSpace = async () => ({ key: 'SD' })

  const pages = Array.from({ length: PAGE_COUNT }, (_, i) => {
    const id = String(1000 + i)
    return { id, title: `API page ${id}`, _links: { webui: `/spaces/SD/pages/${id}` } }
  })
  // First match wins: the cursor-specific pages before the first-page entry.
  stubResponses.confluence = [
    { match: 'custom-content?type=stub&cursor=p3', body: customContentPage(2) },
    { match: 'custom-content?type=stub&cursor=p2', body: customContentPage(1) },
    { match: 'api/v2/custom-content?', body: customContentPage(0) },
    { match: 'api/v2/pages?', body: { results: pages, _links: { base: BASE } } },
  ]
}

const meta: Meta<typeof AsyncApiDashboard> = {
  title: 'Dashboard/AsyncApiDashboard',
  component: AsyncApiDashboard,
  parameters: { layout: 'fullscreen' },
}
export default meta

type Story = StoryObj<typeof AsyncApiDashboard>

/** 600 docs on the site, served 250 per call. All 600 are listed, and the newest (on the last page) is found by search. */
export const MoreThan250Docs: Story = {
  name: 'More than 250 docs — all pages listed',
  decorators: [
    () => {
      configureStory()
      return { template: '<story />' }
    },
  ],
  play: async () => {
    const canvas = within(document.body)
    await waitFor(() => expect(canvas.getByText(`${TOTAL_DOCS} documents found`)).toBeVisible(), {
      timeout: 10000,
    })
    const search = canvas.getByPlaceholderText(/search/i)
    await userEvent.type(search, 'Order')
    await waitFor(() => expect(canvas.getByText('1 document found')).toBeVisible())
    await expect(canvas.getAllByText(NEWEST_TITLE)[0]).toBeVisible()
  },
}
