import { enterpriseBundleCheckout } from '@/utils/paywall/enterpriseBundleCheckout'
import { ref, computed } from 'vue'
import type { MacroCountSource, PaywallPolicySource } from '@/utils/analytics/catalog'
import getFeatureFlagsForCurrentDomain from "@/apis/featureFlags"
import macroMetrics from "@/services/MacroMetrics"
import { getClientDomain, getSpaceKey } from "@/utils/ContextParameters/ContextParameters"
import globals from '@/model/globals'
import { callRemote } from '@/utils/requestUtil'
import { MARKETPLACE_UPGRADE_URL } from '@/features/licenseNotice/licenseNotice'
import { parseSiteEnforcement, type SiteEnforcement } from '@/features/licenseNotice/siteEnforcementNotice'
import { parseLiteLicenceInactive, type LiteLicenceInactiveRecord } from '@/features/liteLicenceInactive/state'
import { writeTargetingMarker, toMarkerSeverity } from '@/utils/paywall/warningBanner'

import { MACROS_LIMIT } from '@/utils/paywall/macrosLimit'
const WARNING_THRESHOLD = 85
const BASE_UPGRADE_URL = MARKETPLACE_UPGRADE_URL
const BASE_LEARN_MORE_URL = 'https://zenuml.com/upgrade'

const macrosCreated = ref<number>(0)
// Where `macrosCreated` came from / why it is unusable — the #302 fail-open
// signal, surfaced on `paywall_gate_evaluated`. 'undefined' pre-read and when
// the read returns undefined; 'zero' when the read returns total:0.
const macroCountSource = ref<MacroCountSource>('undefined')
// Which policy produced the effective Lite paywall decision (lite-paywall-
// default-on). Starts 'fail_open' (the safe default before a real decision
// is loaded) and stays 'fail_open' for the whole session on a non-Lite
// variant, a missing/unreadable/malformed PAYWALL_EXEMPT lookup, or a
// rejected /feature-flags call. Rides on paywall_gate_evaluated.
const policySource = ref<PaywallPolicySource>('fail_open')
// Effective paywall-enabled boolean — kept under its legacy CSS name for
// compatibility (return value `cssEnabled`, the page-banner marker's
// `customerSuccessServiceEnabled` field, and saved Mixpanel queries). `true`
// only when `policySource` is 'default_on'.
const customerSuccessServiceEnabled = ref<boolean>(false)
const spacePaidStatus = ref<boolean>(false)
// The recovery gate needs a positive unpaid verdict; an outage is not unpaid.
const spacePaidStatusKnown = ref(false)
const serverPaywallExempt = ref<boolean | undefined>(undefined)
// Which grant satisfied spacePaidStatus — 'user_license' (per-requester
// extension), 'space_license' (whole-space extension or a paid plan), or
// 'paid_rail' (D1 ForgeInstallation trial-window suppression — see
// functions/api/space-status.ts checkPaidRail). Undefined when the space
// isn't paid. Rides on paywall_gate_evaluated.
const spacePaidSource = ref<'user_license' | 'space_license' | 'paid_rail' | undefined>(undefined)
const currentSpaceKey = ref<string>('')
// Per-site enforcement decision from /api/space-status; null = off or unreadable.
const siteEnforcement = ref<SiteEnforcement | null>(null)
// Lite only (item 236): this site's free subscription was cancelled; null = no record.
const liteLicenceInactive = ref<LiteLicenceInactiveRecord | null>(null)

let initializing: Promise<void> | null = null
let macroMetricsLoaded = false;
let cssFlagLoaded = false;
let spacePaidStatusLoaded = false;
let spaceKeyLoaded = false;

export function useCustomerSuccessService() {
  const actionRequired = computed(() => {
    if (!globals.apWrapper.isLite()) return false
    if (!spacePaidStatusKnown.value || serverPaywallExempt.value !== false || spacePaidStatus.value) return false
    return macrosCreated.value >= WARNING_THRESHOLD && customerSuccessServiceEnabled.value
  })

  // Retired 2026-09: the paywall no longer blocks editing at any macro count.
  // Over-limit spaces are nudged via PaywallWarningBanner (non-blocking,
  // dismiss-for-7-days) instead of the PaywallGate modal. Kept as a computed
  // (rather than deleting the predicate/mount plumbing) because the
  // replacement Plan-and-usage / Request-Full flow may reintroduce a gate
  // here later — see the paywall redesign spec, item 1.
  const shouldBlockActions = computed(() => false)
  // Server-decided: the site is at `block_edit` and this space is enforced. Never compare a count here.
  const editRequestGateApplies = computed(() => siteEnforcement.value?.effects.requestEdit === true)
  // Server-decided: the site is at `block_create` or later. Creating asks for the same `edit` request.
  const createRequestGateApplies = computed(() => siteEnforcement.value?.effects.blockCreate === true)

  const severity = computed(() => {
    if (macrosCreated.value >= MACROS_LIMIT) return 'critical'
    if (macrosCreated.value >= WARNING_THRESHOLD) return 'warning'
    return 'normal'
  })

  const upgradeUrl = computed(() => {
    const domain = getClientDomain()
    return `${BASE_UPGRADE_URL}?domain=${domain}`
  })

  const enterpriseBundleUrl = computed(() => {
    // client_reference_id rides the Payment Link into the Checkout Session and
    // comes back verbatim in Stripe's payment records, so a $299 payment can
    // be attributed to tenant+space without asking the customer to type
    // anything. Stripe accepts only [A-Za-z0-9_-] (≤200 chars) and silently
    // drops the whole parameter otherwise — sanitise, because personal space
    // keys start with "~". Prefer currentSpaceKey (same identity the KV space
    // license is granted against) and fall back to the synchronous context
    // read before it loads.
    return enterpriseBundleCheckout(getClientDomain(), currentSpaceKey.value || getSpaceKey(), { surface: 'upgrade_prompt' }).url
  })

  const learnMoreUrl = computed(() => {
    const domain = getClientDomain()
    return `${BASE_LEARN_MORE_URL}?domain=${domain}`
  })

  async function loadMacroMetrics(): Promise<void> {
    if (macroMetricsLoaded) {
      return;
    }

    try {
      if (localStorage.mockMacroCount) {
        const mockCount = parseInt(localStorage.mockMacroCount)
        if (!isNaN(mockCount) && mockCount >= 0) {
          macrosCreated.value = mockCount
          macroCountSource.value = 'mock'
          macroMetricsLoaded = true;
          return;
        }
      }

      const metrics = await macroMetrics.getMacroMetrics()
      if (metrics?.total) {
        macrosCreated.value = metrics.total
        macroCountSource.value = metrics.source === 'kv' ? 'kv' : 'collect'
      } else if (metrics) {
        // Read returned an object but total is 0/falsy (empty / under-return) —
        // #302 fail-open: gate sees 0 and does not fire on an over-limit space.
        macroCountSource.value = 'zero'
      } else {
        // Read returned undefined (KV miss + collect failed, or an outer throw
        // swallowed inside getMacroMetrics) — the other #302 fail-open path.
        macroCountSource.value = 'undefined'
      }
      macroMetricsLoaded = true;
    } catch (error) {
      console.error('Error loading macro metrics:', error)
      macroCountSource.value = 'undefined'
    }
  }

  // Resolve the fixed Lite paywall policy: on by default, unless the backend
  // returns an explicit exemption, unless the lookup itself is unavailable
  // (missing/malformed KV, rejected fetch) — in which case the decision fails
  // open. Non-Lite variants never make the PAYWALL_EXEMPT lookup at all; the
  // effective paywall stays disabled for the whole session.
  async function loadPaywallPolicy(): Promise<void> {
    if (cssFlagLoaded) {
      return;
    }

    if (!globals.apWrapper.isLite()) {
      // Leave the effective paywall disabled and do not request the new
      // feature at all — Full/Diagramly/AsyncAPI have no paywall.
      policySource.value = 'fail_open'
      customerSuccessServiceEnabled.value = false
      cssFlagLoaded = true;
      return;
    }

    try {
      if (localStorage.mockCSSEnabled !== undefined) {
        // Legacy-named dev/test override, retained as the effective decision
        // override (design doc): 'true' behaves like default_on, 'false'
        // behaves like an explicit exemption. Does not traverse the real
        // PAYWALL_EXEMPT lookup.
        const mockEnabled = localStorage.mockCSSEnabled === 'true'
        policySource.value = mockEnabled ? 'default_on' : 'exemption'
        customerSuccessServiceEnabled.value = mockEnabled
        cssFlagLoaded = true;
        return;
      }

      const flags: any = await getFeatureFlagsForCurrentDomain(['PAYWALL_EXEMPT'])
      if (typeof flags.PAYWALL_EXEMPT !== 'boolean') {
        // Absent property: missing/unreadable/malformed KV, or the lookup
        // itself failed inside getFeatureFlagsForCurrentDomain (which turns
        // any transport error into `{}`). Fail open — never treat "unknown"
        // as "safe to restrict".
        policySource.value = 'fail_open'
        customerSuccessServiceEnabled.value = false
      } else if (flags.PAYWALL_EXEMPT) {
        policySource.value = 'exemption'
        customerSuccessServiceEnabled.value = false
      } else {
        policySource.value = 'default_on'
        customerSuccessServiceEnabled.value = true
      }
    } catch (error) {
      console.error("❌ Error loading paywall policy:", error);
      policySource.value = 'fail_open'
      customerSuccessServiceEnabled.value = false
    } finally {
      // Mark loaded even on failure: an unavailable decision is resolved for
      // this iframe's lifecycle, not retried into a surprise mid-session
      // restriction.
      cssFlagLoaded = true;
    }
  }

  async function loadSpaceKey(): Promise<void> {
    if (spaceKeyLoaded) return;

    if (localStorage.mockSpaceKey) {
      currentSpaceKey.value = localStorage.mockSpaceKey
      spaceKeyLoaded = true
      return;
    }

    try {
      const space = await globals.apWrapper.getCurrentSpace()
      currentSpaceKey.value = space?.key || ''
    } catch (e) {
      console.warn('Could not get spaceKey from page context:', e)
    } finally {
      spaceKeyLoaded = true
    }
  }

  async function loadSpacePaidStatus(): Promise<void> {
    if (spacePaidStatusLoaded) {
      return;
    }

    if (!globals.apWrapper.isLite()) {
      spacePaidStatus.value = true;
      spacePaidStatusKnown.value = true;
      spacePaidStatusLoaded = true;
      return;
    }

    try {
      if (localStorage.mockSpacePaid !== undefined) {
        spacePaidStatus.value = localStorage.mockSpacePaid === 'true'
        spacePaidStatusLoaded = true;
        return;
      }

      await loadSpaceKey()
      const spaceKey = currentSpaceKey.value

      // READ BY docs/reference/paid-space-detection.md:29
      console.log('🔍 Checking space paid status...')
      const response = await callRemote(`/api/space-status?spaceKey=${encodeURIComponent(spaceKey)}`, 'GET')

      if (response && typeof response.isPaid === 'boolean') {
        serverPaywallExempt.value = typeof response.paywallExempt === 'boolean' ? response.paywallExempt : undefined
        spacePaidStatus.value = response.isPaid
        spacePaidStatusKnown.value = response.decisionKnown === true && !response.error
        spacePaidSource.value = response.isPaid ? response.source : undefined
        siteEnforcement.value = parseSiteEnforcement(response.enforcement)
        liteLicenceInactive.value = parseLiteLicenceInactive(response.liteLicenceInactive)
        console.log('💳 Space paid status:', {
          isPaid: response.isPaid,
          source: response.source,
        })
      }

      spacePaidStatusLoaded = true;
    } catch (error) {
      console.error("❌ Error loading space paid status:", error);
      spacePaidStatus.value = false;
      spacePaidStatusLoaded = true;
    }
  }

  // Paywall page-banner targeting (Phase 3 redesign). Persist a per-space marker
  // so the global page-banner iframe — which has no live macro context — can
  // find candidates on a later page load, even on a page without a macro.
  // The banner checks the server before showing. Only a Lite macro writes this key.
  // Identity is derived via the shared helper (getClientDomain + getSpaceKey) so
  // the macro-side write and banner-side read produce byte-identical keys.
  function persistTargetingMarker() {
    if (!globals.apWrapper.isLite()) return;
    // writeTargetingMarker fails closed internally (catches, warns, returns) —
    // no outer try/catch needed here.
    writeTargetingMarker({
      severity: toMarkerSeverity(severity.value),
      macroCount: macrosCreated.value,
      spacePaid: spacePaidStatus.value,
      customerSuccessServiceEnabled: customerSuccessServiceEnabled.value,
      updatedAt: new Date().toISOString(),
    });
  }

  // The macro entry and the viewer both call this during one render; callers
  // that arrive while a load is in flight share it instead of fetching again.
  const initialize = (): Promise<void> => {
    initializing ??= (async () => {
      await Promise.all([
        loadMacroMetrics(),
        loadPaywallPolicy(),
        loadSpacePaidStatus(),
        loadSpaceKey(),
      ]);
      if (serverPaywallExempt.value === true) {
        policySource.value = 'exemption';
        customerSuccessServiceEnabled.value = false;
      }
      persistTargetingMarker();
    })().finally(() => { initializing = null })
    return initializing
  }

  return {
    macrosCreated,
    macroCountSource,
    spaceKey: currentSpaceKey,
    actionRequired,
    shouldBlockActions,
    editRequestGateApplies,
    createRequestGateApplies,
    severity,
    upgradeUrl,
    enterpriseBundleUrl,
    learnMoreUrl,
    spacePaid: spacePaidStatus,
    spacePaidStatusKnown,
    spacePaidSource,
    siteEnforcement,
    liteLicenceInactive,
    // Legacy-named alias of the effective paywall-enabled boolean, kept for
    // saved-query compatibility until downstream consumers migrate to
    // paywallPolicySource.
    cssEnabled: customerSuccessServiceEnabled,
    paywallPolicySource: policySource,
    initialize,
  }
}

;(useCustomerSuccessService as any).__resetForTests = () => {
  macrosCreated.value = 0
  macroCountSource.value = 'undefined'
  policySource.value = 'fail_open'
  customerSuccessServiceEnabled.value = false
  spacePaidStatus.value = false
  spacePaidStatusKnown.value = false
  serverPaywallExempt.value = undefined
  spacePaidSource.value = undefined
  siteEnforcement.value = null
  liteLicenceInactive.value = null
  initializing = null
  currentSpaceKey.value = ''
  macroMetricsLoaded = false
  cssFlagLoaded = false
  spacePaidStatusLoaded = false
  spaceKeyLoaded = false
}

export function getUpgradeContext() {
  return {
    macro_count: macrosCreated.value,
    macro_limit: MACROS_LIMIT,
    macro_usage_pct: Math.round((macrosCreated.value / MACROS_LIMIT) * 100),
    space_key: currentSpaceKey.value,
  };
}
