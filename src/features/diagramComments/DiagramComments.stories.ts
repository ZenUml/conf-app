import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, within } from 'storybook/test'
import { resetStubResponses, stubResponses } from '@/stubs/forge-bridge'
import FeedbackHost from '@/features/feedback/FeedbackHost.vue'
import { storyFeedbackContext } from '@/features/feedback/feedbackStoryFixtures'
import { buildCommentAdf } from './commentBody'
import DiagramCommentsPanel from './DiagramCommentsPanel.vue'
import type { CommentsModalContext } from './constants'

// Diagram comments (#1047, step 2). The panel runs in a Forge medium modal
// (600 x 520 here); requestConfluence is the Storybook bridge stub.

const PAGE_URL = 'https://example.atlassian.net/wiki/spaces/SD/pages/123/Checkout+design'
const context: CommentsModalContext = {
  host: { id: '123', kind: 'page' },
  pageUrl: PAGE_URL,
  localId: 'local-1',
  diagramId: '9',
  diagramTitle: 'Checkout flow',
  creatorAccountId: 'creator-1',
  macroType: 'mermaid',
}

function comment(id: string, authorId: string, createdAt: string, text: string, diagramId = '9') {
  const adf = buildCommentAdf({
    text,
    mention: null,
    link: { href: `${PAGE_URL}?zenumlDiagram=${diagramId}&zenumlLocal=local-1&zn=n${id}`, label: 'Diagram: Checkout flow' },
  })
  return { id, version: { authorId, createdAt }, body: { atlas_doc_format: { value: JSON.stringify(adf) } } }
}

const USERS = [
  { accountId: 'creator-1', displayName: 'Ada Lovelace', accountType: 'atlassian' },
  { accountId: 'reader-2', displayName: 'Ben Okafor', accountType: 'atlassian' },
  { accountId: 'reader-3', displayName: 'Chen Wei', accountType: 'atlassian' },
]
const APP_CREATOR = { accountId: 'creator-1', displayName: 'ZenUML Mermaid & Sequence Diagrams Lite', accountType: 'app' }

function stub(opts: { comments?: unknown[]; listStatus?: number; postStatus?: number; creator?: typeof APP_CREATOR }) {
  resetStubResponses()
  stubResponses.confluence = [
    {
      match: 'pages/123/footer-comments',
      status: opts.listStatus ?? 200,
      body: { results: opts.comments ?? [], _links: {} },
    },
    { match: 'api/v2/footer-comments', status: opts.postStatus ?? 200, body: { id: 'new' } },
    { match: 'users-bulk', body: { results: opts.creator ? [opts.creator, ...USERS.slice(1)] : USERS } },
  ]
}

const LISTED = [
  comment('3', 'reader-3', '2026-12-09T22:15:00.000Z', '@Ada Lovelace Does the retry arrow go back to Payment or to Cart?'),
  comment('2', 'reader-2', '2026-12-08T03:40:00.000Z', 'The timeout box is missing from the legend.\nCan we add it?'),
  comment('1', 'creator-1', '2026-12-05T09:05:00.000Z', 'Updated after the design review.'),
  comment('0', 'reader-2', '2026-12-04T09:05:00.000Z', 'About a different diagram on the page.', 'other'),
]

const meta: Meta<typeof DiagramCommentsPanel> = {
  title: 'Viewer/DiagramComments',
  component: DiagramCommentsPanel,
  parameters: { layout: 'centered' },
  args: { context },
  render: (args) => ({
    components: { DiagramCommentsPanel },
    setup: () => ({ args }),
    template: '<div style="width:600px;height:520px;border:1px solid #dfe1e6;overflow:hidden;"><DiagramCommentsPanel v-bind="args" style="height:100%" /></div>',
  }),
}
export default meta
type Story = StoryObj<typeof DiagramCommentsPanel>

export const ThreeComments: Story = {
  loaders: [async () => stub({ comments: LISTED })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByTestId('diagram-comments-count')).toHaveTextContent('· 3')
    await expect(canvas.getByTestId('diagram-comments-mention')).toHaveTextContent('Mentions @Ada Lovelace')
  },
}

export const NoCommentsYet: Story = {
  loaders: [async () => stub({ comments: [] })],
}

export const AppCreatedDiagram: Story = {
  loaders: [async () => stub({ comments: [], creator: APP_CREATOR })],
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('No one is mentioned: an app created this diagram.')).toBeVisible()
  },
}

export const LoadFailed: Story = {
  loaders: [async () => stub({ listStatus: 500 })],
}

/** The post got a 503 and reading the comments back did not find it: keep the text, ask to retry. */
export const PostNotSaved: Story = {
  loaders: [async () => stub({ comments: LISTED, postStatus: 503 })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByTestId('diagram-comments-count')
    await userEvent.type(canvas.getByTestId('diagram-comments-input'), 'Is the 30s timeout per step or overall?')
    await userEvent.click(canvas.getByTestId('diagram-comments-post'))
    await expect(await canvas.findByTestId('diagram-comments-notice')).toHaveTextContent('Your comment was not posted.')
  },
}

/** The viewer's right edge with the flag on and comment permission: Comment above "Report a bug". */
export const EdgeButtons: StoryObj<typeof FeedbackHost> = {
  render: () => ({
    components: { FeedbackHost },
    setup: () => ({ context: storyFeedbackContext('viewer') }),
    template: `<div style="height:100vh;width:100vw;background:#fff;">
      <FeedbackHost :context="context" :comments-enabled="true" :suppress-during-export="false" />
    </div>`,
  }),
  parameters: { layout: 'fullscreen' },
}

/** The same edge with the flag off (today): one "Feedback" button. */
export const EdgeButtonsFlagOff: StoryObj<typeof FeedbackHost> = {
  render: () => ({
    components: { FeedbackHost },
    setup: () => ({ context: storyFeedbackContext('viewer') }),
    template: `<div style="height:100vh;width:100vw;background:#fff;">
      <FeedbackHost :context="context" :suppress-during-export="false" />
    </div>`,
  }),
  parameters: { layout: 'fullscreen' },
}
