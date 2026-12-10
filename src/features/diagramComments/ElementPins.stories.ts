import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { defineComponent, h, markRaw, onMounted, ref } from 'vue'
import { resetStubResponses, stubResponses } from '@/stubs/forge-bridge'
import { diagramLink, type PinPosition } from '@/features/diagramLink/linkReveal'
import { buildCommentAdf } from './commentBody'
import { createCommentsStore, type CommentsSetup, type CommentsStore } from './commentsStore'
import { THREAD_STATE_KEY } from './threadState'
import { anchorOf } from './elementAnchor'
import { boxOf } from './pinGeometry'
import { zenumlAnchors } from './zenumlAnchor'
import PinLayer from './PinLayer.vue'

// Pins that follow a ZenUML element (#1047, item 279). Each story renders the
// real @zenuml/core twice: the source the pin was placed on (off screen, to
// compute what the comment's link stores) and the source shown now.

const PAGE_URL = 'https://example.atlassian.net/wiki/spaces/SD/pages/123/Checkout+design'
const USERS = [
  { accountId: 'robert', displayName: 'Robert Lee', accountType: 'atlassian' },
  { accountId: 'maria', displayName: 'Maria Kowalska', accountType: 'atlassian' },
  { accountId: 'aiko', displayName: 'Aiko Tanaka', accountType: 'atlassian' },
  { accountId: 'peng', displayName: 'Peng Xiao', accountType: 'atlassian' },
]
const WIDTH = 900
const HEIGHT = 520

/** Version 3: where the pins were placed. */
const PLACED = `Client
Gateway
OrderService
Client->Gateway: POST /orders
Gateway->OrderService: createOrder(cart)
if(stock) {
  OrderService->Gateway: order
} else {
  OrderService->Gateway: out of stock
}
Gateway->Client: 201 Created
`

/** Version 4: a participant added on the left and a message inserted above. Every element moved. */
const MOVED = PLACED.replace('Client\n', 'Browser\nClient\n').replace('Client->Gateway: POST /orders', 'Browser->Client: click Buy\nClient->Gateway: POST /orders')
const TEXT_CHANGED = PLACED.replace('createOrder(cart)', 'createOrder(cart, coupon)')
const DELETED = PLACED.replace('Gateway->OrderService: createOrder(cart)\n', '')
const TWINS = PLACED.replace('Client->Gateway: POST /orders', 'Client->Gateway: POST /orders\nClient->Gateway: POST /orders')
const TWINS_EDITED = TWINS.replace('Client->Gateway: POST /orders', 'Client->Gateway: POST /orders\nClient->Gateway: POST /orders')

type Target = (root: Element) => Element
const message = (text: string, nth = 0): Target => root => Array.from(root.querySelectorAll('.message')).filter(m => m.textContent?.includes(text))[nth]!
const participant = (name: string): Target => root => root.querySelector(`.participant[data-participant-id="${name}"]`)!
const fragmentHeader: Target = root => root.querySelector('.fragment > .header')!

async function renderZenUml(el: HTMLElement, code: string) {
  const ZenUml = (await import('@zenuml/core')).default
  await new ZenUml(el).render(code, { theme: 'theme-default' })
  await waitFor(() => expect(el.querySelector('.frame .statement-container[data-statement-key]')).not.toBeNull(), { timeout: 5000 })
  await new Promise(resolve => setTimeout(resolve, 50)) // core moves creation participants in its next tick
}

function viewportHtml(): string {
  return '<div class="transform-viewport" style="position:relative;overflow:hidden;width:100%;height:100%"><div class="transform-viewport-content"><div class="zen"></div></div></div>'
}

/** Place a pin on each target in a render of `code`, as a click on the element's centre would. */
async function placePins(code: string, targets: Target[]): Promise<PinPosition[]> {
  const host = document.createElement('div')
  host.style.cssText = `position:fixed;left:-${WIDTH * 3}px;top:0;width:${WIDTH}px;height:${HEIGHT}px`
  host.innerHTML = viewportHtml()
  // Storybook hides the body's children while it prepares a story: render beside the body.
  document.documentElement.appendChild(host)
  await renderZenUml(host.querySelector<HTMLElement>('.zen')!, code)
  const anchors = zenumlAnchors(host, () => code)
  const frame = boxOf(host.querySelector('.zenuml .frame')!)
  const pins = targets.map(target => {
    const hit = anchors.anchorAt(target(host))!
    const box = boxOf(hit.element)
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    return {
      x: ((x - frame.left) / frame.width) * 100,
      y: ((y - frame.top) / frame.height) * 100,
      dv: 3,
      anchor: anchorOf(hit, box, x, y),
    }
  })
  host.remove()
  return pins
}

function comment(id: string, author: string, text: string, pin: PinPosition) {
  return {
    id,
    version: { number: 1, createdAt: new Date(Date.now() - 3_600_000).toISOString(), authorId: author },
    body: { atlas_doc_format: { value: JSON.stringify(buildCommentAdf({
      text,
      mention: null,
      link: { href: diagramLink(PAGE_URL, { diagramId: '9', localId: 'L1', nonce: `n${id}`, pin }), label: 'On diagram: Checkout · view at pin' },
    })) } },
  }
}

function stub(comments: unknown[]) {
  resetStubResponses()
  stubResponses.confluence = [
    { match: '/children?', body: { results: [], _links: {} } },
    { match: 'footer-comments?', body: { results: comments, _links: {} } },
    { match: '/properties', body: { results: [{ id: 'p1', key: THREAD_STATE_KEY, version: { number: 1 }, value: { threads: {} } }] } },
    { match: 'api/v2/footer-comments', status: 201, body: { id: 'new' } },
    { match: 'users-bulk', body: { results: USERS } },
  ]
}

const setup = (): CommentsSetup => ({
  host: { id: '123', kind: 'page' },
  pageUrl: PAGE_URL,
  localId: 'L1',
  diagramId: '9',
  diagramTitle: 'Checkout',
  diagramVersion: 4,
  creatorAccountId: 'robert',
  macroType: 'sequence',
  me: 'peng',
  pins: true,
  permissions: { comment: true, edit: true },
})

/** The ZenUML diagram shown now; the pin layer mounts once it has rendered. */
const ZenUmlFixture = defineComponent({
  props: { code: { type: String, required: true } },
  emits: ['ready'],
  setup(props, { emit }) {
    const el = ref<HTMLElement | null>(null)
    onMounted(async () => {
      await renderZenUml(el.value!, props.code)
      emit('ready')
    })
    return () => h('div', { class: 'transform-viewport', style: 'position:absolute;inset:0;overflow:hidden' }, [
      h('div', { class: 'transform-viewport-content' }, [h('div', { ref: el })]),
    ])
  },
})

interface Pinned { id: string; author: string; text: string; target: Target }

function elementPinStory(opts: { placedOn: string; shown: string; pins: Pinned[]; select?: string }): StoryObj {
  return {
    loaders: [async () => {
      const positions = await placePins(opts.placedOn, opts.pins.map(p => p.target))
      stub(opts.pins.map((p, i) => comment(p.id, p.author, p.text, positions[i])))
      const store = createCommentsStore(setup())
      await store.load()
      if (opts.select) store.select(opts.select)
      return { store: markRaw(store) }
    }],
    render: (_a, { loaded }) => ({
      components: { PinLayer, ZenUmlFixture },
      setup: () => ({
        store: loaded.store as CommentsStore,
        code: opts.shown,
        ready: ref(false),
        anchors: markRaw(zenumlAnchors(document.body, () => opts.shown)),
        openModal: (view: unknown) => console.info('[story] open the comments modal', view),
        openInConfluence: (id: unknown) => console.info('[story] open in Confluence', id),
      }),
      template: `
        <div style="width:100vw;height:100vh;box-sizing:border-box;border:1px solid #dcdfe4;background:#fff;display:flex;flex-direction:column;font-family:-apple-system,Segoe UI,sans-serif">
          <div style="padding:10px 14px;font-weight:600;color:#172b4d;font-size:14px">Checkout</div>
          <div style="flex:1;min-height:0;position:relative">
            <ZenUmlFixture :code="code" @ready="ready = true" />
          </div>
          <PinLayer v-if="ready" :store="store" :anchors="anchors" :open-modal="openModal" :open-in-confluence="openInConfluence" />
        </div>`,
    }),
    parameters: {
      layout: 'fullscreen',
      viewport: { options: { macro: { name: `Macro ${WIDTH} × ${HEIGHT}`, styles: { width: `${WIDTH}px`, height: `${HEIGHT}px` } } } },
    },
    globals: { viewport: { value: 'macro', isRotated: false } },
  }
}

const meta: Meta = { title: 'Viewer/DiagramComments/ElementPins' }
export default meta

type Ctx = { canvasElement: HTMLElement }
const body = (ctx: Ctx) => ctx.canvasElement.ownerDocument.body

/** The pin's point, and the centre of the element it should be on. */
async function pinOn(ctx: Ctx, threadId: string, target: Target) {
  const pin = await within(body(ctx)).findByTestId('diagram-comment-pin', {}, { timeout: 5000 })
    .then(() => body(ctx).querySelector<HTMLElement>(`[data-testid="diagram-comment-pin"][data-thread-id="${threadId}"]`)!)
  const point = { x: parseFloat(pin.style.left), y: parseFloat(pin.style.top) }
  const box = target(body(ctx)).getBoundingClientRect()
  return { pin, point, centre: { x: box.left + box.width / 2, y: box.top + box.height / 2 } }
}

async function expectFollows(ctx: Ctx, threadId: string, target: Target) {
  await waitFor(async () => {
    const { pin, point, centre } = await pinOn(ctx, threadId, target)
    await expect(Math.abs(point.x - centre.x)).toBeLessThan(2)
    await expect(Math.abs(point.y - centre.y)).toBeLessThan(2)
    await expect(pin).not.toHaveClass('dc-pin--stale')
  })
}

/** A pin on a message: a participant and a message were added above it, and the pin moved with the message. */
export const PinOnMessage = {
  ...elementPinStory({ placedOn: PLACED, shown: MOVED, pins: [{ id: '1', author: 'maria', text: 'Is the cart validated first?', target: message('createOrder') }] }),
  play: (ctx: Ctx) => expectFollows(ctx, '1', message('createOrder')),
}

/** A pin on a participant follows it by name. */
export const PinOnParticipant = {
  ...elementPinStory({ placedOn: PLACED, shown: MOVED, pins: [{ id: '1', author: 'aiko', text: 'Is this the public gateway?', target: participant('Gateway') }] }),
  play: (ctx: Ctx) => expectFollows(ctx, '1', participant('Gateway')),
}

/** A pin on a fragment header. */
export const PinOnFragment = {
  ...elementPinStory({ placedOn: PLACED, shown: MOVED, pins: [{ id: '1', author: 'robert', text: 'What about a partial stock?', target: fragmentHeader }] }),
  play: (ctx: Ctx) => expectFollows(ctx, '1', fragmentHeader),
}

/** All three after the edit, one thread open: solid pins, no "diagram changed" notice. */
export const ElementsMovedAfterEdit = {
  ...elementPinStory({
    placedOn: PLACED,
    shown: MOVED,
    select: '1',
    pins: [
      { id: '1', author: 'maria', text: 'Is the cart validated first?', target: message('createOrder') },
      { id: '2', author: 'aiko', text: 'Is this the public gateway?', target: participant('Gateway') },
      { id: '3', author: 'robert', text: 'What about a partial stock?', target: fragmentHeader },
    ],
  }),
  play: async (ctx: Ctx) => {
    await expectFollows(ctx, '1', message('createOrder'))
    await expectFollows(ctx, '2', participant('Gateway'))
    await expectFollows(ctx, '3', fragmentHeader)
    await within(body(ctx)).findByTestId('diagram-comment-card')
    await expect(within(body(ctx)).queryByTestId('diagram-comment-stale')).toBeNull()
  },
}

/** The message's text changed: the element is not found, the pin is amber at the stored position. */
export const ElementTextChanged = {
  ...elementPinStory({ placedOn: PLACED, shown: TEXT_CHANGED, select: '1', pins: [{ id: '1', author: 'maria', text: 'Is the cart validated first?', target: message('createOrder') }] }),
  play: async (ctx: Ctx) => {
    const notice = await within(body(ctx)).findByTestId('diagram-comment-stale', {}, { timeout: 5000 })
    await expect(notice).toHaveTextContent('The pinned element changed or is gone')
    await waitFor(() => expect(body(ctx).querySelector('[data-thread-id="1"]')).toHaveClass('dc-pin--stale'))
  },
}

/** The message was deleted: amber at the stored position, same notice. */
export const ElementDeleted = {
  ...elementPinStory({ placedOn: PLACED, shown: DELETED, select: '1', pins: [{ id: '1', author: 'maria', text: 'Is the cart validated first?', target: message('createOrder') }] }),
  play: async (ctx: Ctx) => {
    await expect(await within(body(ctx)).findByTestId('diagram-comment-stale', {}, { timeout: 5000 })).toHaveTextContent('The pinned element changed or is gone')
  },
}

/** Identical twins: the pin is drawn on a matching copy, amber, and says it may be on another copy. */
export const IdenticalTwins = {
  ...elementPinStory({ placedOn: TWINS, shown: TWINS_EDITED, select: '1', pins: [{ id: '1', author: 'maria', text: 'Why is this sent twice?', target: message('POST /orders', 1) }] }),
  play: async (ctx: Ctx) => {
    await expect(await within(body(ctx)).findByTestId('diagram-comment-stale', {}, { timeout: 5000 })).toHaveTextContent('appears more than once')
  },
}

let placingStore: CommentsStore | null = null

/** Comment mode: a click on a message stores the element with the pin. */
export const PlaceOnElement = {
  ...elementPinStory({ placedOn: PLACED, shown: PLACED, pins: [] }),
  loaders: [async () => {
    stub([])
    placingStore = createCommentsStore(setup())
    await placingStore.load()
    placingStore.startPlacing()
    return { store: markRaw(placingStore) }
  }],
  play: async (ctx: Ctx) => {
    const store = placingStore!
    // The pin layer mounts once the diagram has rendered.
    await within(body(ctx)).findByTestId('diagram-comments-frame', {}, { timeout: 5000 })
    const label = message('createOrder')(body(ctx))
    const box = label.getBoundingClientRect()
    await userEvent.pointer({ keys: '[MouseLeft]', target: label, coords: { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 } })
    await waitFor(() => expect(store.state.draftPin?.anchor?.kind).toBe('zs'))
    await expect(await within(body(ctx)).findByTestId('diagram-comment-composer')).toBeVisible()
  },
}
