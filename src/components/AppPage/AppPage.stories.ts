import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import AppPage from './AppPage.vue'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { resetStubResponses, stubResponses } from '@/stubs/forge-bridge'
import { _resetSiteAdminCacheForTest } from '@/utils/siteAdmin'

type Story = StoryObj<typeof AppPage>

// Fixture site: every name, space and title is fictional.

const OVER_LIMIT = {
  totalMacros: 8144,
  macrosLimit: 100,
  overLimitSpaces: [{ spaceKey: 'ENG', macroCount: 8144 }],
  spaces: [{ spaceKey: 'ENG', macroCount: 8144, lastUpdated: null }],
  isStale: false,
}
const WITHIN_LIMIT = {
  totalMacros: 49,
  macrosLimit: 100,
  overLimitSpaces: [],
  spaces: [
    { spaceKey: 'ENG', macroCount: 37, lastUpdated: null },
    { spaceKey: 'HR', macroCount: 12, lastUpdated: null },
  ],
  isStale: false,
}
const EMPTY = { totalMacros: 0, macrosLimit: 100, overLimitSpaces: [], spaces: [], isStale: false }

type Row = { id: string; title: string; type: string; space: string; by: string; when: string }
const MINE: Row[] = [
  { id: '101', title: 'Checkout flow', type: 'sequence', space: 'ENG', by: 'Alex Kim', when: '2 hours ago' },
  { id: '102', title: 'Payments API', type: 'openapi', space: 'ENG', by: 'Alex Kim', when: 'yesterday' },
  { id: '103', title: 'Onboarding journey', type: 'mermaid', space: 'HR', by: 'Alex Kim', when: '3 days ago' },
  { id: '104', title: 'Deployment pipeline', type: 'graph', space: 'OPS', by: 'Alex Kim', when: 'last week' },
  { id: '105', title: 'Login with SSO', type: 'sequence', space: 'ENG', by: 'Alex Kim', when: '2 weeks ago' },
]
const SITE: Row[] = [
  { id: '201', title: 'Checkout flow', type: 'sequence', space: 'ENG', by: 'Alex Kim', when: '2 hours ago' },
  { id: '202', title: 'Payments API', type: 'openapi', space: 'ENG', by: 'Priya Shah', when: '5 hours ago' },
  { id: '203', title: 'Release flowchart', type: 'mermaid', space: 'OPS', by: 'Jordan Lee', when: 'Yesterday' },
  { id: '204', title: 'Deployment pipeline', type: 'graph', space: 'OPS', by: 'Maria Garcia', when: '2 days ago' },
]

function searchBody(rows: Row[]) {
  return {
    totalSize: rows.length,
    results: rows.map((r) => ({
      content: { id: r.id, title: r.title, space: { key: r.space }, history: { lastUpdated: { by: { displayName: r.by } } } },
      friendlyLastModified: r.when,
      lastModified: '2026-12-17T09:00:00.000Z',
    })),
  }
}

function bodies(rows: Row[]) {
  return rows.map((r) => ({
    match: `/custom-content/${r.id}?`,
    body: { id: r.id, title: r.title, pageId: `9${r.id}`, body: { raw: { value: JSON.stringify({ diagramType: r.type === 'openapi' ? 'OpenAPI' : r.type }) } } },
  }))
}

function install(opts: { usage: unknown; mine: Row[]; site?: Row[]; admin?: boolean; exempt?: boolean; byline?: { hidden: boolean; canManage: boolean } }) {
  resetStubResponses()
  _resetSiteAdminCacheForTest()
  stubResponses.remote = [
    { match: '/api/space-status', body: { isPaid: false, decisionKnown: true, paywallExempt: opts.exempt ?? false } },
    { match: '/api/plan-usage', body: opts.usage },
    { match: '/api/byline-visibility', body: opts.byline ?? { hidden: false, canManage: false } },
  ]
  const site = opts.site ?? SITE
  stubResponses.confluence = [
    { match: '/user/memberof', body: { results: [{ name: opts.admin ? 'site-admins' : 'confluence-users' }] } },
    // First match wins: the more specific CQL first.
    { match: encodeURIComponent('contributor = currentUser()'), body: searchBody(opts.mine) },
    { match: encodeURIComponent('created >= now("-7d")'), body: { totalSize: 12, results: [] } },
    { match: `${encodeURIComponent('lastmodified >= now("-7d")')}&limit=1`, body: { totalSize: 48, results: [] } },
    { match: encodeURIComponent('lastmodified >= now("-7d")'), body: searchBody([...site, ...site.filter((r) => r.space === 'ENG')]) },
    { match: '/rest/api/search', body: searchBody(site) },
    ...bodies([...MINE, ...SITE]),
  ]
  return resetStubResponses
}

const meta: Meta<typeof AppPage> = {
  title: 'Get started/AppPage',
  component: AppPage,
  tags: ['autodocs'],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The redesigned app page (Apps menu -> "ZenUML Lite" / "ZenUML"), behind the ' +
          'app-page-workspace-enabled flag. Lite: usage block first (over the limit: Unlock this ' +
          'space and Request Full on the first screen), then my / site recent diagrams beside ' +
          '"Start a diagram", then Use with AI, then folded onboarding. Full drops the usage block. ' +
          'Open stories from the manager sidebar: the bridge stub serves the Confluence calls.',
      },
    },
  },
  args: { productType: 'lite' },
  decorators: [() => ({ template: '<div style="background:#F7F8F9;min-height:100vh;"><story /></div>' })],
  beforeEach: () => {
    forgeGlobal.isForge = false
    forgeGlobal.forgeContext = { accountId: 'storybook-user', cloudId: 'example-cloud', extension: { type: 'confluence:globalPage' } } as any
    try { window.localStorage.setItem('mockClientDomain', 'example-tenant') } catch { /* ignore */ }
  },
}

export default meta

/** Figma 01: Lite, one space over the limit. Purchase and Request Full on the first screen. */
export const LiteOverLimit: Story = {
  name: 'Lite — over the limit',
  beforeEach: () => install({ usage: OVER_LIMIT, mine: MINE }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('ZenUML Lite')).toBeVisible()
    await expect(await canvas.findByText('Over limit')).toBeVisible()
    await expect(await canvas.findByRole('button', { name: 'Unlock this space: ENG' })).toBeVisible()
    await expect(canvas.getByTestId('app-page-request-full')).toBeVisible()
    await expect(await canvas.findByText('Checkout flow')).toBeVisible()
    await expect(canvas.getByTestId('app-page-tab-mine')).toHaveAttribute('aria-selected', 'true')
  },
}

/** The admin-only site switch is the last block; the blocks above do not move. */
export const LiteAdminSiteSettings: Story = {
  name: 'Lite — admin, site settings last',
  beforeEach: () => install({ usage: WITHIN_LIMIT, mine: MINE, admin: true, byline: { hidden: false, canManage: true } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('switch', { name: 'Show diagram links under page titles' })).toBeChecked()
  },
}

/** Links turned off by an admin, seen by everyone else. */
export const LiteLinksTurnedOff: Story = {
  name: 'Lite — non-admin, links turned off',
  beforeEach: () => install({ usage: WITHIN_LIMIT, mine: MINE, byline: { hidden: true, canManage: false } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByTestId('site-settings-notice')).toBeVisible()
    await expect(canvas.queryByRole('switch')).toBeNull()
  },
}

export const LiteOverLimitExempt: Story = {
  name: 'Lite — exempt over-limit site',
  beforeEach: () => install({ usage: OVER_LIMIT, mine: MINE, exempt: true }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Exempt from the Lite limit')).toBeVisible()
    await expect(canvas.queryByTestId('app-page-usage-badge')).toBeNull()
    await expect(canvas.queryByTestId('app-page-request-full')).toBeNull()
  },
}

/** Figma 02: Lite within the limit. Busiest spaces as bars, no purchase button. */
export const LiteWithinLimit: Story = {
  name: 'Lite — within the limit',
  beforeEach: () => install({ usage: WITHIN_LIMIT, mine: MINE }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Within limit')).toBeVisible()
    await expect(await canvas.findByTestId('app-page-busy-ENG')).toHaveTextContent('37 / 100')
    await expect(canvas.queryByText('Unlock this space')).toBeNull()
  },
}

/** Figma 04 + 07B: a new user with no diagrams on a site that has some: Recent on this site opens first. */
export const NoDiagramsOfMine: Story = {
  name: 'Lite — no diagrams of mine (site recent opens first)',
  beforeEach: () => install({ usage: WITHIN_LIMIT, mine: [] }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByTestId('app-page-site-default-notice')).toBeVisible()
    await expect(canvas.getByTestId('app-page-tab-site')).toHaveAttribute('aria-selected', 'true')
    await expect(await canvas.findByText('Priya Shah')).toBeVisible()
  },
}

/** Figma 04: a new install, nothing anywhere: examples in place of the list. */
export const EmptySite: Story = {
  name: 'Lite — empty site',
  beforeEach: () => install({ usage: EMPTY, mine: [], site: [] }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByTestId('app-page-usage-empty')).toBeVisible()
    await expect(await canvas.findByTestId('app-page-recent-empty')).toBeVisible()
    await expect(canvas.getByTestId('app-page-example-sequence')).toBeVisible()
  },
}

/** Figma 03: Full. No usage block and no diagram count, even when the usage endpoint would answer. */
export const Full: Story = {
  name: 'Full',
  args: { productType: 'full' },
  beforeEach: () => install({ usage: { ...WITHIN_LIMIT, totalMacros: 1284 }, mine: MINE }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('ZenUML')).toBeVisible()
    await expect(await canvas.findByText('Your diagrams on this site')).toBeVisible()
    await expect(canvas.queryByTestId('app-page-usage')).toBeNull()
    await expect(canvas.queryByTestId('app-page-view-locations')).toBeNull()
  },
}

/** Figma 07A: a site admin on Recent on this site sees the last-7-days row. */
export const AdminSiteRecent: Story = {
  name: 'Admin — Recent on this site with weekly stats',
  beforeEach: () => install({ usage: OVER_LIMIT, mine: MINE, admin: true }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Checkout flow')).toBeVisible()
    await userEvent.click(canvas.getByTestId('app-page-tab-site'))
    const stats = await canvas.findByTestId('app-page-site-stats')
    await expect(stats).toHaveTextContent('12 created')
    await expect(stats).toHaveTextContent('48 updated')
    await expect(stats).toHaveTextContent('Most active: ENG')
  },
}

/** Figma 06: the create dialog (option A: steps and examples, writes nothing). */
export const CreateDialog: Story = {
  name: 'Create a diagram — dialog',
  beforeEach: () => install({ usage: OVER_LIMIT, mine: MINE }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByTestId('app-page-create-type-mermaid'))
    const dialog = await canvas.findByTestId('app-page-create-dialog')
    await expect(dialog).toBeVisible()
    await expect(within(dialog).getByTestId('app-page-create-tab-mermaid')).toHaveAttribute('aria-selected', 'true')
    await expect(within(dialog).getByText('Nothing is added to a page from here.')).toBeVisible()
    await userEvent.click(within(dialog).getByTestId('app-page-create-tab-graph'))
    await waitFor(() => expect(within(dialog).queryByTestId('app-page-copy-example')).toBeNull())
  },
}
