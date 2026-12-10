import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { markRaw } from 'vue'
import { resetStubResponses, stubResponses } from '@/stubs/forge-bridge'
import FeedbackHost from '@/features/feedback/FeedbackHost.vue'
import appStore from '@/model/store2'
import { passCommentGate } from './commentGate'
import { storyFeedbackContext } from '@/features/feedback/feedbackStoryFixtures'
import { buildCommentAdf } from './commentBody'
import { createCommentsStore, type CommentsSetup, type CommentsStore } from './commentsStore'
import { THREAD_STATE_KEY, type ThreadState } from './threadState'
import PinLayer from './PinLayer.vue'
import DiagramCommentEntry from './DiagramCommentEntry.vue'
import { commentModeHint } from './headerEntry'
import CommentsModal from './CommentsModal.vue'
import type { CommentsModalContext, DiagramSnapshot } from './commentsModal'

// Diagram comments pinned on the diagram (#1047; Figma Conf App 07.08, panels
// A-F). The macro is a static fixture with the DOM svg-pan-zoom gives a
// Mermaid or PlantUML diagram, so pins find the drawing the way they do in the
// product. Confluence is the Storybook bridge stub.

const PAGE_URL = 'https://example.atlassian.net/wiki/spaces/SD/pages/123/Checkout+design'
const NOW = Date.now()
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString()

const USERS = [
  { accountId: 'robert', displayName: 'Robert Lee', accountType: 'atlassian' },
  { accountId: 'maria', displayName: 'Maria Kowalska', accountType: 'atlassian' },
  { accountId: 'aiko', displayName: 'Aiko Tanaka', accountType: 'atlassian' },
  { accountId: 'peng', displayName: 'Peng Xiao', accountType: 'atlassian' },
]

// Confluence v2 footer comments (the bridge answers 410 to v1 content routes).
function root(id: string, author: string, hours: number, text: string, pin: string, resolvedBy?: string) {
  return {
    id,
    // Confluence's own resolve (F10): the only resolved state.
    ...(resolvedBy ? { resolutionStatus: 'resolved', resolutionLastModifierId: resolvedBy, resolutionLastModifiedAt: ago(2) } : {}),
    version: { number: 1, createdAt: ago(hours), authorId: author },
    body: { atlas_doc_format: { value: JSON.stringify(buildCommentAdf({
      text,
      mention: null,
      link: { href: `${PAGE_URL}?zenumlDiagram=9&zenumlLocal=L1&zn=n${id}${pin}`, label: 'On diagram: Checkout — order flow · view at pin' },
    })) } },
  }
}

function reply(id: string, author: string, hours: number, text: string) {
  return {
    id,
    version: { number: 1, createdAt: ago(hours), authorId: author },
    body: { atlas_doc_format: { value: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }) } },
  }
}

const COMMENTS = [
  root('1', 'robert', 48, 'Does the gateway validate the cart before calling createOrder?', '&px=27&py=14&dv=4'),
  root('2', 'maria', 24, 'Should charge be idempotent on retry?', '&px=73&py=32&dv=4'),
  root('3', 'aiko', 5, 'Which provider is this, Stripe or Adyen?', '&px=93&py=4&dv=4'),
  root('4', 'maria', 500, 'Old question about paymentId.', '&px=60&py=48&dv=4', 'robert'),
  root('5', 'aiko', 600, 'Fixed in v3.', '&px=40&py=80&dv=3', 'robert'),
]
const REPLIES: Record<string, unknown[]> = {
  1: [
    reply('11', 'maria', 24, 'Schema check only. Stock is checked in Order Service.'),
    reply('12', 'peng', 3, 'Added a note on the arrow. OK to resolve?'),
  ],
}
const NO_MOVES: ThreadState = { threads: {} }

function stub(opts: { comments?: unknown[]; state?: ThreadState; postStatus?: number } = {}) {
  resetStubResponses()
  stubResponses.confluence = [
    // Matched by substring, first entry wins: each thread's replies, then the page's comments, then the POST.
    ...Object.entries(REPLIES).map(([id, results]) => ({ match: `footer-comments/${id}/children`, body: { results, _links: {} } })),
    { match: '/children?', body: { results: [], _links: {} } },
    { match: 'footer-comments?', body: { results: opts.comments ?? COMMENTS, _links: {} } },
    { match: '/properties', body: { results: [{ id: 'p1', key: THREAD_STATE_KEY, version: { number: 1 }, value: opts.state ?? NO_MOVES }] } },
    { match: 'api/v2/footer-comments', status: opts.postStatus ?? 201, body: { id: 'new' } },
    { match: 'users-bulk', body: { results: USERS } },
  ]
}

const baseSetup = (over: Partial<CommentsSetup> = {}): CommentsSetup => ({
  host: { id: '123', kind: 'page' },
  pageUrl: PAGE_URL,
  localId: 'L1',
  diagramId: '9',
  diagramTitle: 'Checkout — order flow',
  diagramVersion: 4,
  creatorAccountId: 'robert',
  macroType: 'mermaid',
  me: 'peng',
  pins: true,
  permissions: { comment: true, edit: true },
  ...over,
})

/** A sequence diagram drawn the way svg-pan-zoom leaves a Mermaid one: an svg window and a moving group. */
const DIAGRAM_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 720 340" preserveAspectRatio="xMidYMin meet" style="display:block">
  <g class="svg-pan-zoom_viewport" transform="matrix(1,0,0,1,40,20)">
    <g font-family="-apple-system, Segoe UI, sans-serif" font-size="12" fill="#172b4d">
      ${['Client', 'API Gateway', 'Order Service', 'Payment'].map((name, i) => `
        <rect x="${i * 170}" y="0" width="110" height="32" rx="3" fill="#fff" stroke="#8590a2"/>
        <text x="${i * 170 + 55}" y="20" text-anchor="middle">${name}</text>
        <line x1="${i * 170 + 55}" y1="32" x2="${i * 170 + 55}" y2="300" stroke="#b3b9c4" stroke-dasharray="4 4"/>`).join('')}
      <g stroke="#44546f" fill="none">
        <path d="M55 70 H225"/><path d="M225 110 H395"/><path d="M395 150 H565"/>
        <path d="M565 190 H395" stroke-dasharray="4 3"/><path d="M395 230 H225" stroke-dasharray="4 3"/><path d="M225 270 H55" stroke-dasharray="4 3"/>
      </g>
      <text x="140" y="64" text-anchor="middle">POST /orders</text>
      <text x="310" y="104" text-anchor="middle">createOrder(cart)</text>
      <text x="480" y="144" text-anchor="middle">charge(card, total)</text>
      <text x="480" y="184" text-anchor="middle">paymentId</text>
      <text x="310" y="224" text-anchor="middle">order</text>
      <text x="140" y="264" text-anchor="middle">201 Created</text>
    </g>
  </g>
</svg>`

/** What PinLayer asked the Forge modal to show (panel F), for play checks. */
const modalCalls: unknown[] = []

interface MacroArgs {
  setup: CommentsSetup
  width: number
  height: number
  prepare?: (store: CommentsStore) => void
  stubOpts?: Parameters<typeof stub>[0]
}

/** The macro: title, diagram window, the list column, the edge buttons and the pin layer. */
function macroStory(args: MacroArgs): StoryObj {
  return {
    loaders: [async () => {
      modalCalls.length = 0
      stub(args.stubOpts)
      const store = createCommentsStore(args.setup)
      await store.load()
      args.prepare?.(store)
      return { store: markRaw(store) }
    }],
    render: (_a, { loaded }) => ({
      components: { FeedbackHost, PinLayer, DiagramCommentEntry },
      setup: () => ({
        store: loaded.store as CommentsStore,
        hint: () => commentModeHint(loaded.store as CommentsStore),
        context: storyFeedbackContext('viewer'),
        openModal: (view: unknown) => { modalCalls.push(view); console.info('[story] open the comments modal', view) },
        openInConfluence: (id: unknown) => console.info('[story] open in Confluence', id),
      }),
      template: `
        <div style="width:100vw;height:100vh;box-sizing:border-box;border:1px solid #dcdfe4;background:#fff;display:flex;flex-direction:column;font-family:-apple-system,Segoe UI,sans-serif">
          <!-- The viewer header row (GenericViewer .viewer-edge-top), Figma 07.10:
               title or comment-mode hint on the left, the Comment button at the end. -->
          <div data-testid="story-header" :style="{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', height: '40px', boxSizing: 'border-box', padding: '6px 12px', borderBottom: '1px solid #E5E7EB', background: hint() ? '#e9f2ff' : '#fff' }">
            <span role="status" aria-live="polite" data-testid="diagram-comments-hint" style="font-size:13px;font-weight:500;color:#0055cc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ hint() }}</span>
            <span v-if="!hint()" style="font-weight:600;color:#172b4d;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1">Checkout — order flow</span>
            <DiagramCommentEntry v-if="store.canComment" :store="store" />
          </div>
          <div class="viewer-body" style="flex:1;min-height:0;display:flex">
            <div class="viewer-surface" style="flex:1;min-width:0;position:relative">
              <div class="diagram-viewport" style="position:absolute;inset:0 0 8px 0">
                <div class="diagram-viewport-content" style="width:100%;height:100%">${DIAGRAM_SVG}</div>
              </div>
            </div>
            <div id="zenuml-comments-sidebar" style="display:flex"></div>
          </div>
          <FeedbackHost :context="context" :comments="store" :suppress-during-export="false" />
          <PinLayer :store="store" :open-modal="openModal" :open-in-confluence="openInConfluence" />
        </div>`,
    }),
    // In Confluence the Forge iframe is the macro, so the macro fills the story's viewport.
    parameters: {
      layout: 'fullscreen',
      viewport: { options: { macro: { name: `Macro ${args.width} × ${args.height}`, styles: { width: `${args.width}px`, height: `${args.height}px` } } } },
    },
    globals: { viewport: { value: 'macro', isRotated: false } },
  }
}

const meta: Meta = {
  title: 'Viewer/DiagramComments',
}
export default meta

/** A · At rest: one pin per open thread, the comment count on the Comment button. Resolved threads are off the diagram. */
export const A_AtRest = {
  ...macroStory({ setup: baseSetup(), width: 900, height: 420 }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(canvas.getAllByTestId('diagram-comment-pin')).toHaveLength(3))
    await expect(await canvas.findByTestId('comment-count')).toHaveTextContent('3')
    await expect(canvas.getByTestId('feedback-trigger')).toHaveAttribute('aria-label', 'Report a bug')
  },
}

/**
 * A · A reader who cannot comment: the macro asks Confluence one thing (the
 * operations read, through the real comment gate) and then nothing more. No
 * comments read, no pins, no Comment button; the edge button stays "Feedback".
 */
export const A_ReaderWithoutCommentPermission: StoryObj = {
  loaders: [async () => {
    stub()
    stubResponses.confluence.unshift({ match: '/operations', body: { operations: [{ operation: 'read', targetType: 'page' }] } })
    appStore.commit('setDiagramAttribution', { customContentId: '9', createdByAccountId: 'robert' })
    const gate = await passCommentGate({ accountId: 'peng', extension: { content: { id: '123', type: 'page' }, location: PAGE_URL } })
    return { gate, seen: [...stubResponses.seen] }
  }],
  render: (_a, { loaded }) => ({
    components: { FeedbackHost },
    setup: () => ({ context: storyFeedbackContext('viewer'), comments: loaded.gate }),
    template: `
      <div style="width:100vw;height:100vh;box-sizing:border-box;border:1px solid #dcdfe4;background:#fff;display:flex;flex-direction:column;font-family:-apple-system,Segoe UI,sans-serif">
        <div style="padding:10px 14px;font-weight:600;color:#172b4d;font-size:14px">Checkout — order flow</div>
        <div class="diagram-viewport" style="flex:1;position:relative"><div class="diagram-viewport-content" style="width:100%;height:100%">${DIAGRAM_SVG}</div></div>
        <FeedbackHost :context="context" :comments="comments" :suppress-during-export="false" />
      </div>`,
  }),
  parameters: {
    layout: 'fullscreen',
    viewport: { options: { macro: { name: 'Macro 900 × 420', styles: { width: '900px', height: '420px' } } } },
  },
  globals: { viewport: { value: 'macro', isRotated: false } },
  play: async ({ canvasElement, loaded }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await expect(loaded.gate).toBeNull()
    await expect(loaded.seen).toEqual(['/wiki/api/v2/pages/123/operations'])
    await expect(canvas.getByTestId('feedback-trigger')).toHaveAttribute('aria-label', 'Send feedback')
    await expect(canvas.queryByTestId('comment-trigger')).toBeNull()
    await expect(canvas.queryAllByTestId('diagram-comment-pin')).toHaveLength(0)
  },
}

/** B · Comment mode: blue frame, hint pill, other pins dim. */
export const B_CommentMode = {
  ...macroStory({ setup: baseSetup(), width: 900, height: 420, prepare: s => s.startPlacing() }),
  // Figma 07.10: the hint is in the header row, nothing of ours sits on the drawing but the frame.
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await expect(await canvas.findByTestId('diagram-comments-hint')).toHaveTextContent('Click a point on the diagram to comment · Esc to cancel')
    const header = canvas.getByTestId('story-header').getBoundingClientRect()
    const hint = canvas.getByTestId('diagram-comments-hint').getBoundingClientRect()
    await expect(hint.bottom).toBeLessThanOrEqual(header.bottom)
    await expect(canvas.getByTestId('comment-trigger')).toHaveAttribute('aria-pressed', 'true')
  },
}

/** A · Narrow macro (320 px): the Comment button keeps one line and its size; the title truncates first. */
export const A_NarrowMacro = {
  ...macroStory({ setup: baseSetup(), width: 320, height: 420 }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const trigger = await canvas.findByTestId('comment-trigger')
    const box = trigger.getBoundingClientRect()
    await expect(box.height).toBe(28)
    const header = canvas.getByTestId('story-header')
    const title = Array.from(header.querySelectorAll('span')).find(el => el.textContent?.includes('Checkout'))!
    await expect(title.getBoundingClientRect().right).toBeLessThanOrEqual(box.left)
  },
}

/** B · One click dropped the pin; the composer opens beside it with the creator mentioned (removable). */
export const B_Composer = {
  ...macroStory({ setup: baseSetup(), width: 900, height: 420, prepare: s => { s.startPlacing(); s.placeAt({ x: 60, y: 47 }) } }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await expect(await canvas.findByTestId('diagram-comment-mention')).toHaveTextContent('@Robert Lee')
  },
}

/** B · The reader created the diagram: no mention of themselves. */
export const B_ComposerSelfComment = {
  ...macroStory({ setup: baseSetup({ me: 'robert' }), width: 900, height: 420, prepare: s => { s.startPlacing(); s.placeAt({ x: 60, y: 47 }) } }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await canvas.findByTestId('diagram-comment-composer')
    await expect(canvas.queryByTestId('diagram-comment-mention')).toBeNull()
  },
}

/** B · Clicking a point in comment mode drops the pin (the real click path). */
export const B_ClickToPlace = {
  ...macroStory({ setup: baseSetup(), width: 900, height: 420, prepare: s => s.startPlacing() }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const body = canvasElement.ownerDocument.body
    const canvas = within(body)
    const svgGroup = body.querySelector('.svg-pan-zoom_viewport')!
    const box = svgGroup.getBoundingClientRect()
    await userEvent.pointer({ keys: '[MouseLeft]', coords: { clientX: box.left + box.width * 0.5, clientY: box.top + box.height * 0.5 } })
    await expect(await canvas.findByTestId('diagram-comment-composer')).toBeVisible()
  },
}

/** C · A thread beside its pin, with replies, Resolve and Copy link. */
export const C_Thread = {
  ...macroStory({ setup: baseSetup(), width: 900, height: 420, prepare: s => s.select('1') }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await expect(await canvas.findAllByTestId('diagram-comment')).toHaveLength(3)
    await expect(canvas.getByTestId('diagram-comment-resolve')).toBeVisible()
  },
}

/** C · Near the right edge the card flips to the left of the pin. */
export const C_ThreadFlipsNearEdge = macroStory({ setup: baseSetup(), width: 900, height: 420, prepare: s => s.select('3') })

/** C · A comment-only reader: reply box and Resolve (Confluence lets any commenter resolve), no Move pin. */
export const C_ThreadCommentOnlyReader = {
  ...macroStory({ setup: baseSetup({ permissions: { comment: true, edit: false } }), width: 900, height: 420, prepare: s => s.select('1') }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await canvas.findAllByTestId('diagram-comment')
    await expect(canvas.getByTestId('diagram-comment-resolve')).toBeVisible()
    await expect(canvas.queryByTestId('diagram-comment-move')).toBeNull()
    await expect(canvas.getByTestId('diagram-comment-input')).toBeVisible()
  },
}

/** D · All comments beside the diagram; hovering a row highlights its pin. */
export const D_List = {
  ...macroStory({ setup: baseSetup(), width: 1000, height: 440, prepare: s => { s.state.listOpen = true; s.state.highlightId = '2' } }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await expect(await canvas.findAllByTestId('diagram-comments-row')).toHaveLength(3)
    await expect(canvas.getByTestId('diagram-comments-tab-resolved')).toHaveTextContent('Resolved 2')
    // The edge buttons stay narrow while the list is open beside them: widened on hover they covered the list.
    await waitFor(() => expect(canvasElement.ownerDocument.documentElement.classList.contains('dc-list-open')).toBe(true))
  },
}

/** D · The Resolved tab; a resolved thread opens in the list with who resolved it and when, and can be reopened. */
export const D_ListResolved = {
  ...macroStory({
    setup: baseSetup(),
    width: 1000,
    height: 440,
    prepare: s => { s.state.listOpen = true; s.state.listTab = 'resolved'; s.select('4') },
  }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await expect(await canvas.findByTestId('diagram-comment-resolution')).toHaveTextContent(/Resolved\s*by Robert Lee · 2 hours ago/)
    await expect(canvas.getByTestId('diagram-comment-reopen')).toBeVisible()
  },
}

/** E · The diagram changed after the comment: amber dashed pin, a notice, and Move pin. */
export const E_Stale = {
  ...macroStory({
    setup: baseSetup(),
    width: 900,
    height: 420,
    stubOpts: { state: { threads: {} }, comments: [root('5', 'maria', 500, 'Should charge be idempotent on retry?', '&px=60&py=47&dv=3')] },
    prepare: s => s.select('5'),
  }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await canvas.findByTestId('diagram-comment-stale')
    // The card is taller than CARD_SIZE here; it must still end inside the macro.
    const card = await canvas.findByTestId('diagram-comment-card')
    await waitFor(() => expect(card.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight))
  },
}

/** E · Placed in the other Mermaid layout (same diagram version): amber pin, and the notice names the layout, not an edit. */
export const E_StaleOtherLayout = {
  ...macroStory({
    setup: baseSetup(),
    width: 900,
    height: 420,
    stubOpts: { state: { threads: {} }, comments: [root('5', 'maria', 500, 'Should charge be idempotent on retry?', '&px=60&py=47&dv=4&ml=r')] },
    prepare: s => s.select('5'),
  }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const note = await canvas.findByTestId('diagram-comment-stale')
    await waitFor(() => expect(note.textContent).toContain('Placed in the Refined layout'))
  },
}

/**
 * C · A pin with no room for the card on either side (640 px macro, pin in the
 * middle): the card opens below the pin, inside the macro, not over the pin.
 */
export const C_ThreadBelowPin = {
  ...macroStory({
    setup: baseSetup(),
    width: 640,
    height: 420,
    stubOpts: { comments: [root('1', 'robert', 48, 'Does the gateway validate the cart before calling createOrder?', '&px=48&py=20&dv=4')] },
    prepare: s => s.select('1'),
  }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const body = canvasElement.ownerDocument.body
    const card = await within(body).findByTestId('diagram-comment-card')
    const pin = body.querySelector('[data-testid="diagram-comment-pin"]')!.getBoundingClientRect()
    const box = card.getBoundingClientRect()
    await expect(modalCalls).toEqual([])
    await expect(box.top).toBeGreaterThan(pin.bottom)
    await expect(box.left).toBeGreaterThanOrEqual(0)
    await expect(box.right).toBeLessThanOrEqual(640)
  },
}

/** C · A macro shorter than the card: the macro grows while the card is open and returns to its height on close. */
export const C_ShortMacroGrows = {
  ...macroStory({ setup: baseSetup(), width: 900, height: 200, prepare: s => s.select('2') }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const body = canvasElement.ownerDocument.body
    await within(body).findByTestId('diagram-comment-card')
    await expect(modalCalls).toEqual([])
    await waitFor(() => expect(Number.parseInt(body.style.minHeight, 10)).toBeGreaterThanOrEqual(240))
    // The card opens where it covers no other pin, so each stays one click away.
    for (const pin of within(body).getAllByTestId('diagram-comment-pin')) {
      const r = pin.getBoundingClientRect()
      const hit = canvasElement.ownerDocument.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      await expect(hit && pin.contains(hit)).toBe(true)
    }
  },
}

/** F · A macro narrower than the card (360 px): pins shrink to 16 px dots; a click on a pin opens the Forge modal (logged here). */
export const F_SmallMacro = {
  ...macroStory({ setup: baseSetup(), width: 340, height: 280 }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const pins = await canvas.findAllByTestId('diagram-comment-pin')
    await expect(pins).toHaveLength(3)
    await userEvent.click(pins[0])
    await waitFor(() => expect(modalCalls).toEqual([{ kind: 'thread', threadId: '1' }]))
    await expect(canvas.queryByTestId('diagram-comment-card')).toBeNull()
  },
}

/** F · A macro narrower than the card in comment mode: the click drops the pin and the composer opens in the modal. */
export const F_SmallMacroCompose = {
  ...macroStory({ setup: baseSetup(), width: 340, height: 280, prepare: s => s.startPlacing() }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const body = canvasElement.ownerDocument.body
    const box = body.querySelector('.svg-pan-zoom_viewport')!.getBoundingClientRect()
    await userEvent.pointer({ keys: '[MouseLeft]', coords: { clientX: box.left + box.width * 0.5, clientY: box.top + box.height * 0.5 } })
    await waitFor(() => expect(modalCalls).toEqual([{ kind: 'compose', pin: expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }) }]))
  },
}

const SNAPSHOT: DiagramSnapshot = {
  dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="700" height="340" viewBox="0 0 700 340"><rect width="700" height="340" fill="#fff"/>${DIAGRAM_SVG.replace(/<svg[^>]*>|<\/svg>/g, '')}</svg>`)}`,
  width: 700,
  height: 340,
  drawing: { left: 40 / 700, top: 20 / 340, width: 620 / 700, height: 300 / 340 },
}

/** F · The Forge modal for a small macro: the diagram with pins on the left, the thread on the right. */
export const F_Modal: StoryObj = {
  loaders: [async () => { stub(); return {} }],
  render: () => ({
    components: { CommentsModal },
    setup: () => ({
      context: { setup: baseSetup(), view: { kind: 'thread', threadId: '1' }, token: 't' } satisfies CommentsModalContext,
      requestPicture: async () => SNAPSHOT,
    }),
    template: '<div style="width:960px;height:560px;border:1px solid #dcdfe4"><CommentsModal :context="context" :request-picture="requestPicture" style="height:100%" /></div>',
  }),
  parameters: { layout: 'fullscreen' },
}

/** F · The list in the modal (macro narrower than 640 px). */
export const F_ModalList: StoryObj = {
  loaders: [async () => { stub(); return {} }],
  render: () => ({
    components: { CommentsModal },
    setup: () => ({
      context: { setup: baseSetup(), view: { kind: 'list' }, token: 't' } satisfies CommentsModalContext,
      requestPicture: async () => SNAPSHOT,
    }),
    template: '<div style="width:960px;height:560px;border:1px solid #dcdfe4"><CommentsModal :context="context" :request-picture="requestPicture" style="height:100%" /></div>',
  }),
  parameters: { layout: 'fullscreen' },
}

/** OpenAPI / AsyncAPI: no pins; the Comment button opens the list with a composer. */
export const H_ListOnlyType = {
  ...macroStory({
    setup: baseSetup({ pins: false, macroType: 'openapi' }),
    width: 1000,
    height: 440,
    prepare: s => { s.state.listOpen = true },
  }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await canvas.findByTestId('diagram-comment-composer')
    // Rows, composer and footer all fit in the column: none is pushed out or squeezed to nothing.
    const rows = (await canvas.findAllByTestId('diagram-comments-row')).map(el => el.closest('.dc-rows')!.getBoundingClientRect())
    await expect(rows[0].height).toBeGreaterThan(40)
    await expect(canvas.getByTestId('diagram-comments-page-comments').getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight)
  },
}

/** The edge with the flag off (today): one "Feedback" button. */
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
