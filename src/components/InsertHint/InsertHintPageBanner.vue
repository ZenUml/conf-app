<template>
  <InsertHintStrip
    v-if="eligible"
    @shown="onShown"
    @tab-change="onTabChange"
    @expand="onExpand"
    @replay="onReplay"
    @dismiss="onDismiss"
  />
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { view } from '@forge/bridge';
import { startClarityReplayFor, trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { markInsertHintDismissed, recordInsertHintImpression } from '@/utils/insertHint';
import { resolveInsertHintEligibility, type InsertHintAudience } from '@/utils/insertHintEligibility';
import type { InsertHintRollout } from '@/apis/aiTitleFeatureFlag';
import InsertHintStrip from './InsertHintStrip.vue';
import type { InsertHintSwitchSource, InsertHintTabId } from './insertHintTabs';

/**
 * Host of the insert hint in the page-banner slot: records the impression,
 * tracks the person's actions and closes the frame on dismiss. The strip
 * components themselves stay free of analytics and Forge calls.
 *
 * The cascade picked this banner from the synchronous gate only. Before the
 * strip mounts, the rollout flag and the newest-diagram search must
 * pass; until then nothing renders, so the frame stays 0 px high. Any other
 * outcome closes the frame without a word and counts no view.
 */
const eligible = ref(false);

onMounted(async () => {
  const result = await resolveInsertHintEligibility();
  if (result.status === 'eligible') {
    audience = result.audience;
    rollout = result.rollout;
    eligible.value = true;
    return;
  }
  try {
    await view.close();
  } catch (e) {
    console.debug('[insert-hint] view close failed', e);
  }
});

let tab: InsertHintTabId = 'mermaid';
let audience: InsertHintAudience | undefined;
let rollout: InsertHintRollout | undefined;
let shownAt = 0;
let impression = 0;

function track(
  name: 'insert_hint_shown' | 'insert_hint_tab_changed' | 'insert_hint_expanded' | 'insert_hint_replayed' | 'insert_hint_dismissed',
  extra: Record<string, unknown> = {},
) {
  // Counts and kinds only: no page, title or account in the properties.
  trackAnalyticsEvent(name, { feature_area: 'insert_hint', surface: 'page_banner', insert_hint_tab: tab, insert_hint_audience: audience, insert_hint_rollout: rollout, insert_hint_design: 'strip', ...extra } as never);
}

function onShown() {
  shownAt = Date.now();
  impression = recordInsertHintImpression();
  // Masked Clarity recording of the banner (flag- and geo-gated, as in the
  // editor). Every impression, not just the first: the replay is what shows
  // how people use the strip.
  startClarityReplayFor('insert_hint');
  // Volume: one `shown` per account per browser per 30-day cycle (the first impression of the cycle). The
  // reach is what we need; the later impressions are counted on the dismiss
  // event instead. 0 means the count could not be stored: still report it.
  if (impression <= 1) track('insert_hint_shown', { insert_hint_impression: impression });
}

function onTabChange(p: { tab: InsertHintTabId; source: InsertHintSwitchSource }) {
  tab = p.tab;
  // Automatic rotation is not a decision by the person; it is not tracked.
  if (p.source === 'auto') return;
  track('insert_hint_tab_changed', { insert_hint_source: p.source });
}

function onExpand(p: { tab: InsertHintTabId }) {
  tab = p.tab;
  track('insert_hint_expanded');
}

function onReplay(p: { tab: InsertHintTabId }) {
  tab = p.tab;
  track('insert_hint_replayed');
}

async function onDismiss() {
  // Persist and report before closing: view.close() tears the iframe down.
  markInsertHintDismissed();
  track('insert_hint_dismissed', {
    insert_hint_visible_ms: Math.max(0, Date.now() - shownAt),
    insert_hint_impression: impression,
  });
  try {
    await view.close();
  } catch (e) {
    console.debug('[insert-hint] view close failed', e);
  }
}
</script>
