<template>
  <section
    class="license-notice"
    role="status"
    aria-label="License notice"
    data-testid="license-notice-strip"
    :data-basis="basis || undefined"
  >
    <!-- Lite licence inactive (item 236, Figma 06.23): one row, text wraps;
         the link drops under the text in a narrow column. No watermark. -->
    <div v-if="isLiteInactive" class="license-notice-row">
      <svg class="license-notice-icon license-notice-row-icon" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="currentColor"
          d="M13.31 3.79a1.5 1.5 0 0 0-2.62 0L2.68 18.27A1.5 1.5 0 0 0 3.99 20.5h16.02a1.5 1.5 0 0 0 1.31-2.23L13.31 3.79ZM12 8a1 1 0 0 1 1 1v4.5a1 1 0 1 1-2 0V9a1 1 0 0 1 1-1Zm0 8a1.1 1.1 0 1 1 0 2.2A1.1 1.1 0 0 1 12 16Z"
        />
      </svg>
      <p class="license-notice-row-text" data-testid="license-notice-lite-inactive-text">{{ liteInactiveText }}</p>
      <button
        type="button"
        class="license-notice-link license-notice-row-copy"
        data-testid="license-notice-admin-copy"
        :data-copied="adminCopied ? '' : undefined"
        @click="onCopyAdminMessage"
      >{{ adminCopied ? '✓ Message copied' : 'Copy message for admin' }}</button>
      <button
        type="button"
        class="license-notice-close"
        data-testid="license-notice-dismiss"
        aria-label="Dismiss for 3 days"
        title="Dismiss for 3 days"
        @click="onDismiss"
      >
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        </svg>
      </button>
    </div>
    <div v-else class="license-notice-grid">
    <svg class="license-notice-icon" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M13.31 3.79a1.5 1.5 0 0 0-2.62 0L2.68 18.27A1.5 1.5 0 0 0 3.99 20.5h16.02a1.5 1.5 0 0 0 1.31-2.23L13.31 3.79ZM12 8a1 1 0 0 1 1 1v4.5a1 1 0 1 1-2 0V9a1 1 0 0 1 1-1Zm0 8a1.1 1.1 0 1 1 0 2.2A1.1 1.1 0 0 1 12 16Z"
      />
    </svg>
    <div class="license-notice-text">
      <template v-if="isSitePolicy">
        <p class="license-notice-title">Lite diagram limit reached</p>
        <p class="license-notice-body" data-testid="license-notice-body-lite">
          This diagram stays viewable. This space has {{ countLabel }} diagrams and Lite covers {{ limitLabel }} per space. Ask your Confluence admin to upgrade to Full to remove the watermark.
        </p>
      </template>
      <template v-else>
        <p class="license-notice-title">No active license</p>
        <p class="license-notice-body">
          This diagram stays viewable. Ask your Confluence admin to subscribe to remove the watermark.
        </p>
      </template>
    </div>
    <div class="license-notice-cta">
      <button
        v-if="isSitePolicy"
        type="button"
        class="license-notice-btn"
        data-testid="license-notice-plan-usage"
        @click="onPlanUsage"
      >View plan and usage</button>
      <button
        v-else
        type="button"
        class="license-notice-btn"
        data-testid="license-notice-upgrade"
        @click="onUpgrade"
      >
        Upgrade on Marketplace
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M4 2h6v6M10 2 3 9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
    </div>
    <p class="license-notice-help">
      Can't upgrade? Email
      <!-- A button that copies, not a mailto link: mailto does nothing in the Forge sandbox. -->
      <button
        type="button"
        class="license-notice-email"
        data-testid="license-notice-email"
        title="Copy email address"
        :data-copied="copied ? '' : undefined"
        @click="onCopyEmail"
      >{{ SUPPORT_EMAIL }}</button>
      or
      <button
        type="button"
        class="license-notice-link"
        data-testid="license-notice-ticket"
        @click="onTicket"
      >submit a support ticket</button>.
    </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { navigateToAppPage, openUrl } from '@/model/globals/forgeGlobal'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import { currentLicenseNoticeShownOfDay, LICENSE_NOTICE_SHOWN_DEDUPE_VERSION } from '@/features/licenseNotice/noticeOccurrence'
import type { LicenseNoticeBasis } from '@/features/licenseNotice/licenseNotice'
import { MARKETPLACE_UPGRADE_URL, SUPPORT_EMAIL, SUPPORT_TICKET_URL } from '@/features/licenseNotice/licenseNotice'
import { adminMessage, daysToUninstall, dismissLiteLicenceInactive, noticeText, uninstallPhrase } from '@/features/liteLicenceInactive/state'
import { getBaseUrl } from '@/utils/ContextParameters/ContextParameters'
import { writeClipboard } from '@/utils/clipboard'

const COPIED_MS = 1400

const props = defineProps<{
  surface: 'viewer' | 'fullscreen'
  macroType: string
  basis?: LicenseNoticeBasis | null
  /** Lite site-policy variant only: the space's diagram count and the Lite limit. */
  count?: number
  limit?: number
  stage?: 'notice' | 'watermark' | 'block_create' | 'block_edit'
  /** Lite licence-inactive variant only: YYYY-MM-DD Atlassian is expected to remove the app. */
  predictedUninstall?: string
}>()

const emit = defineEmits<{ dismiss: [] }>()

const isSitePolicy = computed(() => props.basis === 'site_policy_limit_reached')
const countLabel = computed(() => (props.count ?? 0).toLocaleString('en-US'))
const limitLabel = computed(() => (props.limit ?? 0).toLocaleString('en-US'))

const isLiteInactive = computed(() => props.basis === 'lite_licence_inactive' && !!props.predictedUninstall)
const liteInactivePhrase = computed(() => uninstallPhrase(props.predictedUninstall ?? ''))
const liteInactiveText = computed(() => noticeText(liteInactivePhrase.value))

const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | undefined
const adminCopied = ref(false)
let adminCopiedTimer: ReturnType<typeof setTimeout> | undefined

function baseProps() {
  return {
    feature_area: 'license_notice' as const,
    surface: props.surface,
    macro_type: props.macroType as any,
    ...(props.basis ? { license_notice_basis: props.basis } : {}),
    ...(props.stage ? { enforcement_stage: props.stage } : {}),
    ...(isSitePolicy.value && props.count !== undefined ? { macro_count: props.count } : {}),
    ...(isLiteInactive.value ? { days_to_uninstall: daysToUninstall(props.predictedUninstall!) } : {}),
  }
}

// The parent mounts this only while the notice is visible. The notice shows on
// every mount; the event is sent once per user x site x UTC day
// (features/licenseNotice/noticeOccurrence.ts).
onMounted(() => {
  const occurrence = currentLicenseNoticeShownOfDay()
  if (occurrence) {
    trackAnalyticsEvent('license_notice_shown', {
      ...baseProps(),
      ...occurrence,
      dedupe_version: LICENSE_NOTICE_SHOWN_DEDUPE_VERSION,
      // Coverage, not a sample: one event per user x site x UTC day. Absent
      // when storage was unavailable and no dedupe happened.
      ...(occurrence.view_of_day === 'first' ? { coverage_unit: 'user_site_utc_day' as const } : {}),
    })
  }
})

onBeforeUnmount(() => {
  clearTimeout(copiedTimer)
  clearTimeout(adminCopiedTimer)
})

function siteHost(): string {
  try {
    return new URL(getBaseUrl()).host
  } catch {
    return ''
  }
}

function onCopyAdminMessage() {
  // Confirmation first, as onCopyEmail: the clipboard promise can stay pending
  // in a sandboxed iframe.
  adminCopied.value = true
  clearTimeout(adminCopiedTimer)
  adminCopiedTimer = setTimeout(() => { adminCopied.value = false }, COPIED_MS)
  trackAnalyticsEvent('license_notice_admin_message_copied', baseProps())
  void writeClipboard(adminMessage(siteHost(), liteInactivePhrase.value)).then((ok) => {
    if (!ok) { adminCopied.value = false; clearTimeout(adminCopiedTimer) }
  })
}

function onDismiss() {
  dismissLiteLicenceInactive()
  emit('dismiss')
}

// Lite sells nothing here: the button opens the in-app Plan and usage page.
async function onPlanUsage() {
  trackAnalyticsEvent('license_notice_plan_usage_clicked', baseProps())
  try {
    await navigateToAppPage('zenuml-plan-usage')
  } catch (e) {
    console.error('[license-notice] could not open Plan and usage', e)
  }
}

async function onUpgrade() {
  trackAnalyticsEvent('license_notice_upgrade_clicked', baseProps())
  try {
    await openUrl(MARKETPLACE_UPGRADE_URL)
  } catch (e) {
    console.error('[license-notice] could not open the Marketplace page', e)
  }
}

function onCopyEmail() {
  // Show the confirmation first: the clipboard promise can stay pending in a
  // sandboxed iframe, and the address is selectable text either way. A denied
  // Clipboard API falls back to execCommand (writeClipboard); when no path
  // copies, the confirmation is taken back.
  copied.value = true
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => { copied.value = false }, COPIED_MS)
  trackAnalyticsEvent('license_notice_email_copied', baseProps())
  void writeClipboard(SUPPORT_EMAIL).then((ok) => {
    if (!ok) { copied.value = false; clearTimeout(copiedTimer) }
  })
}

async function onTicket() {
  trackAnalyticsEvent('license_notice_ticket_clicked', baseProps())
  try {
    await openUrl(SUPPORT_TICKET_URL)
  } catch (e) {
    console.error('[license-notice] could not open the support portal', e)
  }
}
</script>

<style scoped>
/* Atlassian design tokens with light-theme fallbacks; the tokens switch the
   colours when the host page runs in dark mode. */
.license-notice {
  /* Inside .viewer-canvas, where LicenseWatermark (z-index 1) covers the whole
     box: sit above it, still below the floating pills (z-index 5). */
  position: relative;
  z-index: 2;
  /* The query container; a container cannot restyle itself, so the grid
     lives on the inner .license-notice-grid. */
  container-type: inline-size;
  margin: 0 12px 12px;
  background: var(--ds-background-warning, #fff7f2);
  border: 1px solid var(--ds-border-warning, #fedec8);
  border-radius: 6px;
  color: var(--ds-text, #172b4d);
  font-size: 14px;
  line-height: 20px;
  animation: license-notice-rise 0.32s cubic-bezier(0.2, 0.7, 0.2, 1) 0.25s both;
}
.license-notice-grid {
  display: grid;
  grid-template-columns: 20px 1fr auto;
  column-gap: 10px;
  align-items: center;
  padding: 12px 12px 0 14px;
}
.license-notice-row {
  display: grid;
  grid-template-columns: 16px 1fr auto 24px;
  column-gap: 8px;
  align-items: center;
  padding: 7px 6px 7px 12px;
  font-size: 12px;
  line-height: 18px;
}
.license-notice-row-icon { align-self: start; margin-top: 1px; }
.license-notice-row-text {
  margin: 0;
  text-wrap: pretty;
}
.license-notice-row-copy {
  font-size: 12px;
  white-space: nowrap;
}
.license-notice-row-copy[data-copied] {
  color: var(--ds-text-success, #216e4e);
  text-decoration: none;
}
.license-notice-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: none;
  color: var(--ds-icon-subtle, #626f86);
  cursor: pointer;
}
.license-notice-close:hover { background: var(--ds-background-neutral-subtle-hovered, #091e420f); }
@keyframes license-notice-rise {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: none; }
}
.license-notice-icon {
  align-self: start;
  margin-top: 1px;
  color: var(--ds-icon-warning, #e56910);
}
.license-notice-title {
  margin: 0;
  font-weight: 600;
}
.license-notice-body {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--ds-text-subtle, #44546f);
  text-wrap: pretty;
}
.license-notice-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: 3px;
  background: var(--ds-background-brand-bold, #0c66e4);
  color: var(--ds-text-inverse, #fff);
  font: inherit;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.12s ease, transform 0.08s ease;
}
.license-notice-btn:hover { background: var(--ds-background-brand-bold-hovered, #0055cc); }
.license-notice-btn:active {
  background: var(--ds-background-brand-bold-pressed, #09326c);
  transform: scale(0.98);
}
.license-notice-btn svg { transition: transform 0.16s ease; }
.license-notice-btn:hover svg { transform: translate(1px, -1px); }
.license-notice-help {
  grid-column: 1 / -1;
  margin: 12px -12px 0 -14px;
  padding: 8px 14px 9px 44px;
  border-top: 1px solid var(--ds-border-warning, #fedec8);
  font-size: 12px;
  line-height: 18px;
  color: var(--ds-text-subtlest, #626f86);
  text-wrap: pretty;
}
.license-notice-email,
.license-notice-link {
  font: inherit;
  background: none;
  border: 0;
  cursor: pointer;
}
.license-notice-email {
  position: relative;
  margin: 0 -2px;
  padding: 0 2px;
  border-radius: 3px;
  color: var(--ds-text, #172b4d);
  cursor: copy;
  user-select: text;
  text-decoration: underline dotted;
  text-underline-offset: 2px;
  text-decoration-color: var(--ds-text-subtlest, #626f86);
  transition: background 0.12s;
}
.license-notice-email:hover { background: var(--ds-background-neutral, #f1f2f4); }
.license-notice-email[data-copied]::after {
  content: 'Copied';
  position: absolute;
  left: 50%;
  bottom: calc(100% + 6px);
  transform: translateX(-50%);
  padding: 2px 6px;
  border-radius: 3px;
  background: var(--ds-background-neutral-bold, #44546f);
  color: var(--ds-text-inverse, #fff);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
  animation: license-notice-pop 0.18s ease-out both;
}
@keyframes license-notice-pop {
  from { opacity: 0; transform: translate(-50%, 3px); }
}
.license-notice-link {
  padding: 0;
  color: var(--ds-link, #0c66e4);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.license-notice-link:hover { color: var(--ds-link-pressed, #0055cc); }
.license-notice-btn:focus-visible,
.license-notice-close:focus-visible,
.license-notice-email:focus-visible,
.license-notice-link:focus-visible {
  outline: 2px solid var(--ds-border-focused, #388bff);
  outline-offset: 2px;
}
/* Narrow macro column: the button goes full width under the text. */
@container (max-width: 520px) {
  .license-notice-grid { grid-template-columns: 20px 1fr; row-gap: 12px; }
  .license-notice-cta { grid-column: 2; }
  .license-notice-btn { width: 100%; }
  .license-notice-help { margin-top: 0; }
  .license-notice-row { grid-template-columns: 16px 1fr 24px; row-gap: 2px; }
  .license-notice-row-copy { grid-column: 2; grid-row: 2; justify-self: start; }
  .license-notice-close { grid-column: 3; grid-row: 1; align-self: start; }
}
@media (prefers-reduced-motion: reduce) {
  .license-notice,
  .license-notice-btn,
  .license-notice-btn svg,
  .license-notice-email,
  .license-notice-email[data-copied]::after { animation: none; transition: none; }
}
</style>
