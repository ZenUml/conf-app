<template>
  <section v-if="view !== 'none'" class="site-settings" data-testid="site-settings" :data-view="view">
    <h2 class="site-settings__title">
      Site settings
      <span v-if="view !== 'notice'" class="site-settings__badge">Only admins see this</span>
    </h2>

    <p v-if="view === 'notice'" class="site-settings__text" data-testid="site-settings-notice">
      “Diagrams Lite” and “View as diagram” are hidden on this site. A Confluence admin turned them off.
    </p>

    <p v-else-if="view === 'loading'" class="site-settings__text" role="status">Loading…</p>

    <div v-else-if="view === 'load_failed'" class="site-settings__error" role="alert" data-testid="site-settings-load-failed">
      <span>{{ unconfirmed ? 'We couldn’t confirm your change. Try again to see the current setting.' : 'We couldn’t load this setting.' }}</span>
      <button type="button" class="site-settings__btn" @click="load">Try again</button>
    </div>

    <template v-else>
      <div class="site-settings__row">
        <div>
          <b :id="labelId">Show diagram links under page titles</b>
          <p :id="textId" class="site-settings__text">
            <template v-if="hidden && !saving">“Diagrams Lite” and “View as diagram” are hidden across the whole site, for everyone, including in new spaces.</template>
            <template v-else>
              “Diagrams Lite” appears under the title of every page. “View as diagram” appears on some pages.<br>
              If you turn this off, both are hidden across the whole site, for everyone. Existing diagrams are not affected.
            </template>
          </p>
        </div>
        <span class="site-settings__control">
          <span aria-live="polite" data-testid="site-settings-status">{{ saving ? 'Saving…' : hidden ? 'Off' : 'On' }}</span>
          <button
            type="button"
            role="switch"
            class="site-settings__switch"
            :aria-checked="switchOn ? 'true' : 'false'"
            :aria-labelledby="labelId"
            :aria-describedby="textId"
            :aria-disabled="saving ? 'true' : undefined"
            data-testid="site-settings-switch"
            @click="save(!hidden)"
          ><span class="site-settings__knob" /></button>
        </span>
      </div>

      <div v-if="hidden && !saving" class="site-settings__info" data-testid="site-settings-off-info">
        <p>Existing diagrams are not affected. People can still view and edit them.</p>
        <p>To create a diagram, type <code>/zenuml</code> or select + while editing a page, or use “Create a diagram” on the Confluence home page.</p>
        <p>Pages that are already open change after a reload.</p>
      </div>

      <div v-if="failure" class="site-settings__error" role="alert" data-testid="site-settings-save-failed">
        <span>{{ failureText }}</span>
        <button v-if="failure !== 'not_admin'" type="button" class="site-settings__btn" @click="save(!hidden)">Try again</button>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useId, watch } from 'vue'
import { getBylineVisibility, setBylineHidden } from '@/apis/bylineVisibility'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import type { AppPageSurface } from '@/utils/analytics/appPage'
import type { AnalyticsProperties } from '@/utils/analytics/types'

/**
 * The Lite site switch that hides both byline entries (Figma
 * WLN0t4sCeezSFe1YtyFulv, page "Lite 标题下方入口开关").
 *
 * It never shows a state it did not read. A failed first read shows nothing on
 * the Apps page and says so on the admin page, which only admins can open.
 * It has no `data-app-page-section` and sends its own events, so the Apps page
 * A/B test (utils/appPageExperiment.ts) measures the same things as before.
 */
const props = withDefaults(defineProps<{ surface: AppPageSurface; productType?: string }>(), {
  productType: () => import.meta.env.PRODUCT_TYPE,
})

const labelId = useId()
const textId = useId()
// Anonymous viewers have no Forge user token, so the backend cannot answer them.
const enabled = props.productType === 'lite' && Boolean(forgeGlobal.forgeContext?.accountId)
const loadState = ref<'loading' | 'failed' | 'ready'>('loading')
const hidden = ref(false)
const canManage = ref<boolean | null>(null)
const saving = ref(false)
/** The last save failed and the state could not be read after it. */
const unconfirmed = ref(false)
const failure = ref<'not_admin' | 'not_saved' | null>(null)

type View = 'none' | 'loading' | 'load_failed' | 'notice' | 'switch'
const view = computed<View>(() => {
  if (!enabled) return 'none'
  const onAdminPage = props.surface === 'admin_get_started'
  if (loadState.value === 'loading') return onAdminPage || canManage.value ? 'loading' : 'none'
  if (loadState.value === 'failed') return onAdminPage || canManage.value ? 'load_failed' : 'none'
  if (canManage.value) return 'switch'
  if (canManage.value === null && onAdminPage) return 'load_failed'
  return hidden.value ? 'notice' : 'none'
})
const switchOn = computed(() => (saving.value ? hidden.value : !hidden.value))
const failureText = computed(() => {
  if (failure.value === 'not_admin') return 'Your change was not saved. Only Confluence admins can change this setting.'
  return `Your change was not saved, so the links are still ${hidden.value ? 'hidden' : 'shown'}. Check your connection and try again.`
})

const statusOf = (e: unknown) => (typeof (e as { status?: unknown })?.status === 'number' ? (e as { status: number }).status : undefined)

function track(name: 'byline_setting_shown' | 'byline_setting_changed' | 'byline_setting_change_failed' | 'byline_setting_load_failed', extra: Partial<AnalyticsProperties> = {}) {
  trackAnalyticsEvent(name, {
    feature_area: 'byline',
    surface: props.surface === 'apps_page' ? 'dashboard' : 'get_started',
    entry_point_surface: props.surface,
    ...extra,
  })
}

async function read(): Promise<boolean> {
  try {
    const v = await getBylineVisibility()
    hidden.value = v.hidden
    // A failed check does not take back an earlier yes; the backend checks every write.
    canManage.value = v.canManage ?? canManage.value
    unconfirmed.value = false
    loadState.value = 'ready'
    return true
  } catch (e) {
    loadState.value = 'failed'
    track('byline_setting_load_failed', { http_status: statusOf(e) })
    return false
  }
}

async function load() {
  failure.value = null
  loadState.value = 'loading'
  await read()
}

async function save(target: boolean) {
  if (saving.value) return
  saving.value = true
  failure.value = null
  let error: unknown = null
  try {
    await setBylineHidden(target)
    hidden.value = target
  } catch (e) {
    error = e
    // A write can land and its answer get lost. Read the state again rather
    // than claim the old one; a failed read replaces the switch.
    unconfirmed.value = !(await read())
  }
  saving.value = false
  if (loadState.value === 'ready' && hidden.value === target) {
    track('byline_setting_changed', { is_byline_hidden: target })
    return
  }
  failure.value = statusOf(error) === 403 ? 'not_admin' : 'not_saved'
  track('byline_setting_change_failed', { is_byline_hidden: target, http_status: statusOf(error) })
}

let shownSent = false
watch(view, (v) => {
  if (shownSent || (v !== 'switch' && v !== 'notice')) return
  shownSent = true
  track('byline_setting_shown', { byline_setting_view: v, is_byline_hidden: hidden.value })
})

onMounted(() => { if (enabled) void read() })
</script>

<style scoped>
.site-settings {
  background: #fff; border: 1px solid #D9D9E0; border-radius: 8px; padding: 20px 24px; box-sizing: border-box;
  font-size: 14px; line-height: 20px; color: #1C2024; text-align: left;
}
.site-settings__title { display: flex; align-items: center; gap: 8px; margin: 0 0 12px; font-size: 16px; font-weight: 600; line-height: 24px; color: inherit; }
.site-settings__badge { background: #F1F2F4; color: #44546F; border-radius: 3px; padding: 0 6px; font-size: 11px; font-weight: 700; line-height: 16px; text-transform: uppercase; }
.site-settings__row { display: flex; justify-content: space-between; align-items: flex-start; gap: 32px; }
.site-settings__text { margin: 4px 0 0; font-size: 14px; line-height: 20px; color: #60646C; }
.site-settings__control { display: inline-flex; align-items: center; gap: 8px; flex-shrink: 0; font-weight: 500; color: #44546F; white-space: nowrap; }
.site-settings__switch { position: relative; width: 40px; height: 20px; padding: 0; border: 0; border-radius: 10px; background: #626F86; cursor: pointer; }
.site-settings__switch[aria-checked="true"] { background: #1F845A; }
.site-settings__switch[aria-disabled="true"] { opacity: 0.5; cursor: progress; }
.site-settings__switch:focus-visible, .site-settings__btn:focus-visible { outline: 2px solid #0C66E4; outline-offset: 2px; }
.site-settings__knob { position: absolute; top: 3px; left: 3px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform 0.15s; }
.site-settings__switch[aria-checked="true"] .site-settings__knob { transform: translateX(20px); }
.site-settings__info { margin-top: 16px; padding: 12px 16px; border-radius: 6px; background: #F9F9FB; }
.site-settings__info p { margin: 0; font-size: 14px; line-height: 20px; color: inherit; }
.site-settings__info p + p { margin-top: 6px; }
.site-settings__info code { background: #fff; padding: 0 4px; border-radius: 3px; font-size: 13px; }
.site-settings__error { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-top: 16px; padding: 12px 16px; border-radius: 6px; background: #FFECEB; color: #AE2E24; }
.site-settings__btn { flex-shrink: 0; font: inherit; font-weight: 500; color: #1C2024; background: #fff; border: 1px solid #D9D9E0; border-radius: 4px; padding: 5px 12px; cursor: pointer; }
@media (prefers-reduced-motion: reduce) { .site-settings__knob { transition: none; } }
</style>
