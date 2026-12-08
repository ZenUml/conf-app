<template>
  <LiteLicenceInactiveStrip
    v-if="record"
    :phrase="phrase"
    :message="message"
    :copy-state="copyState"
    @copy="onCopy"
    @dismiss="onDismiss"
  />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import { getView } from '@/model/globals/forgeGlobal'
import { getBaseUrl } from '@/utils/ContextParameters/ContextParameters'
import { writeClipboard } from '@/composables/agentLink/clipboard'
import {
  adminMessage,
  daysToUninstall,
  dismissLiteLicenceInactive,
  refreshLiteLicenceInactive,
  shownOfDay,
  uninstallPhrase,
  type LiteLicenceInactiveRecord,
} from '@/features/liteLicenceInactive/state'
import LiteLicenceInactiveStrip from './LiteLicenceInactiveStrip.vue'

/**
 * Page-banner host for the Lite licence-inactive notice (item 236). Shown to
 * every reader and editor of a Lite site whose free subscription was cancelled
 * while the app is still installed; routes/pageBanner.ts picked it from the
 * cached verdict. On mount it re-asks the backend (the frame is open anyway):
 * a site that reactivated closes the banner and caches the negative.
 */
const props = defineProps<{ record: LiteLicenceInactiveRecord | null }>()

const COPIED_MS = 3000
const now = Date.now()
const phrase = props.record ? uninstallPhrase(props.record.predictedUninstall, now) : ''
const days = props.record ? daysToUninstall(props.record.predictedUninstall, now) : NaN
let siteHost = ''
try {
  siteHost = getBaseUrl() ? new URL(getBaseUrl()).host : ''
} catch {
  siteHost = ''
}
const message = adminMessage(siteHost, phrase)
const copyState = ref<'idle' | 'copied' | 'failed'>('idle')
let copiedTimer: ReturnType<typeof setTimeout> | undefined

function baseProps() {
  return {
    feature_area: 'license_notice' as const,
    surface: 'page_banner' as const,
    license_notice_basis: 'lite_licence_inactive' as const,
    ...(Number.isFinite(days) ? { days_to_uninstall: days } : {}),
  }
}

async function closeView() {
  try {
    const view = await getView()
    await view.close()
  } catch (e) {
    console.debug('[lite-licence-inactive] view close failed', e)
  }
}

onMounted(async () => {
  if (!props.record) {
    await closeView()
    return
  }
  // Exposure: once per browser x site x UTC day. The banner itself shows on
  // every load. Never forces a session replay (trackAnalyticsEvent.ts).
  if (shownOfDay(now)) trackAnalyticsEvent('license_notice_shown', baseProps())
  const fresh = await refreshLiteLicenceInactive()
  if (fresh === null) await closeView()
})

onBeforeUnmount(() => clearTimeout(copiedTimer))

async function onCopy() {
  trackAnalyticsEvent('license_notice_admin_message_copied', baseProps())
  const ok = await writeClipboard(message)
  clearTimeout(copiedTimer)
  if (!ok) {
    // Forge may deny the clipboard: show the message for manual copy.
    copyState.value = 'failed'
    return
  }
  copyState.value = 'copied'
  copiedTimer = setTimeout(() => { copyState.value = 'idle' }, COPIED_MS)
}

async function onDismiss() {
  // Persist before closing: view.close() tears the iframe down.
  dismissLiteLicenceInactive()
  await closeView()
}
</script>
