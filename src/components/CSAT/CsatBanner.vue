<template>
  <div v-if="phase !== 'hidden'" class="pb-bar" :class="{ 'pb-followup': phase === 'ask' || phase === 'email-saved' }">
    <!-- Dismissed state -->
    <template v-if="phase === 'dismissed'">
      <span class="pb-inline">
        <svg class="pb-check" viewBox="0 0 24 24" fill="none" stroke="#22A06B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><path d="M20 6 9 17l-5-5" /></svg>
        We'll check back in a few months.
        <button class="pb-link" @click="undo">Undo</button>
      </span>
      <span class="pb-spacer" />
    </template>

    <form v-else-if="phase === 'ask'" class="pb-ask" novalidate :aria-busy="saving" @submit.prevent="sendEmail">
      <span id="csat-email-question">
        {{ returnAsk
          ? `Last time you said ${productName} wasn't working well. Can we email you about it?`
          : "Thanks. Sorry it's not working well — can we email you about it?" }}
      </span>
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
      <button class="pb-link pb-send" type="submit" :disabled="saving">Send</button>
      <button class="pb-link pb-link-brand" type="button" :disabled="saving" @click="saveAnswer({ action: 'decline' })">No thanks</button>
      <small id="csat-email-consent">{{ returnAsk ? "We'll only use it to reply about your feedback." : "We'll only use it to reply about this feedback." }}</small>
      <span v-if="error" id="csat-email-error" class="pb-error" role="alert">{{ error }}</span>
    </form>

    <span v-else-if="phase === 'email-saved'" role="status">Got it. We'll reply to {{ email }}.</span>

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
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { view } from '@forge/bridge';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import useCSATState from '@/hooks/useCSATState';
import { isCsatPendingFresh, clearCsatPending } from '@/utils/csat';
import forgeGlobal from '@/model/globals/forgeGlobal';
import { CSAT_COMMENT_MAX_LENGTH, CSAT_EMAIL_MAX_LENGTH, isCsatEmail, shouldAskCsatFollowup } from '../../../shared/csatFollowup';
import { csatFollowupTransport, type CsatFollowupAnswer, type CsatFollowupCandidate, type CsatFollowupTransport } from './csatFollowupTransport';

const LABELS = ['Very poor', 'Poor', 'OK', 'Good', 'Great'];
const MOUTHS = [
  'M8.5 16.4 Q12 13.4 15.5 16.4',
  'M8.6 15.7 Q12 14.4 15.4 15.7',
  'M9 15.2 H15',
  'M8.6 14.7 Q12 16.3 15.4 14.7',
  'M8.2 14.3 Q12 17.2 15.8 14.3',
];

type Phase = 'hidden' | 'rate' | 'feedback' | 'thanks' | 'dismissed' | 'ask' | 'email-saved';

const props = defineProps<{
  returnAsk?: CsatFollowupCandidate;
  followup?: CsatFollowupTransport;
}>();
const transport = props.followup ?? csatFollowupTransport;
const phase = ref<Phase>(props.returnAsk ? 'ask' : 'hidden');
const score = ref<number | null>(null);
const hovered = ref<number | null>(null);
const feedbackText = ref('');
const email = ref('');
const saving = ref(false);
const error = ref('');
const invalidEmail = ref(false);
const reference = ref(props.returnAsk?.reference);
const SAVE_ERROR = 'Could not save. Please try again.';
let pendingSubmission: { submissionId: string; score: number; comment: string } | undefined;

const productName = computed(() =>
  (props.returnAsk?.product ?? import.meta.env.PRODUCT_TYPE) === 'diagramly' ? 'Diagramly' : 'ZenUML'
);

const { checkStateOfCSAT, markSuppressed, clearSuppressed } = useCSATState();

let closeTimer: ReturnType<typeof setTimeout> | null = null;

onMounted(async () => {
  if (props.returnAsk) {
    window.addEventListener('pagehide', expireReturn, { once: true });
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
  if (closeTimer) clearTimeout(closeTimer);
  window.removeEventListener('pagehide', expireReturn);
  expireReturn();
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

  if (shouldAskCsatFollowup(rating, comment) && (props.followup || forgeGlobal.forgeContext?.accountId)) {
    if (pendingSubmission?.score !== rating || pendingSubmission.comment !== comment) {
      pendingSubmission = { submissionId: crypto.randomUUID(), score: rating, comment };
    }
    saving.value = true;
    try {
      reference.value = await transport.start(pendingSubmission);
    } catch {
      error.value = SAVE_ERROR;
      return;
    } finally {
      saving.value = false;
    }
  }

  trackAnalyticsEvent('csat_submitted', {
    feature_area: 'feedback',
    surface: 'editor',
    feedback_score: rating,
  });
  suppress();
  phase.value = reference.value ? 'ask' : 'thanks';
  if (!reference.value) closeSoon();
}

function clearError() {
  error.value = '';
  invalidEmail.value = false;
}

function sendEmail() {
  const address = email.value.trim();
  if (!isCsatEmail(address)) {
    invalidEmail.value = true;
    error.value = 'Enter a valid email address.';
    return;
  }
  return saveAnswer({ action: 'email', email: address });
}

async function saveAnswer(answer: CsatFollowupAnswer) {
  if (saving.value || !reference.value) return;
  clearError();
  saving.value = true;
  try {
    await transport.answer(reference.value, props.returnAsk ? 'return' : 'initial', answer);
    reference.value = undefined;
    if (answer.action === 'email') {
      email.value = answer.email;
      phase.value = 'email-saved';
      closeSoon();
    } else phase.value = 'thanks';
    closeSoon();
  } catch {
    error.value = SAVE_ERROR;
  } finally {
    saving.value = false;
  }
}

function expireReturn() {
  if (!props.returnAsk || phase.value !== 'ask' || saving.value || !reference.value) return;
  const unanswered = reference.value;
  reference.value = undefined;
  void transport.answer(unanswered, 'return', { action: 'expire' }).catch(() => {
    // The claim already consumed the return impression. The server also ages it out.
  });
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
