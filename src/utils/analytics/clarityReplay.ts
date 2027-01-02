/**
 * Microsoft Clarity session replay for the editor and fullscreen iframes, and
 * for the insert hint and Lite welcome while they are visible. Both opt in
 * explicitly from their own iframe.
 *
 * Privacy contract (stated on the Marketplace Privacy & Security tab):
 * - `content: false` masks all text and images, so diagram source, titles and
 *   rendered labels never leave the browser.
 * - `track: false` sets no Clarity cookies and denies ad/analytics storage.
 * - The Clarity package patch omits browsing-context metadata (page URL,
 *   referrer, title, ancestor origins) and account hints.
 *   `clarity.identify(accountId)` emits the SHA-256 account hash. Anonymous
 *   viewers stay unidentified.
 * - Each recording is labelled (custom tags, clarityTags.ts) with the app
 *   variant (`product_type`), the app screen (`mode`, plus `surface` and
 *   `moduleKey`), the diagram type (`macro_type`), whether the site is ours
 *   (`site_type`), the Confluence site's atlassian.net subdomain
 *   (`client_domain`, e.g. `acme`) and the release (`app_version`). Labels never
 *   hold a user id, page title, diagram content or full URL. `client_domain` is
 *   the only place the site name reaches Clarity; drop it with
 *   CLARITY_SEND_CLIENT_DOMAIN below.
 * - A browser that sends Global Privacy Control (`navigator.globalPrivacyControl
 *   === true`) is never recorded, as the privacy policy promises. The check
 *   runs before any request to stats.zenuml.com and before the internal-site
 *   gate, so no test override can skip it.
 * - A site or account that asked support to opt out is never recorded: the
 *   backend answers CLARITY_OPT_OUT from the `CLARITY_OPT_OUT` KV list, and
 *   anything but a clear "not opted out" means no recording.
 * - Our own sites (internal, staging and dev tunnels) and any non-production
 *   Forge environment are never recorded, so test traffic does not fill the
 *   dashboard or the recording quota.
 * - Visitors in the EEA, UK and Switzerland are never recorded: the
 *   stats.zenuml.com Worker answers /clarity/allow from the visitor's country,
 *   and anything but a clear yes means no recording (a "no", a timeout and an
 *   unreachable host are told apart in the outcome, not in the behaviour).
 *
 * Network: the SDK is bundled from npm and uploads to stats.zenuml.com, which
 * forwards to s.clarity.ms. The manifest already allows https://*.zenuml.com,
 * so no egress host is added (an added host makes a major Forge version).
 *
 * Variants: Lite and Diagramly only; their Marketplace listings disclose Clarity.
 */
import { getContext } from "@/model/globals/forgeGlobal";
import { getClientDomain } from "@/utils/ContextParameters/ContextParameters";
import type { ClarityReplayOutcome } from "./catalog";
import {
  _resetClarityTagsForTests,
  bindClarityTags,
  clarityContextTags,
  setClarityTag,
  type ClarityTagKey,
} from "./clarityTags";
import { normalizeProductType } from "./productType";

// Whether recordings carry the `client_domain` tag (the site's atlassian.net
// subdomain). Kept by owner decision (2026-12-19); the Marketplace Privacy &
// Security text must name it before a release sends it. False stops it.
export const CLARITY_SEND_CLIENT_DOMAIN = true;

const RECORDED_VARIANTS = new Set(["lite", "diagramly"]);
// Public project id (it appears in every page that runs Clarity).
export const CLARITY_PROJECT_ID = "zg2ym7yzjh";
export const CLARITY_PROXY = "https://stats.zenuml.com";
const GEO_CACHE_KEY = "zenuml.clarityGeoAllow";
// Test switch: localStorage `zenuml.clarityTest = "1"` in the macro iframe lets
// Clarity start on our own sites and in staging/development, so its tags can
// be checked on a PR preview. It skips only that gate (opt-out, geo, variant
// and surface still apply) and tags the session `site_type=test`. Whoever
// sets it must abort the upload to /clarity/collect so nothing reaches Clarity.
export const CLARITY_TEST_SWITCH_KEY = "zenuml.clarityTest";
const GEO_TIMEOUT_MS = 2000;
const SESSION_ID_TIMEOUT_MS = 5000;

/** What the geo check learned: the Worker's answer, or why there was none. */
export type GeoAnswer = "allow" | "deny" | "timeout" | "unreachable";

export interface ClarityReplayResult {
  outcome: ClarityReplayOutcome;
  sessionId?: string;
  /** Player link of this recording (needs Clarity's visitor id as well). */
  replayUrl?: string;
}

interface ForgeContextLike {
  cloudId?: string;
  accountId?: string;
  environmentType?: string;
  siteUrl?: string;
  moduleKey?: string;
  extension?: {
    type?: string;
    modal?: { macroMode?: string; diagramType?: string };
    macro?: { isConfiguring?: boolean };
  };
}

interface ClarityLike {
  start(config: Record<string, unknown>): void;
  set(key: string, value: string): void;
  identify(customId: string): unknown;
  metadata(cb: (data: { sessionId?: string; userId?: string }) => void, wait?: boolean): void;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export type ClarityReplaySurface = "editor" | "fullscreen" | "insert_hint" | "welcome";

export interface ClarityReplayDeps {
  /** Set by a host that knows it should be recorded (the insert-hint banner). */
  surface?: ClarityReplaySurface;
  /** Prevent a closing modal from starting or sending a first replay packet. */
  signal?: AbortSignal;
  getForgeContext?: () => Promise<ForgeContextLike | undefined>;
  /** Build variant; defaults to the PRODUCT_TYPE the bundle was built for. */
  productType?: string;
  /** The backend feature-flag answer; CLARITY_OPT_OUT must be false to record. */
  fetchOptOut?: (accountId: string | undefined) => Promise<Record<string, unknown>>;
  /** A boolean is accepted as allow/deny; a rejection counts as unreachable. */
  fetchGeo?: () => Promise<GeoAnswer | boolean>;
  loadClarity?: () => Promise<ClarityLike>;
  storage?: StorageLike | null;
  /** Release tag; defaults to VITE_APP_VERSION, as Mixpanel's app_version. */
  appVersion?: string;
  /** Site subdomain; defaults to getClientDomain(), as Mixpanel's client_domain. */
  getClientDomain?: () => string;
  /** Whether the test switch is on; defaults to reading localStorage. */
  isTestSwitchOn?: () => boolean;
  /** Whether the browser sends Global Privacy Control; defaults to navigator. */
  isGpcOn?: () => boolean;
}

export function clarityReplaySurface(context: ForgeContextLike | undefined): "editor" | "fullscreen" | undefined {
  const macroMode = context?.extension?.modal?.macroMode;
  if (macroMode === "editor" || context?.extension?.macro?.isConfiguring) return "editor";
  if (macroMode === "fullscreen") return "fullscreen";
  return undefined;
}

// Keep these patterns aligned with the Mixpanel skill's internal-domain
// exclusions and its private override. The production app also runs on our sites.
const INTERNAL_SITE_PATTERNS = [
  "zenuml", "whimet", "full-stg", "lite-stg", "lite-dev", "lite-prod",
  "dia-stg", "asyncapi-stg", "diagramly", "danshuitaihejie", "async-prd",
];

function replaySiteType({ siteUrl, environmentType }: ForgeContextLike): "internal" | "customer" | undefined {
  // Customers install only the production app; staging and development
  // environments are our own E2E, staging and tunnel installs.
  if (environmentType === "STAGING" || environmentType === "DEVELOPMENT") return "internal";
  if (!siteUrl) return undefined;
  let url: URL;
  try {
    url = new URL(siteUrl);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return undefined;

  // Custom domains cannot be compared reliably with the Atlassian site list.
  const slug = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\.atlassian\.net$/.exec(url.hostname)?.[1];
  if (!slug) return undefined;
  if (INTERNAL_SITE_PATTERNS.some(pattern => slug.includes(pattern))) return "internal";
  if (environmentType === "PRODUCTION") return "customer";
  return undefined;
}

async function defaultFetchGeo(): Promise<GeoAnswer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEO_TIMEOUT_MS);
  try {
    const res = await fetch(`${CLARITY_PROXY}/clarity/allow`, { signal: controller.signal });
    if (!res.ok) return "deny";
    const body = (await res.json()) as { allow?: unknown };
    return body.allow === true ? "allow" : "deny";
  } catch {
    return controller.signal.aborted ? "timeout" : "unreachable";
  } finally {
    clearTimeout(timer);
  }
}

async function defaultFetchOptOut(accountId: string | undefined): Promise<Record<string, unknown>> {
  const { default: getFeatureFlags } = await import("@/apis/featureFlags");
  return (await getFeatureFlags(["CLARITY_OPT_OUT"], accountId)) as Record<string, unknown>;
}

async function defaultLoadClarity(): Promise<ClarityLike> {
  const { clarity } = await import("clarity-js");
  return clarity as unknown as ClarityLike;
}

function defaultIsTestSwitchOn(): boolean {
  try {
    return window.localStorage.getItem(CLARITY_TEST_SWITCH_KEY) === "1";
  } catch {
    return false;
  }
}

// Same test as the web app's Clarity loader: only an explicit true counts.
function defaultIsGpcOn(): boolean {
  try {
    return (navigator as Navigator & { globalPrivacyControl?: unknown }).globalPrivacyControl === true;
  } catch {
    return false;
  }
}

function defaultStorage(): StorageLike | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const GEO_CACHE_VALUES: Record<string, GeoAnswer> = { "1": "allow", "0": "deny", t: "timeout", u: "unreachable" };
const GEO_CACHE_CODES: Record<GeoAnswer, string> = { allow: "1", deny: "0", timeout: "t", unreachable: "u" };

async function getGeoAnswer(
  fetchGeo: () => Promise<GeoAnswer | boolean>,
  storage: StorageLike | null,
): Promise<GeoAnswer> {
  try {
    const cached = storage?.getItem(GEO_CACHE_KEY);
    if (cached === "1" || cached === "0" || cached === "t" || cached === "u") return GEO_CACHE_VALUES[cached];
  } catch {
    // storage unavailable: ask the Worker
  }
  let answer: GeoAnswer;
  try {
    const raw = await fetchGeo();
    answer = raw === true ? "allow" : raw === false ? "deny" : raw;
  } catch {
    answer = "unreachable";
  }
  // An injected fetchGeo may return something outside the union: not a yes.
  if (answer !== "allow" && answer !== "timeout" && answer !== "unreachable") answer = "deny";
  try {
    storage?.setItem(GEO_CACHE_KEY, GEO_CACHE_CODES[answer]);
  } catch {
    // caching is optional
  }
  return answer;
}

interface ClarityIds {
  sessionId?: string;
  userId?: string;
}

function readIds(clarity: ClarityLike): Promise<ClarityIds> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({}), SESSION_ID_TIMEOUT_MS);
    try {
      clarity.metadata((data) => {
        clearTimeout(timer);
        resolve({ sessionId: data?.sessionId || undefined, userId: data?.userId || undefined });
      }, true);
    } catch {
      clearTimeout(timer);
      resolve({});
    }
  });
}

/** The Clarity player URL for one recording: project, visitor id, session id. */
export function clarityReplayUrl(userId: string, sessionId: string): string {
  return `https://clarity.microsoft.com/player/${CLARITY_PROJECT_ID}/${encodeURIComponent(userId)}/${encodeURIComponent(sessionId)}/`;
}

let started: Promise<ClarityReplayResult> | null = null;
let startedWithSurface = false;

/**
 * Starts Clarity at most once per iframe. Never rejects.
 * A call without a surface (Mixpanel init) that ran first in a banner iframe
 * only ever resolves to `skipped_surface`, so a later call that names a
 * surface runs again instead of reusing that answer.
 */
export function startClarityReplay(deps: ClarityReplayDeps = {}): Promise<ClarityReplayResult> {
  if (!started || (deps.surface && !startedWithSurface)) {
    started = run(deps);
    startedWithSurface = Boolean(deps.surface);
  }
  return started;
}

/** Test hook. */
export function _resetClarityReplayForTests(): void {
  started = null;
  startedWithSurface = false;
  _resetClarityTagsForTests();
}

// Same sentinel trackAnalyticsEvent uses before the Forge context resolves; it
// belongs to no one, so it must never name a recording.
const UNKNOWN_USER_ACCOUNT_ID = "unknown_user_account_id";

function identifiableAccountId(context: ForgeContextLike): string | undefined {
  const id = context.accountId;
  return id && id !== UNKNOWN_USER_ACCOUNT_ID ? id : undefined;
}

function readClientDomain(read: () => string): string | undefined {
  try {
    return read() || undefined;
  } catch {
    return undefined;
  }
}

async function run(deps: ClarityReplayDeps): Promise<ClarityReplayResult> {
  const { signal } = deps;
  let context: ForgeContextLike | undefined;
  try {
    context = await (deps.getForgeContext ?? (getContext as () => Promise<ForgeContextLike | undefined>))();
  } catch {
    context = undefined;
  }
  const surface = deps.surface ?? clarityReplaySurface(context);
  // No cloudId: a standalone or local build, not a Confluence iframe.
  if (!context?.cloudId || !surface || signal?.aborted) return { outcome: "skipped_surface" };
  const productType = deps.productType ?? import.meta.env.PRODUCT_TYPE;
  if (!RECORDED_VARIANTS.has(productType)) {
    return { outcome: "skipped_variant" };
  }
  if ((deps.isGpcOn ?? defaultIsGpcOn)()) return { outcome: "skipped_gpc" };
  let siteType: "internal" | "customer" | "test" | undefined = replaySiteType(context);
  if (siteType === "internal") {
    if (!(deps.isTestSwitchOn ?? defaultIsTestSwitchOn)()) return { outcome: "skipped_internal" };
    siteType = "test";
  }
  const accountId = identifiableAccountId(context);
  const optOut = await (deps.fetchOptOut ?? defaultFetchOptOut)(accountId).catch((): Record<string, unknown> => ({}));
  if (optOut.CLARITY_OPT_OUT !== false) return { outcome: "skipped_opt_out" };

  if (signal?.aborted) return { outcome: "skipped_surface" };
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage;
  const geo = await getGeoAnswer(deps.fetchGeo ?? defaultFetchGeo, storage);
  if (geo === "timeout") return { outcome: "skipped_timeout" };
  if (geo === "unreachable") return { outcome: "skipped_unreachable" };
  if (geo !== "allow") return { outcome: "skipped_geo" };

  if (signal?.aborted) return { outcome: "skipped_surface" };
  try {
    const clarity = await (deps.loadClarity ?? defaultLoadClarity)();
    if (signal?.aborted) return { outcome: "skipped_surface" };
    clarity.start({
      projectId: CLARITY_PROJECT_ID,
      upload: `${CLARITY_PROXY}/clarity/collect`,
      track: false,
      content: false,
      ...(signal ? { allowFirstUpload: () => !signal.aborted } : {}),
    });
    clarity.set("surface", surface);
    if (siteType) clarity.set("site_type", siteType);
    if (context.moduleKey) clarity.set("moduleKey", context.moduleKey);
    const tags = clarityContextTags(context, {
      productType: normalizeProductType(productType),
      appVersion: "appVersion" in deps ? deps.appVersion : import.meta.env.VITE_APP_VERSION,
      clientDomain: CLARITY_SEND_CLIENT_DOMAIN ? readClientDomain(deps.getClientDomain ?? getClientDomain) : undefined,
    });
    for (const [key, value] of Object.entries(tags)) setClarityTag(key as ClarityTagKey, value);
    // Sends these and any tag set before the start (the rendered macro_type).
    bindClarityTags((key, value) => clarity.set(key, value));
    // clarity-js 0.8 returns a promise (it hashes with SHA-256 first); a
    // failure there must not stop the recording or surface as unhandled.
    if (accountId) Promise.resolve(clarity.identify(accountId)).catch(() => {});
    const { sessionId, userId } = await readIds(clarity);
    if (!sessionId) return { outcome: "started" };
    return userId
      ? { outcome: "started", sessionId, replayUrl: clarityReplayUrl(userId, sessionId) }
      : { outcome: "started", sessionId };
  } catch {
    return { outcome: "failed" };
  }
}
