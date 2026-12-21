<template>
  <section class="card usage" data-app-page-section="usage" data-testid="app-page-usage">
    <div class="card__head">
      <h2 class="card__title">
        Plan and usage
        <span v-if="state === 'over_limit' && anyPurchasable" class="badge badge--warn" data-testid="app-page-usage-badge">Over limit</span>
        <span v-else-if="state === 'within_limit' || state === 'empty'" class="badge badge--ok" data-testid="app-page-usage-badge">Within limit</span>
      </h2>
      <button type="button" class="link" data-testid="app-page-open-plan-usage" @click="emit('open-plan-usage')">Open Plan and usage →</button>
    </div>

    <p v-if="!usage && !error" class="muted" role="status">Loading usage…</p>
    <p v-else-if="error" class="muted" data-testid="app-page-usage-error">We could not load usage right now. Plan and usage has the full numbers.</p>

    <p v-else-if="state === 'empty'" class="muted" data-testid="app-page-usage-empty">
      No diagrams yet. Lite includes up to {{ limit }} diagrams in each space.
    </p>

    <template v-else-if="state === 'over_limit'">
      <div class="stats">
        <div>
          <div class="stat-value">{{ (usage?.totalMacros ?? 0).toLocaleString() }}</div>
          <div class="stat-label">Diagrams on this site</div>
        </div>
        <div>
          <div class="stat-value" :class="{ 'stat-value--warn': anyPurchasable }">{{ overLimitCount }}</div>
          <div class="stat-label">{{ overLimitCount === 1 ? 'Space' : 'Spaces' }} over the Lite limit of {{ limit }}</div>
        </div>
      </div>

      <ul class="spaces">
        <li v-for="s in shownOverLimit" :key="s.spaceKey" class="space space--over" :class="{ 'space--paid': isPaid(s.spaceKey) }" :data-testid="`app-page-over-limit-${s.spaceKey}`">
          <div class="space__text">
            <div class="space__key">{{ s.spaceKey }}</div>
            <div class="space__count">
              <b>{{ s.macroCount.toLocaleString() }} / {{ limit.toLocaleString() }} diagrams</b>
              <span v-if="canPurchase(s.spaceKey)" class="muted"> · new diagrams are blocked in this space</span>
            </div>
            <div v-if="canPurchase(s.spaceKey)" class="bar bar--warn" aria-hidden="true"><span style="width: 100%"></span></div>
          </div>
          <div class="space__action">
            <template v-if="canPurchase(s.spaceKey) && checkoutOpened[s.spaceKey]">
              <span class="muted">Checkout opened in a new tab</span>
              <button type="button" class="btn btn--secondary" :aria-label="`Open checkout again: ${s.spaceKey}`" @click="purchase(s)">Open again</button>
            </template>
            <template v-else-if="canPurchase(s.spaceKey)">
              <button type="button" class="btn btn--primary" :aria-label="`Unlock this space: ${s.spaceKey}`" @click="purchase(s)">Unlock this space</button>
              <span class="price">{{ priceLabel }}</span>
            </template>
            <span v-else class="muted license">{{ licenseLabel(s.spaceKey) }}</span>
          </div>
        </li>
      </ul>
      <p v-if="hiddenOverLimit > 0" class="muted small">{{ hiddenOverLimit }} more in Plan and usage.</p>
      <p v-if="anyPurchasable" class="muted small" data-testid="app-page-purchase-help">Unlock one space by card. Checkout opens in a new tab. No Confluence admin needed.</p>

      <div v-if="anyPurchasable" class="full-row">
        <span>Or remove the limit on every space with ZenUML Full.</span>
        <span class="full-row__actions">
          <button type="button" class="btn btn--secondary" data-testid="app-page-request-full" @click="emit('request-full')">Request Full</button>
          <button type="button" class="btn btn--subtle" data-testid="app-page-marketplace" @click="emit('marketplace', 'marketplace')">View on Marketplace</button>
        </span>
      </div>
      <p class="muted small">Counts update every few hours.</p>
    </template>

    <template v-else>
      <p class="intro">Lite includes up to {{ limit }} diagrams in each space. Your busiest spaces:</p>
      <ul class="spaces">
        <li v-for="s in busiest" :key="s.spaceKey" class="space space--bar" :data-testid="`app-page-busy-${s.spaceKey}`">
          <span class="space__key">{{ s.spaceKey }}</span>
          <span class="bar" aria-hidden="true"><span :style="{ width: `${Math.min(100, Math.round((s.macroCount / limit) * 100))}%` }"></span></span>
          <span class="space__ratio">{{ s.macroCount.toLocaleString() }} / {{ limit.toLocaleString() }}</span>
        </li>
      </ul>
      <p class="muted">
        Need more than {{ limit }} in a space?
        <button type="button" class="link" data-testid="app-page-compare-plans" @click="emit('marketplace', 'compare_plans')">Compare Lite and Full</button>
      </p>
      <p class="muted small">Counts update every few hours.</p>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PlanUsage } from '@/apis/planUsage'
import { getSpaceStatuses, type PaidStatus } from '@/apis/spaceStatuses'
import { enterpriseBundleCheckout } from '@/utils/paywall/enterpriseBundleCheckout'
import { BLACK_FRIDAY_OFFER, BLACK_FRIDAY_PRICE, BLACK_FRIDAY_PRICE_USD, bundleOfferCheckoutUrl } from '@/utils/paywall/bundleBlackFriday'
import { useBundleBlackFriday } from '@/utils/paywall/useBundleBlackFriday'
import { openBundleCheckout } from '@/utils/paywall/openBundleCheckout'
import { ENTERPRISE_BUNDLE_ANNUAL_COST } from '@/components/UpgradePrompt/upgradePrompt'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'

// The Lite usage block of the app page: the same numbers, purchase links and
// price as the Plan and usage page (PlanUsage.vue), so the two never disagree.
// Over the limit, "Unlock this space" and Request Full are on the first screen
// instead of behind a link (research 2026-12-12, P1).

const props = defineProps<{
  usage: PlanUsage | null
  error: boolean
  clientDomain: string
}>()

const emit = defineEmits<{
  (e: 'open-plan-usage'): void
  (e: 'request-full'): void
  (e: 'marketplace', action: 'marketplace' | 'compare_plans'): void
  (e: 'unlock', spaceKey: string): void
}>()

const SHOWN_OVER_LIMIT = 3
const BUSIEST = 3

const limit = computed(() => props.usage?.macrosLimit ?? 100)
const state = computed<'over_limit' | 'within_limit' | 'empty' | null>(() => {
  if (!props.usage) return null
  if (props.usage.overLimitSpaces.length > 0) return 'over_limit'
  return props.usage.totalMacros > 0 ? 'within_limit' : 'empty'
})
const overLimitCount = computed(() => props.usage?.overLimitSpaces.length ?? 0)
const shownOverLimit = computed(() => (props.usage?.overLimitSpaces ?? []).slice(0, SHOWN_OVER_LIMIT))
const hiddenOverLimit = computed(() => Math.max(0, (props.usage?.overLimitSpaces.length ?? 0) - SHOWN_OVER_LIMIT))
const busiest = computed(() =>
  [...(props.usage?.spaces ?? [])].filter((s) => s.macroCount > 0).sort((a, b) => b.macroCount - a.macroCount).slice(0, BUSIEST),
)

const paidStatuses = ref<Record<string, PaidStatus>>({})
const paidLoading = ref(false)
const checkoutOpened = ref<Record<string, boolean>>({})
const blackFriday = useBundleBlackFriday()
const priceLabel = computed(() => (blackFriday.value ? `${BLACK_FRIDAY_PRICE} first year` : `$${ENTERPRISE_BUNDLE_ANNUAL_COST} per space per year`))

function canPurchase(spaceKey: string): boolean {
  const status = paidStatuses.value[spaceKey]
  return !paidLoading.value && status?.isPaid === false && status?.decisionKnown === true && status.paywallExempt === false
}

// A space covered by a paid license is over the Lite count but not blocked:
// say so instead of the warning (seen on lite-dev, where both over-limit
// spaces are paid).
function isPaid(spaceKey: string): boolean {
  return !paidLoading.value && paidStatuses.value[spaceKey]?.isPaid === true
}
const anyPurchasable = computed(() => shownOverLimit.value.some((s) => canPurchase(s.spaceKey)))

function licenseLabel(spaceKey: string): string {
  if (paidLoading.value) return 'Checking license…'
  const status = paidStatuses.value[spaceKey]
  if (status?.paywallExempt === true) return 'Exempt from the Lite limit'
  return status?.isPaid === true ? 'Covered by a paid license' : 'License status unavailable'
}

watch(
  () => shownOverLimit.value.map((s) => s.spaceKey).join(','),
  async (keys) => {
    if (!keys) return
    paidLoading.value = true
    try {
      paidStatuses.value = await getSpaceStatuses(keys.split(','))
    } catch {
      paidStatuses.value = {}
    } finally {
      paidLoading.value = false
    }
  },
  { immediate: true },
)

async function purchase(space: { spaceKey: string; macroCount: number }) {
  if (!canPurchase(space.spaceKey)) return
  emit('unlock', space.spaceKey)
  // Same checkout surface and price as Plan and usage; entry_point_surface
  // tells this page's clicks apart.
  const checkout = enterpriseBundleCheckout(props.clientDomain, space.spaceKey, { surface: 'plan_usage' })
  trackAnalyticsEvent('paywall_bundle_cta_clicked', {
    feature_area: 'upgrade',
    surface: 'dashboard',
    entry_point_surface: 'apps_page',
    space_key: space.spaceKey,
    macro_count: space.macroCount,
    macro_limit: limit.value,
    bundle_price_usd: blackFriday.value ? BLACK_FRIDAY_PRICE_USD : ENTERPRISE_BUNDLE_ANNUAL_COST,
    ...(blackFriday.value ? { bundle_offer: BLACK_FRIDAY_OFFER } : {}),
    client_reference_id: checkout.clientReferenceId,
    checkout_click_id: checkout.clickId,
  })
  const url = blackFriday.value ? bundleOfferCheckoutUrl(checkout.url) : checkout.url
  const outcome = await openBundleCheckout(url, { surface: 'dashboard', checkoutSurface: 'plan_usage' })
  if (outcome === 'opened') checkoutOpened.value = { ...checkoutOpened.value, [space.spaceKey]: true }
}
</script>

<style scoped>
.usage .stats { display: grid; grid-template-columns: auto auto; justify-content: start; column-gap: 48px; margin: 4px 0 16px; }
.stat-value { font-size: 24px; font-weight: 500; line-height: 32px; font-variant-numeric: tabular-nums; }
.stat-value--warn { color: var(--ap-warning); }
.stat-label { font-size: 12px; line-height: 16px; color: var(--ap-text-low); }
.spaces { list-style: none; margin: 0 0 8px; padding: 0; display: grid; gap: 8px; }
.space--over {
  display: flex; justify-content: space-between; align-items: center; gap: 16px;
  padding: 12px 16px; border: 1px solid var(--ap-hairline); border-radius: 6px; background: var(--ap-bg-subtle);
}
.space__text { min-width: 0; flex: 1; }
.space__key { font-weight: 600; }
.space__count b { color: var(--ap-warning); font-weight: 600; }
.space--paid .space__count b { color: var(--ap-text-high); }
.space__count .muted { font-size: 12px; }
.space__action { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; flex-shrink: 0; }
.price { font-size: 12px; color: var(--ap-text-low); }
.license { font-size: 12px; }
.bar { display: block; height: 4px; border-radius: 2px; background: var(--ap-hairline); overflow: hidden; }
.bar > span { display: block; height: 100%; background: var(--ap-primary); border-radius: 2px; }
.bar--warn { margin-top: 8px; max-width: 360px; }
.bar--warn > span { background: #FFC53D; /* Radix amber9 */ }
.space--bar { display: grid; grid-template-columns: minmax(120px, 200px) minmax(80px, 420px) auto; align-items: center; gap: 16px; }
.space__ratio { font-variant-numeric: tabular-nums; color: var(--ap-text-low); }
.intro { margin: 0 0 12px; }
.full-row {
  display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;
  border-top: 1px solid var(--ap-hairline); margin-top: 16px; padding-top: 16px;
}
.full-row__actions { display: flex; gap: 8px; }
.small { font-size: 12px; line-height: 16px; margin-top: 8px; }

@media (max-width: 640px) {
  .space--over { flex-direction: column; align-items: stretch; }
  .space__action { align-items: stretch; }
  .space__action .btn { width: 100%; }
  .full-row { flex-direction: column; align-items: stretch; }
  .full-row__actions { flex-direction: column; }
  .full-row__actions .btn { width: 100%; }
  .space--bar { grid-template-columns: 1fr auto; }
  .space--bar .bar { grid-column: 1 / -1; grid-row: 2; }
}
</style>
