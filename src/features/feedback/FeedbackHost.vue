<template>
  <div
    v-if="!shouldSuppressDuringExport || !exportOpen"
    data-testid="feedback-edge"
    class="feedback-edge"
    :class="{ revealed, nudging, round: inEditor, 'report-bug': commentsEnabled }"
    @mouseenter="reveal(true)"
    @mouseleave="reveal(false)"
    @focusin="reveal(true)"
    @focusout="reveal(false)"
  >
    <button
      data-testid="feedback-trigger"
      class="edge-trigger"
      type="button"
      :aria-label="commentsEnabled ? 'Report a bug' : 'Send feedback'"
      @click="openFeedback"
    >
      <BugAntIcon v-if="commentsEnabled" aria-hidden="true" />
      <ChatBubbleOvalLeftEllipsisIcon v-else aria-hidden="true" />
      <span v-if="!inEditor">{{ commentsEnabled ? 'Report a bug' : 'Feedback' }}</span>
    </button>
    <span v-if="inEditor" data-testid="feedback-tooltip" class="round-tooltip" aria-hidden="true">Send feedback</span>
  </div>
  <div v-if="dialogOpen && context.surface !== 'viewer'" class="feedback-overlay">
    <FeedbackDialog
      :context="context"
      :submit="transport.submit"
      :handoff="transport.handoff"
      :capture-current-view="captureCurrentView ?? captureFeedbackSurface"
      @close="closeDialog"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import BugAntIcon from '@heroicons/vue/24/outline/BugAntIcon'
import ChatBubbleOvalLeftEllipsisIcon from '@heroicons/vue/24/outline/ChatBubbleOvalLeftEllipsisIcon'
import { openModal } from '@/model/globals/forgeGlobal'
import EventBus from '@/EventBus'
import { getSessionReplayId, registerAnalyticsSuperProperties, trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import FeedbackDialog from './FeedbackDialog.vue'
import { captureFeedbackSurface } from './feedbackCapture'
import { serveFeedbackCapture } from './feedbackBridge'
import { feedbackAnalyticsProperties, type FeedbackContext } from './feedbackSession'
import { createFeedbackTransport } from './feedbackTransport'
import type { CommentsStore } from '@/features/diagramComments/commentsStore'

const props = withDefaults(defineProps<{
  context: FeedbackContext
  openViewModal?: typeof openModal
  captureCurrentView?: typeof captureFeedbackSurface
  suppressDuringExport?: boolean
  /**
   * Diagram comments (#1047, pins), viewer surface only. When the reader may
   * comment, the viewer header has the Comment button (Figma 07.10) and this
   * one is called "Report a bug".
   */
  comments?: CommentsStore | null
}>(), {
  suppressDuringExport: true,
  comments: null,
})

const commentsEnabled = computed(() => !!props.comments?.canComment)

// Inside an editor the trigger is a small round button in the bottom-right
// corner (Figma 03.06 v2, option C): it never grows over the editor's own
// controls, and each editor moves it clear of its chrome (see feedbackDock.ts).
const inEditor = props.context.surface === 'editor'
const revealed = ref(false)
const nudging = ref(false)
const dialogOpen = ref(false)
const exportOpen = ref(false)
const transport = createFeedbackTransport()
const shouldSuppressDuringExport = props.suppressDuringExport
let observer: MutationObserver | undefined
let stopCaptureServer: (() => void) | undefined
let nudgeOpenTimer: ReturnType<typeof setTimeout> | undefined
let nudgeCloseTimer: ReturnType<typeof setTimeout> | undefined
const DISCOVERY_KEY = 'zenuml.feedback-trigger-discovered.v1'

function reveal(value: boolean) {
  if (!inEditor) revealed.value = value
}

function scheduleDiscoveryNudge() {
  if (inEditor) return
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  try {
    if (window.localStorage.getItem(DISCOVERY_KEY)) return
    window.localStorage.setItem(DISCOVERY_KEY, '1')
  } catch {
    // Storage can be unavailable in restricted Forge contexts; the nudge is non-essential.
    return
  }
  nudgeOpenTimer = setTimeout(() => { nudging.value = true }, 600)
  nudgeCloseTimer = setTimeout(() => { nudging.value = false }, 2400)
}

function inspectExport() {
  exportOpen.value = !!document.querySelector('.export-modal-backdrop')
}

// ADR-0013 release 3, Figma 03.09 R1: "Send feedback" on the refused notice.
const onOpenFeedbackRequest = () => { void openFeedback() }

onMounted(() => {
  EventBus.$on('open-feedback', onOpenFeedbackRequest)
  scheduleDiscoveryNudge()
  inspectExport()
  observer = new MutationObserver(inspectExport)
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] })
})
onBeforeUnmount(() => {
  EventBus.$off('open-feedback', onOpenFeedbackRequest)
  observer?.disconnect()
  stopCaptureServer?.()
  clearTimeout(nudgeOpenTimer)
  clearTimeout(nudgeCloseTimer)
})

async function openFeedback() {
  trackAnalyticsEvent('feedback_report_opened', feedbackAnalyticsProperties(props.context))
  if (props.context.surface !== 'viewer') {
    dialogOpen.value = true
    return
  }
  const feedbackToken = crypto.randomUUID()
  // trackAnalyticsEvent above starts the viewer recording once init settles;
  // the helper waits for that, then reads the replay id for the modal to echo.
  void registerAnalyticsSuperProperties({ feedback_token: feedbackToken })
  const viewerReplayId = await getSessionReplayId()
  stopCaptureServer?.()
  if (typeof BroadcastChannel !== 'undefined') {
    stopCaptureServer = serveFeedbackCapture(feedbackToken, props.captureCurrentView ?? captureFeedbackSurface)
  }
  await (props.openViewModal ?? openModal)({
    resource: 'main',
    size: 'medium',
    context: {
      macroMode: 'feedback',
      feedbackToken,
      ...(viewerReplayId ? { viewerReplayId } : {}),
      feedbackContext: props.context,
    },
    onClose: () => stopCaptureServer?.(),
  })
}

function closeDialog() { dialogOpen.value = false }
</script>

<style scoped>
.feedback-edge { position: fixed; z-index: 10002; right: 0; top: 50%; height: 40px; transform: translateY(-50%); overflow: visible; display: flex; justify-content: flex-end; }
.edge-trigger { width: 32px; height: 40px; padding: 0 0 0 8px; border: 0; border-radius: 6px 0 0 6px; background: #4b5563; color: #fff; font: 600 13px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; overflow: hidden; transition: width 150ms ease; cursor: pointer; display: flex; flex: none; align-items: center; justify-content: flex-start; gap: 8px; box-shadow: 0 2px 8px rgba(0,0,0,.20); }
.edge-trigger svg { width: 16px; height: 16px; flex: none; }.edge-trigger span { white-space: nowrap; opacity: 0; transition: opacity 150ms ease; }
.feedback-edge:hover .edge-trigger, .feedback-edge.revealed .edge-trigger, .feedback-edge.nudging .edge-trigger, .edge-trigger:focus-visible { width: 104px; }
.feedback-edge.report-bug:hover .edge-trigger, .feedback-edge.report-bug.revealed .edge-trigger, .feedback-edge.report-bug .edge-trigger:focus-visible { width: 124px; }
.feedback-edge:hover .edge-trigger span, .feedback-edge.revealed .edge-trigger span, .feedback-edge.nudging .edge-trigger span, .edge-trigger:focus-visible span { opacity: 1; }
.edge-trigger:focus-visible { outline: 0; box-shadow: 0 2px 8px rgba(0,0,0,.20), inset 0 0 0 2px #fff, inset 0 0 0 4px #2563eb; }
/* Editor: 32px round button in the bottom-right corner; the editor publishes the offsets (feedbackDock.ts). */
/* More owns the viewer chrome while open. The floating feedback edge
   otherwise sits over the same pixels in narrow or short macro frames. */
:global(body:has(.viewer-frame--menu-open) .feedback-edge:not(.round)) { visibility: hidden; }
/* Keep the review dialog and expanded error details clear. AI Chat hides the error bar
   without unmounting it, so Feedback is still available in chat. */
:global(body:has(.code-diff-overlay.read-only) .feedback-edge.round),
:global(body:has(#syntax-error-box .error-container):not(:has(.ai-chat-panel-container)) .feedback-edge.round) { display: none; }
.feedback-edge.round { top: auto; right: var(--zenuml-feedback-right, 16px); bottom: max(var(--zenuml-feedback-bottom, 16px), var(--zenuml-feedback-clear-bottom, 0px)); height: 32px; transform: none; align-items: center; }
.feedback-edge.round .edge-trigger { width: 32px; height: 32px; padding: 0; justify-content: center; border: 1px solid #dfe1e6; border-radius: 50%; background: #fff; color: #44546f; box-shadow: 0 1px 4px rgba(9,30,66,.18); box-sizing: border-box; transition: background-color 150ms ease; }
.feedback-edge.round .edge-trigger svg { width: 18px; height: 18px; }
.feedback-edge.round:hover .edge-trigger { width: 32px; background: #f1f2f4; }
.feedback-edge.round .edge-trigger:focus-visible { width: 32px; box-shadow: 0 0 0 2px #fff, 0 0 0 4px #2563eb; }
.round-tooltip { position: absolute; right: 40px; top: 50%; transform: translateY(-50%); padding: 6px 8px; border-radius: 4px; background: #172b4d; color: #fff; font: 500 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity 150ms ease; }
.feedback-edge.round:hover .round-tooltip, .feedback-edge.round:focus-within .round-tooltip { opacity: 1; }
.feedback-overlay { position: fixed; z-index: 10001; inset: 0; display: flex; align-items: center; justify-content: flex-end; padding: 24px clamp(24px, 6vw, 80px); box-sizing: border-box; background: rgba(0,0,0,.5); }
@media (max-width: 760px) { .feedback-overlay { justify-content: center; padding: 16px; } }
@media (prefers-reduced-motion: reduce) { .edge-trigger,.edge-trigger span,.round-tooltip { transition: none; } }
</style>
