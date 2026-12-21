<template>
  <section v-if="session.state.candidate" class="repair-suggestion" aria-label="Suggested fix" data-testid="repair-suggestion">
    <header v-if="session.state.phase === 'ready'" class="repair-suggestion-header">
      <div><strong>Suggested fix</strong><span>{{ summary }}</span></div>
      <div class="repair-suggestion-actions">
        <button type="button" @click="session.openDiff">View changes</button>
        <button type="button" @click="session.dismiss">Dismiss</button>
        <button type="button" class="repair-primary" :disabled="session.state.applying" @click="session.apply">Apply fix</button>
      </div>
    </header>
    <div class="repair-preview">
      <RepairPreview :key="session.state.sessionId" :code="session.state.candidate" :type="session.type.value"
        @ready="session.previewReady(session.state.sessionId)" @failed="session.previewFailed(session.state.sessionId)" />
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { useStore } from 'vuex';
import { getRepairSession } from './session';
import { buildDiffRows } from '@/components/CodeDiff/diffRows';
import RepairPreview from './RepairPreview.vue';
const session = getRepairSession(useStore());
const summary = computed(() => {
  const count = buildDiffRows(session.state.original, session.state.candidate).rows.filter(row => row.hasChange).length;
  return count === 1 ? '1 line updated' : count + ' lines updated';
});
</script>
<style scoped>
.repair-suggestion { display:flex; flex-direction:column; height:100%; min-height:260px; background:#fff; }
.repair-suggestion-header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; padding:16px 20px; font-size:13px; border-bottom:1px solid #e5e7eb; }
.repair-suggestion-header strong { font-size:16px; color:#172b4d; }
.repair-suggestion-header span { display:block; margin-top:4px; color:#64748b; }
.repair-suggestion-actions { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
button { background:transparent; border:0; padding:8px 10px; color:#2563eb; border-radius:4px; cursor:pointer; font:inherit; }
button:focus-visible { outline:2px solid #2563eb; outline-offset:2px; }
button:disabled { opacity:.5; cursor:default; }
.repair-primary { background:#2563eb; color:white; }
.repair-preview { flex:1; min-height:0; position:relative; overflow:auto; }
</style>
