import {
  getClientDomain,
  getSpaceKey,
} from "@/utils/ContextParameters/ContextParameters";
import mixpanel, { MIXPANEL_RECORDER_SRC } from "@/utils/analytics/mixpanelClient";
import {DiagramType} from "@/model/Diagram/Diagram";
import forgeGlobal from "@/model/globals/forgeGlobal";
import { decideSample } from "@/utils/analytics/eventSampling";
import { normalizeProductType, type ProductType } from "@/utils/analytics/productType";
import { isOctoberReplayBudgetActive } from "@/utils/analytics/octoberReplayBudget";
import { safeLocalStorage } from "@/utils/storage/safeStorage";

let initialized = false;
let identified = false;
const unknownUserAccountId  = "unknown_user_account_id";

const initMixpanel = () => {
  if(!initialized) {
    mixpanel.init(import.meta.env.VITE_MIXPANEL_TOKEN, {
      debug: true,
      track_pageview: false,
      autocapture: false,
      persistence: "localStorage",
      ignore_dnt: true,
      ...(isOctoberReplayBudgetActive() ? { record_sessions_percent: 0 } : {}),
      // Keep in step with trackAnalyticsEvent.ts: whichever path initializes
      // first fixes the recorder config for this iframe.
      record_console: true,
      record_network: true,
      recorder_src: MIXPANEL_RECORDER_SRC,
    });
    initialized = true;
  }
};

export function _resetLegacyMixpanelForTesting(): void {
  initialized = false;
  identified = false;
}

const mixpanelIdentify = () => {
  if(!identified) {
    const userAccountId = getCurrentUserAccountId();
    try {
      mixpanel.identify(userAccountId);

      identified = userAccountId !== unknownUserAccountId;
    } catch(e) {
      console.error("Error in calling mixpanel.identify", e);
    }
  }
};

export function getUrlParam(param: string): string | undefined {
  try {
    const matches = new RegExp(param + "=([^&]*)").exec(window.location.search);
    return (
      (matches && matches[1] && decodeURIComponent(matches[1])) || undefined
    );
  } catch (e) {
    return undefined;
  }
}

interface EventDetails {
  // user
  user_account_id: string;
  // confluence and macro
  client_domain: string;
  confluence_space: string;
  macro_uuid?: string;
  product_type?: string;
  // event
  event_category: string;
  event_label: string;
  app_version?: string;
  app_commit?: string;
  // Volume-sampling marker — present (< 1) when this event was down-sampled.
  sample_rate?: number;
  [key: string]: string | number | boolean | undefined;
}

export type EventCategory = DiagramType
  | 'error' | 'warning' | 'info'
  | 'macro' | 'ai' | 'analytics'
  | 'user' | 'system' | 'performance';

/**
 * trackEvent is an async function but not awaitable on purpose.
 * 1. Main process will not wait for the tracking to finish.
 * 2. If there is an error in tracking, it will not affect the main process.
 * @param label
 * @param action
 * @param category
 * @param resetEventDetails
 */
export function trackEvent(
  label: string,
  action: string,
  category: EventCategory | string,
  resetEventDetails: Record<string, any> = {}
) {
  void _awaitableTrackEvent(label, action, category, resetEventDetails);
}

// awaitable function for testing
export async function _awaitableTrackEvent(
  label: string,
  action: string,
  category: EventCategory | string,
  resetEventDetails: Record<string, any> = {}
) {
  // Volume sampling: drop / down-sample high-volume diagnostics before any init
  // or network cost. Keyed on `action` (the Mixpanel event name for this path).
  // Error events are never down-sampled: decideSample keys only on the action
  // name, so a sampled action like `sync_custom_content` (0.1) would otherwise
  // drop ~90% of its *error* occurrences too, undercounting failures ~10×
  // (conf-app#267). eventSampling.ts documents rate 1 for error events — honor it.
  const sample = category === 'error' ? { keep: true, rate: 1 } : decideSample(action);
  if (!sample.keep) return;
  try {
    initMixpanel();
    mixpanelIdentify();

    let eventDetails = {
      event_category: category || "unknown",
      event_label: label || "",
      ...resetEventDetails,
      ...(sample.rate < 1 ? { sample_rate: sample.rate } : {}),
    } as EventDetails;
    // make sure event is still sent out even if there are errors in setting up the event details
    try {
      eventDetails = {
        ...eventDetails,
        user_account_id: getCurrentUserAccountId(),
        client_domain: getClientDomain() || "unknown_atlassian_domain",
        confluence_space: getSpaceKey() || "unknown_space",
        macro_uuid: await getMacroUuid(),
        product_type: _getProductType(),
        app_version: import.meta.env.VITE_APP_VERSION,
        app_commit: import.meta.env.VITE_APP_COMMIT,
      };
    } catch (e) {
      console.error(e);
    }

    try {
      mixpanel.track(action, Object.assign({}, eventDetails));
    } catch (e) {
      console.error("Error in calling mixpanel.track", e);
    }
  } catch (e) {
    console.error(
      "Error in trackingEvent. Please report to our helpdesk: https://zenuml.atlassian.net/servicedesk/customer/portals",
      e
    );
  }
}

function getCurrentUserAccountId(): string {
  return (
    // @ts-ignore
    window.globals?.apWrapper?.currentUser?.atlassianAccountId ||
    unknownUserAccountId
  );
}

async function getMacroUuid(): Promise<string> {
  // For Forge, use localId from context (stable macro identifier)
  if (forgeGlobal.isForge && forgeGlobal.forgeContext?.localId) {
    return forgeGlobal.forgeContext.localId;
  }

  // Fallback for Connect or when context not ready
  // @ts-ignore
  const macroData = await window.globals?.apWrapper.getMacroData();
  return macroData?.uuid || "unknown_macro_uuid";
}

function _getProductType(): ProductType {
  return normalizeProductType(import.meta.env.PRODUCT_TYPE);
}

export function addonKeyForProductType(productType: string | undefined): string {
  switch (productType) {
    case "lite":
      return "com.zenuml.confluence-addon-lite";
    case "diagramly":
      return "gptdock-confluence";
    case "asyncapi":
      return "my-api";
    case "full":
    default:
      return "com.zenuml.confluence-addon";
  }
}

export function addonKey() {
  return addonKeyForProductType(import.meta.env.PRODUCT_TYPE);
}

/**
 * The Connect key this build's development environment was deployed with, when
 * it is not the variant's fixed key; '' otherwise (every staging and production
 * build). Only custom-content types use it: `addonKey()` stays the variant's
 * fixed key because the backend and analytics read it as the variant's identity.
 */
export function connectKeyOverride(): string {
  return import.meta.env.CONNECT_KEY_OVERRIDE || '';
}

/**
 * Serialize any caught value into a string suitable for Mixpanel event labels.
 * Handles Error objects, DOM Events ({isTrusted:true}), and other non-serializable values.
 */
export function serializeError(e: unknown): string {
  if (e instanceof Error) {
    return e.message;
  }
  if (e && typeof e === 'object') {
    if ('message' in e && typeof (e as any).message === 'string') {
      return (e as any).message;
    }
    // DOM Event objects serialize to {isTrusted:true} — extract type instead
    if ('isTrusted' in e && e instanceof Event) {
      return `DOM ${e.type} event (no error message)`;
    }
    const json = JSON.stringify(e);
    return json === '{}' ? `Non-serializable error: ${Object.prototype.toString.call(e)}` : json;
  }
  return String(e);
}

export function getLocalStorageKey(key: string) {
  return `${key}-${getClientDomain()}`;
}

export function getLocalState(key: string, DEFAULT_STATE: any) {
  try {
    const localState = window.localStorage.getItem(getLocalStorageKey(key));
    return (localState && JSON.parse(localState)) || DEFAULT_STATE;
  } catch (e) {
    return DEFAULT_STATE;
  }
}

/** Best-effort: returns false instead of throwing when storage is blocked or full (#899). */
export function setLocalState(key: string, state: any): boolean {
  return safeLocalStorage.setJson(getLocalStorageKey(key), state);
}
