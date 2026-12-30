<template>
  <div v-if="phase !== 'hidden'" class="pb-bar" :class="{ 'pb-followup': conversationPhase, 'pb-reply-preview': phase === 'reply-preview' }">
    <!-- Dismissed state -->
    <template v-if="phase === 'dismissed'">
      <span class="pb-inline">
        <svg class="pb-check" viewBox="0 0 24 24" fill="none" stroke="#22A06B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><path d="M20 6 9 17l-5-5" /></svg>
        We'll check back in a few months.
        <button class="pb-link" @click="undo">Undo</button>
      </span>
      <span class="pb-spacer" />
    </template>

    <div v-else-if="phase === 'conversation-open'" class="pb-ask">
      <span>Thanks. Sorry it's not working well — we read every comment and will reply right here, next time you open a page.</span>
      <button class="pb-link pb-link-brand" @click="phase = 'email'">Also email me</button>
      <button class="pb-link" @click="closeBanner">Close</button>
    </div>

    <form v-else-if="phase === 'email'" class="pb-ask" novalidate :aria-busy="saving" @submit.prevent="sendEmail">
      <span id="csat-email-question">We'll reply here. To also get it by email:</span>
      <input
        v-model="email"
        class="pb-input pb-email"
        type="email"
        autocomplete="email"
        placeholder="Work email"
        aria-label="Work email"
        :maxlength="CSAT_EMAIL_MAX_LENGTH"
        :disabled="saving"
        :aria-invalid="invalidEmail || undefined"
        :aria-describedby="error ? 'csat-email-question csat-email-consent csat-email-error' : 'csat-email-question csat-email-consent'"
        @input="clearError"
      />
      <button class="pb-link pb-send" type="submit" :disabled="saving">Save</button>
      <button class="pb-link" type="button" :disabled="saving" @click="closeBanner">Cancel</button>
      <small id="csat-email-consent">Only used to reply about your feedback.</small>
      <span v-if="error" id="csat-email-error" class="pb-error" role="alert">{{ error }}</span>
    </form>

    <div v-else-if="phase === 'reply-preview' && replyNotice" class="pb-ask">
      <span class="pb-preview-text">The {{ productName }} team replied to your feedback: "{{ preview }}"</span>
      <button class="pb-link pb-link-brand" :disabled="saving" @click="openReply">View reply</button>
      <button class="pb-link" :disabled="saving" @click="closeBanner">Dismiss</button>
      <span v-if="error" class="pb-error" role="alert">{{ error }}</span>
    </div>

    <section v-else-if="phase === 'conversation' && conversation" class="pb-conversation" aria-labelledby="csat-conversation-title">
      <h2 id="csat-conversation-title">Your feedback to the {{ productName }} team</h2>
      <ol ref="messageList" class="pb-messages" tabindex="0" aria-label="Conversation messages">
        <li v-for="message in conversation.messages" :key="message.id">
          <strong>{{ message.author === 'user' ? 'You' : productName + ' team' }} · {{ formatDate(message.createdAt) }}<template v-if="message.id === conversation.openingMessageId"> · rated {{ conversation.score }}/5</template></strong>
          <p v-if="message.body">{{ message.body }}</p>
        </li>
      </ol>
      <form :aria-busy="saving" @submit.prevent="sendReply">
        <textarea
          v-if="conversation.status === 'replied'"
          v-model="replyText"
          class="pb-input pb-reply-input"
          aria-label="Write a reply"
          placeholder="Write a reply…"
          :maxlength="CSAT_COMMENT_MAX_LENGTH"
          :disabled="saving"
          @input="clearError"
        />
        <div class="pb-conversation-actions">
          <template v-if="conversation.status === 'replied'">
            <button class="pb-link pb-send" type="submit" :disabled="saving || !replyText.trim()">Send</button>
            <button class="pb-link pb-link-brand" type="button" :disabled="saving" @click="resolveConversation">Resolved, thanks</button>
          </template>
          <button class="pb-link" type="button" :disabled="saving" @click="closeBanner">Close</button>
          <span v-if="error" class="pb-error" role="alert">{{ error }}</span>
        </div>
      </form>
    </section>

    <span v-else-if="phase === 'email-saved'" role="status">Got it. We'll reply here and by email.</span>
    <span v-else-if="phase === 'sent'" role="status">Sent. We'll reply here.</span>

    <!-- Thanks state -->
    <template v-else-if="phase === 'thanks'">
      <span class="pb-inline">
        <svg class="pb-check" viewBox="0 0 24 24" fill="none" stroke="#22A06B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><path d="M20 6 9 17l-5-5" /></svg>
        <strong>Thanks!</strong>&nbsp;This helps us improve {{ productName }}.
      </span>
      <span class="pb-spacer" />
    </template>

    <!-- Rate / feedback state -->
    <template v-else>
      <span class="pb-label">How's {{ productName }} working for you?</span>

      <div class="pb-faces" role="radiogroup" aria-label="Rate your experience" @mouseleave="hovered = null">
        <button
          v-for="(_, i) in 5"
          :key="i"
          class="pb-face-btn"
          :disabled="saving"
          :class="{ 'pb-face-selected': score === i, 'pb-face-dim': score !== null && score !== i }"
          role="radio"
          :aria-checked="score === i"
          :aria-label="`${i + 1} of 5 — ${LABELS[i]}`"
          :title="LABELS[i]"
          @mouseenter="hovered = i"
          @click="selectScore(i)"
        >
          <svg class="pb-face-svg" viewBox="0 0 24 24" fill="none"
               :stroke="(hovered === i || score === i) ? '#0C66E4' : '#626F86'"
               stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"
               width="22" height="22">
            <circle cx="12" cy="12" r="9" />
            <path d="M9 9.7 v1.1" />
            <path d="M15 9.7 v1.1" />
            <path :d="MOUTHS[i]" />
          </svg>
        </button>
      </div>

      <!-- Inline comment + send, animated in on rating -->
      <div v-if="phase === 'feedback'" class="pb-feedback-row">
        <input
          v-model="feedbackText"
          class="pb-input"
          placeholder="Add a comment (optional)"
          :maxlength="CSAT_COMMENT_MAX_LENGTH"
          :disabled="saving"
          autofocus
          @keydown.enter="submit"
        />
        <button class="pb-link pb-link-brand" :disabled="saving" @click="submit">Send</button>
        <span v-if="error" class="pb-error" role="alert">{{ error }}</span>
      </div>

      <span class="pb-spacer" />
      <button class="pb-link" :disabled="saving" @click="dismiss">Dismiss</button>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { view } from '@forge/bridge';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import useCSATState from '@/hooks/useCSATState';
import { isCsatPendingFresh, clearCsatPending } from '@/utils/csat';
import forgeGlobal from '@/model/globals/forgeGlobal';
import { CSAT_COMMENT_MAX_LENGTH, CSAT_EMAIL_MAX_LENGTH, isCsatEmail, shouldStartCsatConversation } from '../../../shared/csatFollowup';
import { withDeadline } from '@/lib/withTimeout';
import { CSAT_REQUEST_DEADLINE_MS, csatFollowupTransport, type CsatConversation, type CsatFollowupCandidate, type CsatFollowupTransport } from './csatFollowupTransport';

const LABELS = ['Very poor', 'Poor', 'OK', 'Good', 'Great'];
const MOUTHS = [
  'M8.5 16.4 Q12 13.4 15.5 16.4',
  'M8.6 15.7 Q12 14.4 15.4 15.7',
  'M9 15.2 H15',
  'M8.6 14.7 Q12 16.3 15.4 14.7',
  'M8.2 14.3 Q12 17.2 15.8 14.3',
];

type Phase = 'hidden' | 'rate' | 'feedback' | 'thanks' | 'dismissed'
  | 'conversation-open' | 'email' | 'email-saved' | 'reply-preview' | 'conversation' | 'sent';

const props = defineProps<{
  replyNotice?: CsatFollowupCandidate;
  /** From the start of the reply lookup to this mount. */
  replyWaitMs?: number;
  followup?: CsatFollowupTransport;
}>();
const transport = props.followup ?? csatFollowupTransport;
const phase = ref<Phase>(props.replyNotice ? 'reply-preview' : 'hidden');
const score = ref<number | null>(null);
const hovered = ref<number | null>(null);
const feedbackText = ref('');
const email = ref('');
const saving = ref(false);
const error = ref('');
const invalidEmail = ref(false);
const reference = ref(props.replyNotice?.reference);
const conversation = ref<CsatConversation>();
const messageList = ref<HTMLOListElement>();
const replyText = ref('');
const SAVE_ERROR = 'Could not save. Please try again.';
let pendingSubmission: { submissionId: string; score: number; comment: string } | undefined;
let pendingReply: { submissionId: string; body: string } | undefined;
const conversationPhase = computed(() => ['conversation-open', 'email', 'email-saved', 'reply-preview', 'conversation', 'sent'].includes(phase.value));
const preview = computed(() => {
  const characters = Array.from(props.replyNotice?.preview ?? '');
  return characters.length > 120 ? characters.slice(0, 120).join('') + '…' : characters.join('');
});
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

const productName = computed(() =>
  (props.replyNotice?.product ?? import.meta.env.PRODUCT_TYPE) === 'diagramly' ? 'Diagramly' : 'ZenUML'
);

const { checkStateOfCSAT, markSuppressed, clearSuppressed } = useCSATState();

let closeTimer: ReturnType<typeof setTimeout> | null = null;

// The count request for this showing. Dismiss waits for it, because closing the iframe aborts it.
let counting: Promise<void> | undefined;

/** Runs once per mount, when the notice is on a page the user is looking at. */
function recordReplyShown() {
  const notice = props.replyNotice;
  if (!notice || document.visibilityState !== 'visible') return;
  document.removeEventListener('visibilitychange', recordReplyShown);
  // Independent of the count: the event is still sent when the request fails.
  const waitMs = props.replyWaitMs ?? 0;
  trackAnalyticsEvent('csat_reply_displayed', {
    feature_area: 'feedback',
    surface: 'page_banner',
    csat_reply_late: waitMs > CSAT_REQUEST_DEADLINE_MS,
    csat_reply_wait_ms: waitMs,
  });
  // Never retried: a lost answer can belong to a showing the server counted.
  counting = transport.markShown(notice.reference, notice.replyId).catch(() => {});
}

onMounted(async () => {
  if (props.replyNotice) {
    document.addEventListener('visibilitychange', recordReplyShown);
    recordReplyShown();
    return;
  }
  // The pageBanner mounts on every Confluence page. Any failure here must end
  // in view.close() — never a stranded empty banner frame.
  try {
    // Cheap local gate first: on the ~99% of page loads with no fresh trigger,
    // close immediately without paying the _getCurrentUser lookup.
    if (!isCsatPendingFresh()) {
      view.close();
      return;
    }

    if (await checkStateOfCSAT()) {
      view.close();
      return;
    }

    clearCsatPending();
    phase.value = 'rate';
    // Impression: the banner is committed to showing. This is the denominator
    // for response/dismiss/abandon rates — the only place reach is observable.
    trackAnalyticsEvent('csat_displayed', { feature_area: 'feedback', surface: 'editor' });
  } catch (e) {
    console.warn('[csat] banner mount failed; closing', e);
    view.close();
  }
});

/** The 1-5 rating the user saw, or undefined if no face was selected. */
function ratingValue(): number | undefined {
  return score.value != null ? score.value + 1 : undefined;
}

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', recordReplyShown);
  if (closeTimer) clearTimeout(closeTimer);
});

function selectScore(val: number) {
  score.value = val;
  phase.value = 'feedback';
  clearError();
}

/**
 * Persist / remove 1-week suppression. Synchronous + best-effort: the account
 * was resolved by checkStateOfCSAT() at mount, so both write immediately —
 * coupled to the user action, not to any close timer, and never blocking close.
 */
function suppress() {
  try {
    markSuppressed();
  } catch (e) {
    console.warn('[csat] suppression update failed', e);
  }
}
function unsuppress() {
  try {
    clearSuppressed();
  } catch (e) {
    console.warn('[csat] suppression clear failed', e);
  }
}

async function submit() {
  const rating = ratingValue();
  if (rating === undefined || saving.value) return;
  const comment = feedbackText.value.trim();
  clearError();

  if (shouldStartCsatConversation(rating, comment) && (props.followup || forgeGlobal.forgeContext?.accountId)) {
    if (pendingSubmission?.score !== rating || pendingSubmission.comment !== comment) {
      pendingSubmission = { submissionId: crypto.randomUUID(), score: rating, comment };
    }
    saving.value = true;
    try {
      const start = transport.start(pendingSubmission);
      reference.value = await (rating <= 2 ? start : withDeadline(start, CSAT_REQUEST_DEADLINE_MS, undefined));
    } catch {
      if (rating <= 2) {
        error.value = SAVE_ERROR;
        return;
      }
    } finally {
      saving.value = false;
    }
  }

  // No reference means the comment is not in the conversation store (switch off,
  // failed or slow save, no account), so the event is its only copy.
  trackAnalyticsEvent('csat_submitted', {
    feature_area: 'feedback',
    surface: 'editor',
    feedback_score: rating,
    ...(reference.value ? {} : commentProperties(comment)),
  });
  suppress();
  phase.value = reference.value ? 'conversation-open' : 'thanks';
  if (!reference.value) closeSoon();
}

/** Mixpanel cuts a string at 255 bytes and a list property at 8 KB: 30 parts fit one list. */
function commentProperties(comment: string) {
  if (!comment) return {};
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let part = '';
  for (const character of comment) {
    if (encoder.encode(part + character).length > 255) {
      parts.push(part);
      part = '';
    }
    part += character;
  }
  parts.push(part);
  return {
    feedback_text: parts.slice(0, 30),
    ...(parts.length > 30 ? { feedback_text_more: parts.slice(30) } : {}),
  };
}

function clearError() {
  error.value = '';
  invalidEmail.value = false;
}

async function sendEmail() {
  if (!reference.value) return;
  const address = email.value.trim();
  if (!isCsatEmail(address)) {
    invalidEmail.value = true;
    error.value = 'Enter a valid email address.';
    return;
  }
  const conversationReference = reference.value;
  await runAction(async () => {
    await transport.saveEmail(conversationReference, address);
    phase.value = 'email-saved';
    closeSoon();
  });
}

async function runAction(action: () => Promise<void>, failure = SAVE_ERROR) {
  if (saving.value) return;
  clearError();
  saving.value = true;
  try {
    await action();
  } catch {
    error.value = failure;
  } finally {
    saving.value = false;
  }
}

function openReply() {
  const id = reference.value;
  if (!id) return;
  return runAction(async () => {
    conversation.value = await transport.read(id);
    phase.value = 'conversation';
    await nextTick();
    const list = messageList.value;
    if (list) list.scrollTop = list.scrollHeight;
  }, 'Could not open the reply. Please try again.');
}

function sendReply() {
  const id = reference.value;
  const thread = conversation.value;
  const body = replyText.value.trim();
  if (!id || !thread || thread.status !== 'replied' || !body || saving.value) return;
  if (pendingReply?.body !== body) pendingReply = { submissionId: crypto.randomUUID(), body };
  const { submissionId } = pendingReply;
  return runAction(async () => {
    await transport.reply(id, thread.replyId, submissionId, body);
    phase.value = 'sent';
    closeSoon();
  });
}

function resolveConversation() {
  const id = reference.value;
  const replyId = conversation.value?.replyId;
  if (!id || !replyId) return;
  return runAction(async () => {
    await transport.resolve(id, replyId);
    closeBanner();
  });
}

function formatDate(date: string) {
  return shortDate.format(new Date(date.replace(' ', 'T') + 'Z'));
}

async function closeBanner() {
  phase.value = 'hidden';
  if (counting) await withDeadline(counting, CSAT_REQUEST_DEADLINE_MS, undefined);
  return view.close();
}

function closeSoon() {
  closeTimer = setTimeout(() => view.close(), 3000);
}

function dismiss() {
  // feedback_score is set if the user rated a face before dismissing, undefined
  // if they dismissed outright — distinguishes "rated but abandoned" from "rejected".
  trackAnalyticsEvent('csat_dismissed', {
    feature_area: 'feedback',
    surface: 'editor',
    feedback_score: ratingValue(),
  });
  phase.value = 'dismissed';
  // Persist suppression at the moment of the dismiss action, so it survives
  // even if the iframe is torn down during the Undo window. Undo reverses it.
  suppress();
  closeTimer = setTimeout(() => view.close(), 2500);
}

function undo() {
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
  unsuppress();
  phase.value = 'rate';
  score.value = null;
  feedbackText.value = '';
  clearError();
}
</script>

<style scoped>
.pb-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 20px;
  background: #F7F8F9;
  border-bottom: 1px solid #DCDFE4;
  min-height: 46px;
  width: 100%;
  box-sizing: border-box;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen, Ubuntu, "Fira Sans", "Droid Sans", "Helvetica Neue", sans-serif;
}

.pb-label {
  font-size: 13px;
  font-weight: 500;
  color: #44546F;
  white-space: nowrap;
  flex-shrink: 0;
}

.pb-followup {
  min-height: 45px;
  padding: 0 16px;
  border-color: #DFE1E6;
  font-size: 13px;
  color: #172B4D;
}

.pb-ask {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  white-space: nowrap;
}

.pb-ask small {
  color: #667387;
  font-size: 12px;
}

.pb-reply-preview {
  background: #E9F2FF;
}

.pb-preview-text {
  overflow: hidden;
  text-overflow: ellipsis;
}

.pb-conversation {
  display: grid;
  gap: 8px;
  width: 100%;
  padding: 10px 0 12px;
  line-height: 18px;
}

.pb-conversation h2 {
  margin: 0;
  font-size: 13px;
}

.pb-messages {
  display: grid;
  gap: 8px;
  max-height: 140px;
  overflow: auto;
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-wrap: anywhere;
}

.pb-messages li {
  padding: 6px 10px;
  background: #fff;
  border-radius: 4px;
}

.pb-messages p {
  margin: 3px 0 0;
  white-space: pre-wrap;
}

.pb-conversation form {
  display: grid;
  gap: 8px;
}

.pb-conversation-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.pb-input.pb-reply-input {
  box-sizing: border-box;
  height: 40px;
  padding: 8px 10px;
  border-color: #DFE1E6;
  border-radius: 4px;
  resize: none;
}

.pb-input.pb-email {
  flex: 0 1 260px;
  height: 30px;
  box-sizing: border-box;
  border-color: #DFE1E6;
  border-radius: 4px;
}

.pb-input.pb-email:focus {
  border-color: #0C66E4;
}

.pb-input.pb-email[aria-invalid="true"] {
  border-color: #AE2E24;
}

.pb-link.pb-send {
  border-radius: 4px;
  padding: 0 12px;
  height: 30px;
  background: #0C66E4;
  color: #fff;
}

.pb-link.pb-send:hover {
  background: #0055CC;
  text-decoration: none;
}

.pb-error {
  font-size: 12px;
  color: #AE2E24;
}

.pb-bar button:disabled {
  cursor: default;
  opacity: 0.6;
}

.pb-faces {
  display: flex;
  gap: 2px;
  flex-shrink: 0;
}

.pb-face-btn {
  width: 30px;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 7px;
  padding: 0;
  cursor: pointer;
  background: transparent;
  transition: background 0.14s, transform 0.14s cubic-bezier(0.16, 0.84, 0.44, 1);
}

.pb-face-btn:hover {
  background: rgba(9, 30, 66, 0.06);
  transform: translateY(-1px) scale(1.08);
}

.pb-face-selected {
  background: rgba(12, 102, 228, 0.08);
}

.pb-face-dim {
  opacity: 0.5;
}

.pb-face-svg {
  transition: stroke 0.15s;
  flex-shrink: 0;
}

.pb-feedback-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  max-width: 460px;
  animation: pb-fade 0.2s ease both;
}

.pb-input {
  flex: 1;
  height: 32px;
  border: 1px solid #DCDFE4;
  border-radius: 6px;
  padding: 0 10px;
  font-size: 13px;
  color: #172B4D;
  font-family: inherit;
  outline: none;
  background: #fff;
  min-width: 0;
}

.pb-input:focus {
  border-color: #0C66E4;
  box-shadow: 0 0 0 2px rgba(12, 102, 228, 0.13);
}

.pb-spacer {
  flex: 1;
}

.pb-inline {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: #44546F;
}

.pb-inline strong {
  color: #172B4D;
}

.pb-check {
  flex-shrink: 0;
}

.pb-link {
  background: transparent;
  color: #44546F;
  border: 0;
  padding: 6px 4px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  font-family: inherit;
  white-space: nowrap;
  flex-shrink: 0;
}

.pb-link:hover {
  color: #172B4D;
  text-decoration: underline;
}

.pb-link-brand {
  color: #0C66E4;
}

.pb-link-brand:hover {
  color: #0055CC;
}

@keyframes pb-fade {
  from { opacity: 0; transform: translateY(2px); }
  to { opacity: 1; transform: none; }
}
</style>
