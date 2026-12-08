<template>
  <section
    class="ihs"
    data-testid="insert-hint-strip"
    aria-label="Add a diagram or API spec to this page"
    :data-expanded="expanded ? 'true' : 'false'"
    :data-height="height"
    :style="{ height: `${height}px` }"
  >
    <div class="ihs-bar" data-testid="insert-hint-strip-bar">
      <p class="ihs-sentence">
        Type
        <kbd class="ihs-chip" data-testid="insert-hint-strip-key">/</kbd>
        <kbd class="ihs-chip" data-testid="insert-hint-strip-word">{{ word }}</kbd>
        in your page. Press Enter.
      </p>
      <div class="ihs-right">
        <span class="ihs-or">Or make:</span>
        <button
          v-for="tab in otherTabs"
          :key="tab.id"
          class="ihs-link"
          type="button"
          data-testid="insert-hint-strip-link"
          @click="pick(tab.id)"
        >{{ tab.title }}</button>
        <button
          class="ihs-toggle"
          type="button"
          data-testid="insert-hint-strip-toggle"
          :aria-expanded="expanded"
          @click="toggle"
        >{{ expanded ? '▲ Hide' : '▶ Show me' }}</button>
        <button class="ihs-close" type="button" aria-label="Dismiss" @click="emit('dismiss')">
          <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
            <path d="M1 1l6 6M7 1L1 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
          </svg>
        </button>
      </div>
    </div>
    <InsertHintBanner
      v-if="expanded"
      :initial-tab="tabId"
      :show-close="false"
      :reduced-motion="reducedMotion"
      @tab-change="onInnerTabChange"
      @replay="(p) => emit('replay', p)"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import InsertHintBanner from './InsertHintBanner.vue';
import { INSERT_HINT_TABS, type InsertHintSwitchSource, type InsertHintTabId } from './insertHintTabs';

/**
 * Insert hint, one-line strip (2026-12-02, direction A). Default: a 64 px
 * sentence, "Type [/] [mermaid] in your page. Press Enter.", with the other two
 * macro names as links. "Show me" opens the animated banner below the strip;
 * "Hide" closes it. One close control only: the inner banner's X is off.
 *
 * Height: the Forge pageBanner iframe auto-sizes to its content, so the 64 px
 * bar plus the 192 px banner (when open) is the height; the root also sets it
 * explicitly. Like the banner, this component sends no analytics and makes no
 * Forge calls; the host wires `shown`, `tab-change`, `expand`, `replay` and
 * `dismiss`. The inner banner's own `shown` is not forwarded.
 */
const BAR_HEIGHT = 64;
const BANNER_HEIGHT = 192;

const props = withDefaults(
  defineProps<{
    initialTab?: InsertHintTabId;
    /** Override `prefers-reduced-motion` for the expanded banner (Storybook and tests). */
    reducedMotion?: boolean;
    /** Start expanded (Storybook). */
    startExpanded?: boolean;
  }>(),
  { initialTab: 'mermaid', reducedMotion: undefined, startExpanded: false },
);

const emit = defineEmits<{
  shown: [];
  'tab-change': [payload: { tab: InsertHintTabId; source: InsertHintSwitchSource }];
  expand: [payload: { tab: InsertHintTabId }];
  replay: [payload: { tab: InsertHintTabId }];
  dismiss: [];
}>();

const tabId = ref<InsertHintTabId>(props.initialTab);
const expanded = ref(props.startExpanded);

const currentTab = computed(() => INSERT_HINT_TABS.find((t) => t.id === tabId.value) ?? INSERT_HINT_TABS[0]);
// "/mermaid" -> "mermaid": the chip shows the word after the slash.
const word = computed(() => currentTab.value.command.replace(/^\//, ''));
const otherTabs = computed(() => INSERT_HINT_TABS.filter((t) => t.id !== tabId.value));
const height = computed(() => (expanded.value ? BAR_HEIGHT + BANNER_HEIGHT : BAR_HEIGHT));

onMounted(() => emit('shown'));

function pick(id: InsertHintTabId) {
  tabId.value = id;
  emit('tab-change', { tab: id, source: 'click' });
}

function onInnerTabChange(p: { tab: InsertHintTabId; source: InsertHintSwitchSource }) {
  tabId.value = p.tab;
  emit('tab-change', p);
}

function toggle() {
  expanded.value = !expanded.value;
  // Only opening is an event; Hide is silent.
  if (expanded.value) emit('expand', { tab: tabId.value });
}
</script>

<style scoped>
.ihs {
  box-sizing: border-box;
  width: 100%;
  overflow: hidden;
  background: #f7f8f9;
  color: #172b4d;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, 'Fira Sans', 'Droid Sans', 'Helvetica Neue', sans-serif;
}
.ihs-bar {
  box-sizing: border-box;
  height: 64px;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 0 16px;
}
.ihs-sentence {
  margin: 0;
  font-size: 14px;
  line-height: 24px;
  white-space: nowrap;
}
.ihs-chip {
  display: inline-block;
  margin: 0 2px;
  padding: 1px 7px;
  border: 1px solid rgba(9, 30, 66, 0.25);
  border-radius: 4px;
  background: #ffffff;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 13px;
  line-height: 20px;
}
.ihs-right {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-left: auto;
  font-size: 13px;
}
.ihs-or { color: #44546f; }
.ihs-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: #0c66e4;
  font: inherit;
  cursor: pointer;
}
.ihs-link:hover { text-decoration: underline; }
.ihs-toggle {
  height: 28px;
  padding: 0 10px;
  border: 1px solid rgba(9, 30, 66, 0.25);
  border-radius: 4px;
  background: transparent;
  color: #172b4d;
  font: inherit;
  cursor: pointer;
  white-space: nowrap;
}
.ihs-toggle:hover { background: rgba(9, 30, 66, 0.06); }
.ihs-close {
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: #44546f;
  cursor: pointer;
}
.ihs-close:hover { background: rgba(9, 30, 66, 0.06); }
</style>
