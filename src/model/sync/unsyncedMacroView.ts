import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import type { DiagramLoadError } from '@/model/store2/types';

// ADR-0013 5.4 / P4: a flagged macro whose content is not on the host page
// yet shows nothing to anyone but its author's browser. Empty body, zero
// height: no placeholder, no message, no state.
export function renderNothingForUnsyncedMacro(): void {
  try {
    const app = document.getElementById('app');
    if (app) app.replaceChildren();
    document.documentElement.style.height = '0px';
    document.body.style.margin = '0';
    document.body.style.height = '0px';
    document.body.setAttribute('data-unsynced-macro', 'hidden');
  } catch {
    // nothing to render anyway
  }
}


/** Review item 7: the load-failed state for a flagged macro whose lookup failed. */
export function draftKeyLookupLoadError(): DiagramLoadError {
  return {
    directFetchStatus: 'other_error',
    retryable: true,
    errorClass: 'thrown',
    errorName: 'DraftKeyLookupFailed',
    errorMessage: 'The diagram could not be looked up on this page.',
  };
}

export function reportDraftKeyLookupFailed(surface: 'viewer' | 'editor', macroType: string): void {
  try {
    trackAnalyticsEvent('diagram_draft_key_lookup_failed', { feature_area: 'macro', surface, macro_type: macroType as any });
  } catch {
    // telemetry only
  }
}

const RETRY_DELAY_MS = 60_000;
const MAX_RETRIES = 3;

/** Reload the macro once a minute, at most three times per draftKey and tab session. */
export function scheduleDraftKeyLookupRetry(draftKey: string | null | undefined, delayMs = RETRY_DELAY_MS): void {
  if (!draftKey) return;
  try {
    const key = `zenuml.draftKeyLookupRetry.${draftKey}`;
    const n = Number(sessionStorage.getItem(key) || '0');
    if (n >= MAX_RETRIES) return;
    sessionStorage.setItem(key, String(n + 1));
    setTimeout(() => globalThis.location?.reload(), delayMs);
  } catch {
    // no retry without session storage; the next view tries again
  }
}
