<template>
  <p v-if="hidden" class="byline-hidden-notice" data-testid="byline-hidden-notice">
    “Diagrams Lite” and “View as diagram” are hidden on this site. To show them again, contact ZenUML support.
  </p>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { getBylineHidden } from '@/apis/bylineVisibility'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'

/**
 * Last line of the Lite Apps page (both designs) on a site where we hid the
 * links under page titles (docs/ops/byline-links.md). Nothing shows unless the
 * links are known to be hidden. No `data-app-page-section`, and its own event,
 * so the Apps page A/B test measures the same things as before.
 */
const props = withDefaults(defineProps<{ productType?: string }>(), {
  productType: () => import.meta.env.PRODUCT_TYPE,
})
const hidden = ref(false)

onMounted(async () => {
  // Anonymous viewers have no Forge user token, so the backend cannot answer them.
  if (props.productType !== 'lite' || !forgeGlobal.forgeContext?.accountId) return
  hidden.value = await getBylineHidden().catch(() => false)
  if (hidden.value) trackAnalyticsEvent('byline_hidden_notice_shown', { feature_area: 'byline', surface: 'dashboard' })
})
</script>

<style scoped>
.byline-hidden-notice { margin: 24px 0 0; font-size: 14px; line-height: 20px; color: #60646C; }
</style>
