<template>
  <div v-if="available" ref="root" class="repair-settings" @keydown.esc.stop="close">
    <button ref="trigger" type="button" class="repair-settings-trigger" aria-label="Editor settings" title="Editor settings"
      :aria-expanded="open" aria-controls="auto-repair-settings" @click="toggle">
      <Cog6ToothIcon aria-hidden="true" />
    </button>
    <div v-if="open" id="auto-repair-settings" class="repair-settings-popover">
      <label><span>Auto-repair pasted code</span><input ref="checkbox" type="checkbox" role="switch" :checked="autoRepairEnabled" @change="change" /></label>
      <p>Suggest fixes after pasting code.</p>
    </div>
  </div>
</template>
<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useStore } from 'vuex';
import Cog6ToothIcon from '@heroicons/vue/24/outline/Cog6ToothIcon';
import { isAiRepairEnabled } from '@/apis/aiTitleFeatureFlag';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { autoRepairEnabled, setAutoRepairEnabled } from './preferences';
import type { MacroTypeValue } from '@/utils/analytics/catalog';
const store = useStore();
const available = ref(false), open = ref(false);
const root = ref<HTMLElement>(), trigger = ref<HTMLButtonElement>(), checkbox = ref<HTMLInputElement>();
let disposed = false;
async function toggle() { open.value = !open.value; if (open.value) { await nextTick(); checkbox.value?.focus(); } }
function close() { open.value = false; trigger.value?.focus(); }
function change(event: Event) {
  const enabled = (event.target as HTMLInputElement).checked;
  setAutoRepairEnabled(enabled);
  trackAnalyticsEvent('ai_repair_auto_setting_changed', { feature_area:'ai', surface:'editor', macro_type:String(store.state.diagram.diagramType).toLowerCase() as MacroTypeValue, auto_repair_enabled:enabled });
}
function outside(event: MouseEvent) { if (!root.value?.contains(event.target as Node)) open.value = false; }
onMounted(async () => { document.addEventListener('pointerdown', outside); try { const enabled = await isAiRepairEnabled(); if (!disposed) available.value = enabled; } catch { /* fail closed */ } });
onBeforeUnmount(() => { disposed = true; document.removeEventListener('pointerdown', outside); });
</script>
<style scoped>
.repair-settings { position:relative; display:flex; align-items:center; }
.repair-settings-trigger { display:grid; place-items:center; width:28px; height:28px; border:0; border-radius:4px; background:transparent; color:#6b7280; cursor:pointer; }
.repair-settings-trigger svg { width:18px; height:18px; }
button:hover { background:#e5e7eb; }
button:focus-visible,input:focus-visible { outline:2px solid #2563eb; outline-offset:2px; }
.repair-settings-popover { position:absolute; top:36px; right:0; width:280px; padding:16px; border:1px solid #e5e7eb; border-radius:6px; background:white; box-shadow:0 4px 12px #172b4d12; z-index:20; color:#172b4d; font-size:13px; }
label { display:flex; align-items:center; justify-content:space-between; gap:16px; cursor:pointer; }
input { appearance:none; position:relative; width:32px; height:18px; flex-shrink:0; border-radius:10px; background:#cbd5e1; cursor:pointer; }
input::before { content:''; position:absolute; width:14px; height:14px; top:2px; left:2px; border-radius:50%; background:#fff; transition:transform .12s; }
input:checked { background:#2563eb; }
input:checked::before { transform:translateX(14px); }
p { margin:10px 0 0; color:#64748b; font-size:12px; }
</style>
