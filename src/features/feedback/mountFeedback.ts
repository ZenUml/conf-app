import { createApp, h, ref } from 'vue'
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

const HOST_ID = 'zenuml-feedback-host'

export function installFeedbackHost(forgeContext: Record<string, any>): void {
  if (!feedbackSurfaceForContext(forgeContext) || document.getElementById(HOST_ID)) return
  const container = document.createElement('div')
  container.id = HOST_ID
  document.body.appendChild(container)
  const context = deriveFeedbackContext(forgeContext, store.state.diagram)
  const commentsAllowed = ref(false)
  // The Comment button also waits for the diagram's attribution (its id and creator).
  createApp({
    render: () => h(FeedbackHost, { context, commentsEnabled: commentsAllowed.value && !!store.state.diagramAttribution }),
  }).mount(container)
  if (context.surface === 'viewer') {
    // A rejection (flag or permission lookup failed) leaves the button off and reaches the global error handler.
    void offerDiagramComments(forgeContext).then(allowed => { commentsAllowed.value = allowed })
  }
}

/**
 * Diagram comments (#1047) are offered to a signed-in viewer who may comment on
 * the host page. The flag is read first: with it off, no comments code loads and
 * no permission request is made. Not in the Confluence page editor
 * (`extension.isEditing`): the page there is an unsaved edit, and a back-link
 * would point at the editor.
 */
async function offerDiagramComments(forgeContext: Record<string, any>): Promise<boolean> {
  if (!forgeContext.accountId || forgeContext.extension?.isEditing === true) return false
  if (!(await isDiagramCommentsEnabled())) return false
  const { canCommentOn, commentHostOf } = await import('@/features/diagramComments/confluenceComments')
  return canCommentOn(commentHostOf(forgeContext))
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
