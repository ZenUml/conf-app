// src/lib/decemberEmergencySampling.js
//
// December 2026 emergency sampling (owner decision 2026-12-04, analytics owner
// sign-off; see docs/analytics/events-catalog.md "December 2026 emergency
// sampling"). Active only while isDecemberEmergencyBudgetActive() is true
// (UTC calendar month of December 2026), then the earlier rates return.
//
// Plain JS on purpose: the browser bundle, the Forge export function
// (src/export.js) and the Cloudflare backend (functions/) all import it.
//
// Every rate here MULTIPLIES the rate the event already had, and the emitted
// event carries the product as `sample_rate`. Error/failure events are never
// listed here.
import { isDecemberEmergencyBudgetActive } from './octoberBudgetWindow.js';

/** Further keep-probability for the listed events (on top of current rates). */
export const DECEMBER_EMERGENCY_RATE = 0.1;

/** Per-user cohort share for macro_viewed and page_editor_opened. */
export const USER_COHORT_RATE = 0.1;

/** title_draft_requested `pending` / `no_diagram` rate in December (was 0.1). */
export const DECEMBER_TITLE_DRAFT_MISS_RATE = 0.01;

/** agent_link_mcp_button_shown placements that keep a further 10%. */
export const DECEMBER_SAMPLED_MCP_PLACEMENTS = new Set(['toolbar', 'more_menu']);

/** Events that keep a further DECEMBER_EMERGENCY_RATE on every emit path. */
export const DECEMBER_EMERGENCY_EVENTS = new Set([
  'macro_icon_requested',
  'png_export_state_changed',
  'related_diagrams_lookup_succeeded',
  'related_token_indicators_shown',
  'diagram_audience_registration_succeeded',
]);

/**
 * Round a product of keep-probabilities for the `sample_rate` stamp:
 * 0.1 * 0.1 is 0.010000000000000002 in floating point. Six decimals keep every
 * rate used here exact (smallest: 0.001).
 */
export function roundSampleRate(rate) {
  return Math.round(rate * 1e6) / 1e6;
}

/** Multiplier for `name` at `now`: DECEMBER_EMERGENCY_RATE or 1. */
export function decemberEmergencyFactor(name, now = Date.now()) {
  return isDecemberEmergencyBudgetActive(now) && DECEMBER_EMERGENCY_EVENTS.has(name)
    ? DECEMBER_EMERGENCY_RATE
    : 1;
}

/**
 * For emit paths with no other sampling (backend): null to drop, `{}` to send
 * unmarked, or `{ sample_rate }` to send stamped.
 */
export function decideDecemberEmergencySample(name, random = Math.random, now = Date.now()) {
  const rate = decemberEmergencyFactor(name, now);
  if (rate >= 1) return {};
  return random() < rate ? { sample_rate: rate } : null;
}

/**
 * Stable bucket in [0, 1) for a user id (FNV-1a + murmur3 finalizer, 32 bit). The same id always
 * gets the same bucket, so a user is in or out of every cohort-sampled event
 * together, across macros, iframes and days. Cohorts nest: bucket < 0.1 is
 * also < 0.5.
 */
export function userSampleBucket(id) {
  let h = 0x811c9dc5;
  const s = String(id);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  // murmur3 fmix32: FNV-1a alone leaves the high bits poorly mixed for ids
  // that differ only in their last characters.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 0x100000000;
}

/** Whether `id` is in the stable cohort of share `rate`. */
export function isUserInSampleCohort(id, rate) {
  return userSampleBucket(id) < rate;
}

/**
 * The one shared per-user selection (macro_viewed, page_editor_opened): in
 * December keep only users in the USER_COHORT_RATE cohort. No account id
 * (anonymous): sampled per occurrence at the same rate. Outside December:
 * keep at rate 1.
 */
export function userCohortSample(accountId, now = Date.now(), random = Math.random) {
  if (!isDecemberEmergencyBudgetActive(now)) return { keep: true, rate: 1 };
  const keep = accountId
    ? isUserInSampleCohort(accountId, USER_COHORT_RATE)
    : random() < USER_COHORT_RATE;
  return { keep, rate: USER_COHORT_RATE };
}
