<template>
  <section class="welcome" aria-labelledby="welcome-title" @keydown.tab="wrapFocus">
    <div class="copy">
      <h1 id="welcome-title" ref="title" tabindex="-1" @keydown.space.prevent>Welcome to ZenUML Lite</h1>
      <p>Your team added ZenUML to Confluence.</p>
      <p>Keep diagrams and API details on the same page as your team’s decisions.</p>
      <p>A macro is a content block.</p>
      <p class="instruction">
        Type <span class="command" aria-label="/ZenUML"><kbd>/</kbd><kbd>ZenUML</kbd></span>
        in the editor to insert one.
      </p>
      <button ref="galleryButton" class="primary" type="button" :disabled="busy" @click="$emit('gallery')">
        View more diagrams <span aria-hidden="true">→</span>
      </button>
      <p class="where">Go to Apps → ZenUML Diagram Gallery anytime.</p>
      <p v-if="error" role="status">{{ error }}</p>
    </div>
    <div class="examples">
      <button
        class="close" type="button" aria-label="Close welcome" :disabled="busy"
        @click="$emit('dismiss', $event.detail === 0 ? 'close_button_keyboard' : 'close_button_pointer')"
      >×</button>
      <div class="tabs" role="tablist" aria-label="Diagram previews" @keydown="navigateTabs">
        <button
          v-for="tab in tabs" :id="`preview-tab-${tab}`" :key="tab" role="tab" type="button"
          :aria-controls="`preview-panel-${tab}`" :aria-selected="selected === tab"
          :tabindex="selected === tab ? 0 : -1" @click="select(tab)"
        >
          <img :src="previews[tab].icon" alt="" />{{ welcomeTabs[tab] }}
        </button>
      </div>
      <div
        v-for="tab in tabs" :id="`preview-panel-${tab}`" :key="tab" v-show="selected === tab"
        class="paper" role="tabpanel" :aria-labelledby="`preview-tab-${tab}`"
      >
        <h2>{{ previews[tab].title }}</h2>
        <div class="rule start" aria-hidden="true"></div>
        <div class="macro">
          <header>{{ previews[tab].macro }}<span aria-hidden="true">✎</span></header>
          <div class="macro-body">
            <img v-if="selected === tab" :src="previews[tab].src" :alt="previews[tab].alt" width="840" height="236" />
          </div>
        </div>
        <div class="rule end" aria-hidden="true"></div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import mermaidPreview from './previews/mermaid.png?no-inline'
import drawioPreview from './previews/drawio.png?no-inline'
import openapiPreview from './previews/openapi.png?no-inline'
import { galleryTitles, welcomeTabs, type WelcomeClose, type WelcomeTab } from './events'
import mermaidLogo from '@/components/InsertHint/logos/mermaid.svg'
import drawioLogo from '@/components/InsertHint/logos/drawio.svg'
import openapiLogo from '@/components/InsertHint/logos/swagger.svg'

const props = defineProps<{ busy?: boolean; error?: string; initialTab?: WelcomeTab }>()
const emit = defineEmits<{
  select: [WelcomeTab]
  dismiss: [WelcomeClose]
  gallery: []
}>()
const galleryButton = ref<HTMLButtonElement>()
const title = ref<HTMLHeadingElement>()
const tabs = ['mermaid', 'drawio', 'openapi'] as const
const selected = ref<WelcomeTab>(props.initialTab ?? 'mermaid')
const previews = {
  mermaid: {
    src: mermaidPreview, alt: 'Ship paid orders that are in stock. Backorder the rest.',
    icon: mermaidLogo, title: galleryTitles.payment_to_shipping, macro: 'Diagram · Mermaid',
  },
  drawio: {
    src: drawioPreview, alt: 'The gateway routes requests to Catalog and Order API, backed by Products and Orders.',
    icon: drawioLogo, title: galleryTitles.store_services, macro: 'Graph · draw.io',
  },
  openapi: {
    src: openapiPreview, alt: 'GET /orders/{id} retrieves an order. POST /orders creates one.',
    icon: openapiLogo, title: galleryTitles.look_up_order, macro: 'OpenAPI / Swagger',
  },
}

function select(tab: WelcomeTab) {
  if (selected.value === tab || props.busy) return
  selected.value = tab
  emit('select', tab)
}

function navigateTabs(event: KeyboardEvent) {
  const current = tabs.indexOf(selected.value)
  const next = {
    ArrowLeft: (current + tabs.length - 1) % tabs.length,
    ArrowRight: (current + 1) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
  }[event.key]
  if (next === undefined || props.busy) return
  event.preventDefault()
  select(tabs[next])
  document.getElementById(`preview-tab-${tabs[next]}`)?.focus()
}

// Keep Tab inside the modal iframe, including at its two document boundaries.
function wrapFocus(event: KeyboardEvent) {
  const tab = document.getElementById(`preview-tab-${selected.value}`)
  const first = galleryButton.value
  if (!first || !tab || props.busy) return
  if (event.shiftKey ? event.target !== first && event.target !== title.value : event.target !== tab) return
  event.preventDefault()
  const destination = event.shiftKey ? tab : first
  destination.focus()
}

function escape(event: KeyboardEvent) {
  if (event.key === 'Escape' && !props.busy) {
    event.preventDefault()
    event.stopPropagation()
    emit('dismiss', 'escape')
  }
}
onMounted(() => {
  title.value?.focus({ preventScroll: true })
  window.addEventListener('keydown', escape)
})
onBeforeUnmount(() => window.removeEventListener('keydown', escape))
</script>

<style scoped>
.welcome { min-height: 100vh; display: grid; grid-template-columns: 47% 53%; background: #fff; color: #172b4d; font: 16px/1.5 system-ui, sans-serif; }
.copy { padding: 39px 32px; }
h1 { font-weight: 750; font-size: clamp(24px, 3.1vw, 36px); line-height: 1.2; letter-spacing: -.025em; margin: 0 0 24px; }
p { margin: 0 0 14px; color: #344563; }
.instruction { margin: 22px 0; }
.command { display: inline-flex; gap: 5px; vertical-align: middle; white-space: nowrap; }
kbd { display: inline-block; background: #f2f6fc; border: 1px solid #adbed5; border-radius: 6px; padding: 1px 10px; box-shadow: 0 2px 0 #c9d6e5; color: #173659; font: 700 18px/1.6 system-ui, sans-serif; }
kbd:first-child { color: #0055ba; background: #e5effe; font-size: 20px; }
button { font: inherit; cursor: pointer; }
button:focus-visible { outline: 2px solid #0055ba; outline-offset: 3px; }
.primary { color: white; background: #0c66e4; border: 0; border-radius: 7px; padding: 10px 15px; font-weight: 650; }
.primary:hover { background: #0055ba; }
.primary span { margin-left: 7px; }
.where { margin: 14px 0 0; font-size: 13px; }
.examples { position: relative; display: flex; flex-direction: column; justify-content: center; gap: 19px; padding: 45px 19px 27px; background: #e8f0fd; }
.close { position: absolute; right: 14px; top: 8px; padding: 0 8px; background: transparent; color: #344563; border: 0; border-radius: 4px; font-size: 25px; }
.close:hover { background: #d8e6f8; }
.tabs { display: flex; gap: 5px; border-bottom: 1px solid #bacce6; }
.tabs button { display: flex; justify-content: center; align-items: center; gap: 6px; flex: 1; padding: 8px 0; color: #344563; border: 0; border-bottom: 3px solid transparent; background: transparent; white-space: nowrap; font-size: 15px; }
.tabs button[aria-selected="true"] { color: #0055ba; border-color: #0c66e4; font-weight: 700; }
.tabs img { width: 20px; height: 20px; }
.paper { border-radius: 12px; background: #fff; padding: 17px; box-shadow: 0 6px 17px #1834571a; }
h2 { font-weight: 700; font-size: 20px; letter-spacing: -.02em; line-height: 1.2; margin: 0; }
.rule { height: 5px; background: #dee5ee; border-radius: 9px; margin: 12px 0 16px; }
.rule.start { width: 67%; }
.rule.end { width: 82%; margin: 15px 0 3px; }
.macro { border: 2px solid #1c6deb; border-radius: 6px; overflow: hidden; }
.macro header { display: flex; justify-content: space-between; color: #0754a3; font-size: 13px; font-weight: 700; background: #e8f1fd; padding: 5px 8px; }
/* Reserve the same 420 × 118 drawing area for all three rendered previews. */
.macro-body img { display: block; width: 100%; height: auto; }
.macro-body {
  /* Set width first so min-height cannot widen the drawing beyond its frame. */
  box-sizing: content-box;
  --inset: 7px;
  width: calc(100% - 2 * var(--inset));
  grid-template-columns: minmax(0, 1fr);
  aspect-ratio: 420 / 118;
  padding: var(--inset);
  min-height: 106px;
  display: grid;
  align-content: center;
}
@media (max-width: 880px) {
  .copy { padding: 20px; }
  .welcome { font-size: 15px; line-height: 1.4; }
  h1 { margin-bottom: 16px; }
  .instruction { margin: 16px 0; }
  .examples { padding-inline: 12px; }
  .paper { padding: 12px; }
  .tabs button { font-size: 14px; gap: 4px; }
  h2 { font-size: 18px; }
}
@media (max-width: 599px) {
  .welcome { position: relative; grid-template-columns: minmax(0, 1fr); }
  .copy { padding: 20px; }
  h1 { padding-right: 30px; }
  .examples { position: static; padding-block: 16px; gap: 12px; }
}
</style>
