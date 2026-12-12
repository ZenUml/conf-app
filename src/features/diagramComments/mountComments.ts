import { createApp } from 'vue'
import CommentsModal from './CommentsModal.vue'
import type { CommentsModalContext } from './commentsModal'

/** Mount panel F in the Forge modal a macro opened (thread, composer or list). */
export function mountCommentsModal(forgeContext: Record<string, any>): void {
  const context = forgeContext.extension.modal.comments as CommentsModalContext
  const container = document.getElementById('app')
  if (!container) throw new Error('Diagram comments modal root not found')
  createApp(CommentsModal, { context }).mount(container)
}
