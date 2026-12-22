<template>
  <VersionHistory v-if="inPlace && browsing" :client="client" surface="fullscreen" :link-base="linkBase" :initial="initial" @close="finish" />
  <Teleport to="body">
    <div v-if="message" class="version-notice" role="status">
      <CheckCircleIcon v-if="!failed" />
      <span>{{ message }}</span>
      <button v-if="undo" :disabled="busy" @click="undoRestore">Undo</button>
      <button aria-label="Dismiss notice" :disabled="busy" @click="emit('done')"><XMarkIcon /></button>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, shallowRef } from 'vue'
import { CheckCircleIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { openModal } from '@/model/globals/forgeGlobal'
import { attributionFromCustomContent } from '@/model/DiagramAttribution'
import { publishDiagramAttribution, publishLoadedDiagram } from '@/utils/viewerLoadOutcome'
import { versionHistory, viewerDiagram, VersionHistoryError, type HistoryClient, type RestoreReceipt } from '@/utils/versionHistory'
import type { AnalyticsProperties } from '@/utils/analytics/types'
import { historyProperties, restoreFailureReason, trackHistory } from './versionHistoryAnalytics'
import type { VersionSelection } from '@/features/diagramLink/versionLink'
import VersionHistory from './VersionHistory.vue'

const props = defineProps<{ contentId: string, inPlace: boolean, readOnly: boolean, client?: HistoryClient, initial?: VersionSelection, linkBase?: string }>()
const emit = defineEmits<{ done: [] }>()
const client = props.client ?? versionHistory(props.contentId, props.readOnly)
const browsing = ref(true)
const message = ref('')
const busy = ref(false)
const failed = ref(false)
const undo = shallowRef<{ receipt: RestoreReceipt, properties: AnalyticsProperties }>()
let disposed = false

function error(msg: string) {
  failed.value = true
  message.value = msg
}

async function refresh(receipt: RestoreReceipt, undone: boolean) {
  try {
    const latest = await client.read()
    if (disposed) return
    if (latest.version.number < receipt.version) throw new VersionHistoryError('changed')
    publishLoadedDiagram(viewerDiagram(latest))
    publishDiagramAttribution(attributionFromCustomContent(latest))
    if (latest.version.number !== receipt.version) {
      error('A newer version has been saved. Showing the latest version.')
      return
    }
    if (!undone) {
      undo.value = {
        receipt,
        properties: historyProperties(props.inPlace ? 'fullscreen' : 'viewer', latest, receipt.previous),
      }
    }
    message.value = undone ? 'Restore undone.' : `Restored version ${receipt.restored} as version ${receipt.version}.`
  } catch {
    error('Version saved. Refresh the page to see the latest diagram.')
  }
}

async function finish(receipt?: RestoreReceipt) {
  if (disposed || !browsing.value) return
  browsing.value = false
  if (!receipt || receipt.contentId !== props.contentId) {
    emit('done')
    return
  }
  await refresh(receipt, false)
}
async function undoRestore() {
  if (busy.value || !undo.value) return
  busy.value = true
  failed.value = false
  const pending = undo.value
  try {
    // Confluence can inherit the previous revision's message when the PUT omits it.
    const result = await client.restore(pending.receipt.previous, pending.receipt.version, 'Undid restore')
    void trackHistory('version_restore_undone', {
      ...pending.properties, restore_action: 'undo', saved_version_number: result.version,
    })
    undo.value = undefined
    await refresh(result, true)
  } catch (e) {
    void trackHistory('version_restore_failed', {
      ...pending.properties, restore_action: 'undo', failure_reason: restoreFailureReason(e),
    })
    if (e instanceof VersionHistoryError && e.reason === 'changed') {
      undo.value = undefined
      error('The diagram changed. Reopen Version history to review the latest changes.')
    } else error('Could not undo this restore. Check your edit access and try again.')
  } finally { busy.value = false }
}
onMounted(async () => {
  if (props.inPlace) return
  try {
    await openModal({
      resource: 'main', size: 'fullscreen', onClose: finish,
      closeOnEscape: false, closeOnOverlayClick: false,
      context: {
        macroMode: 'versions', customContentId: props.contentId, readOnly: props.readOnly,
        ...(props.initial && { initial: props.initial }),
        ...(props.linkBase && { linkBase: props.linkBase }),
      },
    })
  } catch { error('Could not open version history. Please try again.') }
})
onBeforeUnmount(() => { disposed = true })
</script>

<style scoped>
.version-notice {
  position: fixed; bottom: 12px; left: 50%; transform: translateX(-50%); z-index: 10000;
  display: flex; align-items: center; gap: 12px; background: #fff; color: #172b4d; font: 14px/20px Inter, sans-serif;
  border: 1px solid #dfe2e8; box-shadow: 0 4px 16px #091e4233; border-radius: 8px; padding: 8px 12px;
  box-sizing: border-box; width: max-content; max-width: calc(100% - 24px);
}
.version-notice svg { width: 20px; height: 20px; flex: none; color: #216e4e; }
.version-notice button { border: none; padding: 6px; background: none; font: inherit; color: #0052cc; font-weight: 600; cursor: pointer; }
.version-notice button:hover { background: #f1f2f4; }
.version-notice button svg { display: block; color: #44546f; width: 16px; height: 16px; }
</style>
