<template>
  <section class="dc-panel" data-testid="diagram-comments-panel" aria-labelledby="dc-title">
    <header class="dc-header">
      <h2 id="dc-title">
        Comments on {{ context.diagramTitle }}<span v-if="state === 'ready'" data-testid="diagram-comments-count"> · {{ comments.length }}</span>
      </h2>
      <button type="button" class="dc-icon-button" aria-label="Close" data-testid="diagram-comments-close" @click="close">
        <XMarkIcon aria-hidden="true" />
      </button>
    </header>

    <div class="dc-body">
      <p v-if="state === 'loading'" class="dc-status" role="status">Loading comments…</p>
      <div v-else-if="state === 'error'" class="dc-status" role="alert" data-testid="diagram-comments-load-error">
        <p>Couldn't load the comments from Confluence.</p>
        <button type="button" class="dc-secondary" @click="load">Try again</button>
      </div>
      <p v-else-if="!comments.length" class="dc-status" data-testid="diagram-comments-empty">
        No comments on this diagram yet.
      </p>
      <ol v-else class="dc-list" data-testid="diagram-comments-list">
        <li v-for="comment in comments" :key="comment.id" class="dc-comment" data-testid="diagram-comment">
          <div class="dc-meta">
            <span class="dc-author">{{ users.get(comment.authorId)?.displayName ?? 'Unknown user' }}</span>
            <time :datetime="comment.createdAt">{{ formatTime(comment.createdAt) }}</time>
          </div>
          <p class="dc-text">{{ comment.text }}</p>
          <button type="button" class="dc-link" data-testid="diagram-comment-open" @click="openInConfluence(comment.id)">
            Open in Confluence
          </button>
        </li>
      </ol>
    </div>

    <footer class="dc-footer">
      <textarea
        v-model="draft"
        data-testid="diagram-comments-input"
        aria-label="Write a comment"
        placeholder="Ask a question or leave a note about this diagram"
        rows="3"
        :disabled="posting || state !== 'ready'"
      ></textarea>
      <p v-if="notice" class="dc-notice" role="alert" data-testid="diagram-comments-notice">{{ notice }}</p>
      <div class="dc-actions">
        <p class="dc-hint" data-testid="diagram-comments-mention">{{ mentionHint }}</p>
        <button
          type="button"
          class="dc-primary"
          data-testid="diagram-comments-post"
          :disabled="posting || state !== 'ready' || !draft.trim()"
          @click="post"
        >
          {{ posting ? 'Posting…' : 'Post' }}
        </button>
      </div>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import XMarkIcon from '@heroicons/vue/24/outline/XMarkIcon'
import { getView } from '@/model/globals/forgeGlobal'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import type { AnalyticsProperties } from '@/utils/analytics/types'
import { diagramLink } from '@/features/diagramLink/linkReveal'
import { buildCommentAdf, newNonce, type DiagramComment } from './commentBody'
import {
  ConfluenceStatusError,
  postDiagramComment,
  readDiagramComments,
  readUsers,
  type ConfluenceUser,
} from './confluenceComments'
import type { CommentsModalContext } from './constants'

const props = defineProps<{ context: CommentsModalContext }>()

const state = ref<'loading' | 'error' | 'ready'>('loading')
const comments = ref<DiagramComment[]>([])
const users = ref(new Map<string, ConfluenceUser>())
const draft = ref('')
const posting = ref(false)
const notice = ref('')

const base = (): AnalyticsProperties => ({
  feature_area: 'diagram_comments',
  surface: 'modal',
  macro_type: props.context.macroType,
})
const statusOf = (error: unknown) => (error instanceof ConfluenceStatusError ? { http_status: error.status } : {})

/** The creator gets an @mention unless the diagram was written by an app account (sample pages, Lite-to-Full conversion). */
const creator = computed(() => (props.context.creatorAccountId ? users.value.get(props.context.creatorAccountId) : undefined))
const mention = computed(() => (creator.value && creator.value.accountType !== 'app' ? creator.value : null))
const mentionHint = computed(() => {
  if (mention.value) return `Mentions @${mention.value.displayName}, who created this diagram.`
  if (creator.value) return 'No one is mentioned: an app created this diagram.'
  return "No one is mentioned: Confluence didn't say who created this diagram."
})

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

async function load() {
  state.value = 'loading'
  try {
    const list = await readDiagramComments(props.context.host, props.context.diagramId)
    const ids = list.map(c => c.authorId)
    users.value = await readUsers(props.context.creatorAccountId ? [props.context.creatorAccountId, ...ids] : ids)
    comments.value = list
    state.value = 'ready'
  } catch (error) {
    console.error('[diagram comments] load failed', error)
    state.value = 'error'
    trackAnalyticsEvent('diagram_comment_load_failed', { ...base(), ...statusOf(error) })
  }
}

async function post() {
  const text = draft.value.trim()
  if (!text || posting.value) return
  posting.value = true
  notice.value = ''
  const nonce = newNonce()
  const adf = buildCommentAdf({
    text,
    mention: mention.value,
    link: {
      href: diagramLink(props.context.pageUrl, { diagramId: props.context.diagramId, localId: props.context.localId, nonce }),
      label: `Diagram: ${props.context.diagramTitle}`,
    },
  })
  try {
    const outcome = await postDiagramComment(props.context.host, props.context.diagramId, nonce, adf)
    if (outcome.kind === 'posted') {
      trackAnalyticsEvent('diagram_comment_posted', { ...base(), has_creator_mention: !!mention.value, is_read_back: outcome.readBack })
      draft.value = ''
      await load()
    } else if (outcome.kind === 'rejected') {
      trackAnalyticsEvent('diagram_comment_post_failed', { ...base(), failure_reason: 'rejected', http_status: outcome.status })
      notice.value = outcome.status === 403
        ? "You don't have permission to comment on this page."
        : `Confluence didn't accept this comment (HTTP ${outcome.status}). Your text is kept.`
    } else {
      trackAnalyticsEvent('diagram_comment_post_failed', {
        ...base(),
        failure_reason: 'not_saved',
        ...(outcome.status ? { http_status: outcome.status } : {}),
      })
      notice.value = 'Your comment was not posted. Your text is kept; try again.'
    }
  } catch (error) {
    console.error('[diagram comments] could not confirm the post', error)
    trackAnalyticsEvent('diagram_comment_post_failed', { ...base(), failure_reason: 'unconfirmed', ...statusOf(error) })
    notice.value = "We couldn't confirm whether your comment was posted. Check the page comments in Confluence before posting again."
  } finally {
    posting.value = false
  }
}

async function openInConfluence(commentId: string) {
  const page = new URL(props.context.pageUrl)
  const { router } = await import('@forge/bridge')
  await router.navigate(`${page.origin}${page.pathname}?focusedCommentId=${commentId}#comment-${commentId}`)
  // Same page: Confluence scrolls to the comment under this modal, so close it.
  await close()
}

async function close() {
  await (await getView()).close()
}

onMounted(() => {
  trackAnalyticsEvent('diagram_comment_panel_opened', base())
  void load()
})
</script>

<style scoped>
.dc-panel { box-sizing: border-box; height: 100vh; display: flex; flex-direction: column; background: #fff; color: #172b4d; font: 14px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
.dc-header { box-sizing: border-box; height: 48px; padding: 0 10px 0 20px; display: flex; align-items: center; gap: 10px; border-bottom: 1px solid #e5e7eb; flex: none; }
.dc-header h2 { flex: 1; min-width: 0; margin: 0; font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dc-icon-button { width: 32px; height: 32px; padding: 0; border: 0; border-radius: 6px; display: flex; align-items: center; justify-content: center; background: transparent; color: #6b7280; cursor: pointer; }
.dc-icon-button:hover { background: #f3f4f6; color: #374151; }
.dc-icon-button svg { width: 16px; height: 16px; }
.dc-body { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 20px; }
.dc-status { margin: 24px 0; color: #6b778c; text-align: center; }
.dc-status p { margin: 0 0 12px; }
.dc-list { list-style: none; margin: 0; padding: 0; }
.dc-comment { padding: 12px 0; border-bottom: 1px solid #f1f2f4; }
.dc-comment:last-child { border-bottom: 0; }
.dc-meta { display: flex; gap: 8px; align-items: baseline; font-size: 12px; color: #6b778c; }
.dc-author { font-weight: 600; color: #172b4d; font-size: 13px; }
.dc-text { margin: 4px 0 6px; white-space: pre-wrap; overflow-wrap: anywhere; }
.dc-link { padding: 0; border: 0; background: none; color: #0c66e4; font: inherit; font-size: 12px; cursor: pointer; }
.dc-link:hover { text-decoration: underline; }
.dc-footer { flex: none; padding: 12px 20px 16px; border-top: 1px solid #e5e7eb; display: flex; flex-direction: column; gap: 8px; }
.dc-footer textarea { box-sizing: border-box; width: 100%; resize: none; border: 1px solid #d1d5db; border-radius: 6px; padding: 10px 12px; font: inherit; color: inherit; }
.dc-footer textarea:focus { outline: 0; border-color: #3b82f6; box-shadow: 0 0 0 1px #3b82f6; }
.dc-notice { margin: 0; color: #ae2e24; font-size: 13px; }
.dc-actions { display: flex; align-items: center; gap: 12px; }
.dc-hint { flex: 1; margin: 0; color: #6b778c; font-size: 12px; }
.dc-primary, .dc-secondary { border-radius: 6px; padding: 8px 14px; font: 500 14px/1.4 inherit; cursor: pointer; }
.dc-primary { border: 0; background: #2563eb; color: #fff; }
.dc-primary:hover { background: #1d4ed8; }
.dc-primary:disabled { background: #d1d5db; cursor: not-allowed; }
.dc-secondary { border: 1px solid #d1d5db; background: #fff; color: #374151; }
.dc-primary:focus-visible, .dc-secondary:focus-visible, .dc-link:focus-visible, .dc-icon-button:focus-visible { outline: 0; box-shadow: 0 0 0 2px #fff, 0 0 0 3px #3b82f6; }
</style>
