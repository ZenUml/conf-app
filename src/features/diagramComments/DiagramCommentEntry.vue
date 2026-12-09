<template>
  <div class="comment-edge" data-testid="comment-edge">
    <button data-testid="comment-trigger" class="comment-trigger" type="button" aria-label="Comment" @click="openComments">
      <ChatBubbleLeftRightIcon aria-hidden="true" />
      <span>Comment</span>
    </button>
  </div>
</template>

<script setup lang="ts">
// The Comment button on the viewer's right edge, above "Report a bug" (#1047).
// Loaded only when diagram-comments-enabled is on and the viewer may comment on
// the host page, so a viewer without it loads none of this code or CSS.
import ChatBubbleLeftRightIcon from '@heroicons/vue/24/outline/ChatBubbleLeftRightIcon'
import store from '@/model/store2'
import forgeGlobal, { openModal } from '@/model/globals/forgeGlobal'
import { toMacroType } from '@/utils/byline/pageDiagrams'
import type { MacroTypeValue } from '@/utils/analytics/catalog'
import { commentHostOf } from './confluenceComments'
import { DIAGRAM_COMMENTS_MACRO_MODE, type CommentsModalContext } from './constants'

async function openComments() {
  const context = forgeGlobal.forgeContext
  // FeedbackHost renders this button only once the attribution is published.
  const attribution = store.state.diagramAttribution!
  const comments: CommentsModalContext = {
    host: commentHostOf(context),
    pageUrl: context.extension.location,
    localId: context.localId,
    diagramId: attribution.customContentId,
    diagramTitle: store.state.diagram.title || 'Untitled diagram',
    ...(attribution.createdByAccountId ? { creatorAccountId: attribution.createdByAccountId } : {}),
    macroType: toMacroType(store.state.diagram.diagramType) as MacroTypeValue,
  }
  await openModal({ resource: 'main', size: 'medium', context: { macroMode: DIAGRAM_COMMENTS_MACRO_MODE, comments } })
}
</script>

<style scoped>
/* Same shape as the feedback edge (FeedbackHost.vue), one button above it. */
.comment-edge { position: fixed; z-index: 10002; right: 0; top: calc(50% - 68px); height: 40px; display: flex; justify-content: flex-end; }
.comment-trigger { width: 32px; height: 40px; padding: 0 0 0 8px; border: 0; border-radius: 6px 0 0 6px; background: #4b5563; color: #fff; font: 600 13px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; overflow: hidden; transition: width 150ms ease; cursor: pointer; display: flex; flex: none; align-items: center; gap: 8px; box-shadow: 0 2px 8px rgba(0,0,0,.20); }
.comment-trigger svg { width: 16px; height: 16px; flex: none; }
.comment-trigger span { white-space: nowrap; opacity: 0; transition: opacity 150ms ease; }
.comment-edge:hover .comment-trigger, .comment-trigger:focus-visible { width: 108px; }
.comment-edge:hover .comment-trigger span, .comment-trigger:focus-visible span { opacity: 1; }
.comment-trigger:focus-visible { outline: 0; box-shadow: 0 2px 8px rgba(0,0,0,.20), inset 0 0 0 2px #fff, inset 0 0 0 4px #2563eb; }
@media (prefers-reduced-motion: reduce) { .comment-trigger, .comment-trigger span { transition: none; } }
</style>
