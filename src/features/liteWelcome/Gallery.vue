<template>
  <main class="gallery" aria-labelledby="gallery-title">
    <header>
      <div>
        <h1 id="gallery-title">ZenUML Diagram Gallery</h1>
        <p>Select an example to see how it works.</p>
      </div>
      <button v-if="canReturn" class="secondary" type="button" @click="$emit('return')">← Back to page</button>
    </header>
    <p v-if="error" role="status">{{ error }}</p>
    <ul class="cards">
      <li v-for="card in cards" :key="card.id">
        <button class="card" type="button" @click="open(card.id, $event)">
          <div class="thumbnail" :class="card.color" aria-hidden="true">
            <Teleport :to="stage" :disabled="current !== card.id">
              <GalleryDiagram :card="card.id" />
            </Teleport>
          </div>
          <div class="caption">
            <div class="card-title">{{ galleryTitles[card.id] }}</div>
            <span class="tag" :class="card.color">{{ card.topic }}</span> {{ card.kind }}
            <span class="expand" aria-hidden="true">⤢</span>
          </div>
        </button>
      </li>
    </ul>
    <dialog ref="detail" class="detail" aria-labelledby="detail-title" @close="reset" @keydown.esc.prevent.stop="detail?.close()">
      <header v-if="current" class="detail-header">
        <h2 id="detail-title">{{ galleryTitles[current] }}</h2>
        <div v-if="current === 'look_up_order'" class="doc-toggle" role="group" aria-label="Example format">
          <button type="button" :aria-pressed="!showApi" @click="showSequence">Sequence</button>
          <button type="button" :aria-pressed="showApi" @click="showOpenApi">OpenAPI docs</button>
        </div>
        <button ref="exampleClose" class="close" type="button" aria-label="Close example" @click="detail?.close()">×</button>
      </header>
      <div v-show="!showApi" ref="viewport" class="viewport" :tabindex="scrollable ? 0 : undefined"
        :aria-label="scrollable ? 'Scroll diagram' : undefined" @scroll="measureScroll">
        <div ref="stage" class="large-figure"></div>
      </div>
      <GalleryApi v-if="showApi" />
      <footer>
        <span v-if="!showApi && moreBelow" class="scroll-hint">Scroll for more ↓</span>
        <button class="secondary" type="button" @click="detail?.close()">← Gallery</button>
      </footer>
    </dialog>
  </main>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'
import GalleryDiagram from './GalleryDiagram.vue'
import GalleryApi from './GalleryApi.vue'
import { galleryTitles, type GalleryCard, type WelcomeExample } from './events'

defineProps<{ canReturn?: boolean; error?: string }>()
const emit = defineEmits<{ example: [WelcomeExample]; return: [] }>()
const stage = ref<HTMLElement>()
const viewport = ref<HTMLElement>()
const scrollable = ref(false)
const moreBelow = ref(false)
const detail = ref<HTMLDialogElement>()
let visibleArea: IntersectionObserver | undefined
let size: ResizeObserver | undefined

function measureScroll() {
  const el = viewport.value
  if (!el) return
  scrollable.value = el.scrollHeight > el.clientHeight + 1
  moreBelow.value = el.scrollHeight > el.clientHeight + el.scrollTop + 1
}

// The Forge global-page iframe can be taller than the Confluence viewport.
// Only the intersecting rectangle is available across the origin boundary.
function fitDetail(dialog: HTMLDialogElement) {
  visibleArea = new IntersectionObserver(([entry]) => {
    const { top, height } = entry.intersectionRect
    if (!height) return
    dialog.style.setProperty('--center', (top + height / 2) + 'px')
    dialog.style.setProperty('--available', Math.floor(height * 0.94) + 'px')
  }, { threshold: Array.from({ length: 101 }, (_, n) => n / 100) })
  visibleArea.observe(document.documentElement)
  size = new ResizeObserver(measureScroll)
  size.observe(viewport.value!)
  size.observe(stage.value!)
}

function stopMeasuring() {
  visibleArea?.disconnect()
  size?.disconnect()
}
onBeforeUnmount(stopMeasuring)
const exampleClose = ref<HTMLButtonElement>()
const current = ref<GalleryCard>()
const showApi = ref(false)
let opener: HTMLElement | null = null

const cards = [
  { id: 'payment_to_shipping', topic: 'Business', kind: 'Mermaid flowchart', color: 'blue' },
  { id: 'one_login_two_apps', topic: 'Identity', kind: 'Mermaid flowchart', color: 'purple' },
  { id: 'store_services', topic: 'Systems', kind: 'draw.io architecture diagram', color: 'green' },
  { id: 'look_up_order', topic: 'API', kind: 'ZenUML sequence diagram · OpenAPI docs', color: 'purple' },
  { id: 'order_status', topic: 'Orders', kind: 'Mermaid state diagram', color: 'blue' },
  { id: 'product_release', topic: 'Planning', kind: 'Mermaid Gantt chart', color: 'green' },
] as const

async function open(id: GalleryCard, event: MouseEvent) {
  if (current.value) return
  opener = event.currentTarget as HTMLElement
  current.value = id
  await nextTick()
  detail.value?.showModal()
  if (detail.value?.open) {
    viewport.value!.scrollTop = 0
    fitDetail(detail.value)
    exampleClose.value?.focus({ preventScroll: true })
    emit('example', id)
  }
}

function showSequence() {
  if (!showApi.value) return
  showApi.value = false
  emit('example', 'look_up_order')
}

function showOpenApi() {
  if (showApi.value) return
  showApi.value = true
  emit('example', 'order_openapi')
}

function reset() {
  stopMeasuring()
  current.value = undefined
  showApi.value = false
  opener?.focus()
  opener = null
}
</script>

<style scoped>
.gallery { max-width: 1250px; margin: auto; padding: 32px 28px 45px; color: #172b4d; font: 16px/1.5 system-ui, sans-serif; }
header { display: flex; align-items: start; justify-content: space-between; gap: 12px; margin-bottom: 28px; }
h1, h2 { margin: 0; line-height: 1.25; letter-spacing: -.02em; }
h1 { font-weight: 750; font-size: 30px; }
h2 { font-weight: 700; font-size: 23px; }
p { margin: 10px 0 0; color: #42526e; }
button { cursor: pointer; font: inherit; }
button:focus-visible { outline: 2px solid #0055ba; outline-offset: 3px; }
.cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 19px; padding: 0; margin: 0; list-style: none; }
.card { display: block; width: 100%; height: 100%; text-align: left; padding: 0; border: 1px solid #d4deeb; border-radius: 12px; box-shadow: 0 1px 3px #18345714; background: #fff; overflow: hidden; color: inherit; }
.card:hover { border-color: #478ce9; box-shadow: 0 2px 7px #18345722; }
.blue { --thumbnail: #f4f8fd; --tag: #e8f1ff; --ink: #164b8c; }
.purple { --thumbnail: #f9f7fd; --tag: #eee7fc; --ink: #563598; }
.green { --thumbnail: #f3faf9; --tag: #d9f1eb; --ink: #075d53; }
.thumbnail { height: 185px; background: var(--thumbnail); padding: 10px; }
.caption { position: relative; min-height: 67px; padding: 11px 31px 11px 13px; color: #42526e; font-size: 13px; border-top: 1px solid #e2e9f2; }
.card-title { font-size: 17px; font-weight: 700; color: #172b4d; margin-bottom: 7px; }
.tag { display: inline-block; border-radius: 3px; padding: 1px 6px; margin-right: 5px; background: var(--tag); color: var(--ink); font-size: 12px; }
.expand { position: absolute; right: 12px; top: 14px; font-size: 18px; }
.secondary, .close { background: #fff; color: #344563; border: 1px solid #bdcadd; border-radius: 5px; padding: 6px 11px; white-space: nowrap; }
.secondary:hover, .close:hover { background: #edf4fe; }
.detail { padding: 24px; border: 1px solid #d4deeb; border-radius: 13px; color: inherit; width: min(780px, 85%); max-height: 85vh; box-sizing: border-box; }
.detail[open] {
  display: flex;
  flex-direction: column;
  inset-block: var(--center, 50%) auto;
  margin-block: 0;
  transform: translateY(-50%);
  max-height: min(94vh, var(--available, 94vh));
}
.viewport { overflow: auto; min-height: 0; }
.viewport:focus-visible { outline: 2px solid #0055ba; outline-offset: 2px; }
.scroll-hint { margin-right: auto; align-self: center; font-size: 14px; color: #44546f; }
.detail::backdrop { background: #152d4db3; }
.detail-header { align-items: center; }
.detail-header h2 { flex: 1; }
.doc-toggle { display: flex; padding: 3px; background: #eaf0f7; border-radius: 6px; white-space: nowrap; }
.doc-toggle button { padding: 4px 8px; border: 0; border-radius: 4px; background: transparent; color: #344563; font-size: 14px; }
.doc-toggle button[aria-pressed="true"] { background: #fff; color: #0055ba; font-weight: 650; }
.large-figure { height: min(390px, 50vh); background: #f5f8fc; padding: 16px; border-radius: 7px; }
footer { display: flex; justify-content: flex-end; padding-top: 16px; }
</style>
