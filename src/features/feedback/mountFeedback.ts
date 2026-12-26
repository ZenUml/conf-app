import { createApp, h, shallowRef } from 'vue'
import store from '@/model/store2'
import { isDiagramCommentsEnabled } from '@/apis/aiTitleFeatureFlag'
import { getView } from '@/model/globals/forgeGlobal'
import FeedbackDialog from './FeedbackDialog.vue'
import FeedbackHost from './FeedbackHost.vue'
import { deriveFeedbackContext, feedbackSurfaceForContext } from './feedbackContext'
import { requestFeedbackCapture } from './feedbackBridge'
import { createFeedbackTransport } from './feedbackTransport'
import { registerAnalyticsSuperProperties } from '@/utils/analytics/trackAnalyticsEvent'
import type { FeedbackContext } from './feedbackSession'
import type { CommentsStore } from '@/features/diagramComments/commentsStore'
import { headerComments } from '@/features/diagramComments/headerEntry'

const HOST_ID = 'zenuml-feedback-host'

export function installFeedbackHost(forgeContext: Record<string, any>): void {
  if (!feedbackSurfaceForContext(forgeContext) || document.getElementById(HOST_ID)) return
  const container = document.createElement('div')
  container.id = HOST_ID
  document.body.appendChild(container)
  const context = deriveFeedbackContext(forgeContext, store.state.diagram)
  const comments = shallowRef<CommentsStore | null>(null)
  createApp({
    render: () => h(FeedbackHost, { context, comments: comments.value }),
  }).mount(container)
  if (context.surface === 'viewer') {
    // A permission-read failure is reported inside the gate. Anything else that
    // rejects (a chunk that failed to load) leaves comments off and is logged.
    void offerDiagramComments(forgeContext).then(
      started => {
        comments.value = started
        // The viewer header shows the Comment button (Figma 07.10); for a
        // read-only reader only the open count, which opens the list (F26).
        if (started) headerComments.value = started
      },
      error => console.error('[diagram comments] not started', error),
    )
  }
}

/**
 * Diagram comments (#1047, pins) start for a signed-in viewer. The flag is read
 * first: with it off, no comments code loads and no Confluence request is made.
 * Then the small gate chunk reads the reader's permissions; a reader who cannot
 * comment, or whose permission read failed, reads only (F26): pins, cards and
 * the list, no Comment button, reply box, Resolve or Move pin.
 * The page url is followed only past the gate: a comment's back-link clicked in
 * this tab does not reload the macro (F1).
 * Not in the Confluence page editor (`extension.isEditing`): the page there is
 * an unsaved edit, and a back-link would point at the editor.
 */
async function offerDiagramComments(forgeContext: Record<string, any>): Promise<CommentsStore | null> {
  if (!forgeContext.accountId || forgeContext.extension?.isEditing === true) return null
  if (!(await isDiagramCommentsEnabled())) return null
  const { passCommentGate } = await import('@/features/diagramComments/commentGate')
  const gate = await passCommentGate(forgeContext)
  if (!gate) return null
  const { followDiagramLinks } = await import('@/features/diagramLink/linkReveal')
  void followDiagramLinks(forgeContext)
  const { startDiagramComments } = await import('@/features/diagramComments/mountDiagramComments')
  return startDiagramComments(forgeContext, gate)
}

function isFeedbackContext(value: unknown): value is FeedbackContext {
  if (!value || typeof value !== 'object') return false
  const context = value as Partial<FeedbackContext>
  return typeof context.surface === 'string'
    && typeof context.hostModule === 'string'
    && typeof context.userAccountId === 'string'
    && typeof context.clientDomain === 'string'
    && typeof context.macroUuid === 'string'
    && typeof context.contentId === 'string'
    && typeof context.customContentId === 'string'
    && (context.customContentVersion === undefined || typeof context.customContentVersion === 'number')
}

export function mountFeedbackModal(forgeContext: Record<string, any>): boolean {
  const modal = forgeContext?.extension?.modal ?? {}
  if (modal.macroMode !== 'feedback' || !isFeedbackContext(modal.feedbackContext)) return false
  const container = document.getElementById('app')
  if (!container) throw new Error('Feedback modal root not found')
  const transport = createFeedbackTransport()
  const feedbackToken = typeof modal.feedbackToken === 'string' ? modal.feedbackToken : ''
  const captureCurrentView = feedbackToken && typeof BroadcastChannel !== 'undefined'
    ? () => requestFeedbackCapture(feedbackToken)
    : undefined
  const viewerReplayId = typeof modal.viewerReplayId === 'string' ? modal.viewerReplayId : ''
  void registerAnalyticsSuperProperties({
    ...(feedbackToken ? { feedback_token: feedbackToken } : {}),
    ...(viewerReplayId ? { viewer_replay_id: viewerReplayId } : {}),
  })
  const close = async () => { await (await getView()).close() }

  createApp(FeedbackDialog, {
    context: modal.feedbackContext,
    submit: transport.submit,
    handoff: transport.handoff,
    captureCurrentView,
    onClose: close,
  }).mount(container)
  return true
}
