import { createApp } from 'vue'
import DiagramCommentsPanel from './DiagramCommentsPanel.vue'
import type { CommentsModalContext } from './constants'

/** Mount the comments panel in the Forge modal the Comment button opened. */
export function mountCommentsModal(forgeContext: Record<string, any>): void {
  const context = forgeContext.extension.modal.comments as CommentsModalContext
  const container = document.getElementById('app')
  if (!container) throw new Error('Diagram comments modal root not found')
  createApp(DiagramCommentsPanel, { context }).mount(container)
}
