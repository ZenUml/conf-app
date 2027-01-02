/**
 * Custom tags on a Clarity recording, so a session can be filtered by variant,
 * surface and diagram type and matched with the same Mixpanel properties.
 *
 * Each tag uses the value its Mixpanel property of the same name carries:
 * - `product_type`: normalizeProductType(PRODUCT_TYPE), as on every event.
 * - `app_version`: VITE_APP_VERSION, as on every event.
 * - `client_domain`: getClientDomain(), the atlassian.net subdomain. Omitted
 *   when there is none (custom domain), where Mixpanel sends an empty string.
 * - `macro_type`: the MacroTypeValue `macro_viewed` reports. Surfaces that are
 *   not a macro use `none`, the sentinel `macro_type` already uses for "no
 *   diagram type" (export.js).
 * - `mode`: which Forge surface the iframe is (see clarityMode).
 *
 * Never a user id, page title, diagram content or other personal data.
 *
 * Clarity keeps every value set for a key, so each key is sent once per
 * iframe. A tag set before Clarity has started waits in a queue until
 * bindClarityTags runs; if Clarity never starts, nothing is sent.
 */
import type { MacroTypeValue } from "./catalog";

export type ClarityTagKey = "product_type" | "mode" | "macro_type" | "client_domain" | "app_version";

export type ClarityMode =
  | "viewer"
  | "editor"
  | "fullscreen"
  | "dialog"
  | "dashboard"
  | "space_dashboard"
  | "plan_usage"
  | "settings"
  | "banner"
  | "homepage_feed"
  | "byline"
  | "content_page"
  | "unknown";

export interface ClarityTagContext {
  moduleKey?: string;
  extension?: {
    type?: string;
    modal?: { macroMode?: string; diagramType?: string };
    macro?: { isConfiguring?: boolean };
  };
}

const MACRO_MODULE_PREFIXES = [
  "zenuml-sequence-macro",
  "gpt-diagram-macro",
  "zenuml-openapi-macro",
  "zenuml-graph-macro",
  "zenuml-embed-macro",
  "zenuml-asyncapi-macro",
  "zenuml-asyncapi-embed-macro",
];

// Non-macro modules in manifest.yml, by module key.
const PAGE_MODES: Record<string, ClarityMode> = {
  "zenuml-dashboard-page": "dashboard",
  "zenuml-asyncapi-dashboard-page": "space_dashboard",
  "zenuml-plan-usage-page": "plan_usage",
  "zenuml-get-started-settings": "settings",
  "diagramly-admin-create-demo-page": "settings",
  "zenuml-page-banner": "banner",
  "zenuml-unplaced-banner": "banner",
  "zenuml-homepage-feed": "homepage_feed",
  "zenuml-byline-aiaide": "byline",
  "zenuml-byline-diagrams": "byline",
  "zenuml-byline-newuser": "byline",
};

function isMacroModule(moduleKey: string | undefined): boolean {
  return !!moduleKey && MACRO_MODULE_PREFIXES.some((prefix) => moduleKey.startsWith(prefix));
}

/**
 * The surface an iframe shows. A modal opened by any module is told apart by
 * `extension.modal.macroMode`: the macro editor, fullscreen and the modal
 * viewer keep their names, and every other modal (feedback, title draft,
 * placement picker, the Lite welcome) is a `dialog`. The welcome is told
 * apart by the existing `surface` tag; its modal mode string must not appear
 * in non-Lite bundles (vite.config.mjs lite-welcome-isolation).
 */
export function clarityMode(context: ClarityTagContext | undefined): ClarityMode {
  const macroMode = context?.extension?.modal?.macroMode;
  if (macroMode === "editor" || macroMode === "fullscreen" || macroMode === "viewer") return macroMode;
  if (macroMode) return "dialog";
  const moduleKey = context?.moduleKey;
  if (isMacroModule(moduleKey)) return context?.extension?.macro?.isConfiguring ? "editor" : "viewer";
  if (moduleKey && PAGE_MODES[moduleKey]) return PAGE_MODES[moduleKey];
  if (context?.extension?.type === "confluence:customContent") return "content_page";
  return "unknown";
}

const MODAL_MACRO_TYPES: Record<string, MacroTypeValue> = {
  graph: "graph",
  openapi: "openapi",
  OpenAPI: "openapi",
  asyncapi: "asyncapi",
  AsyncAPI: "asyncapi",
};

/**
 * The macro_type the Forge context alone settles, or undefined when only the
 * render knows it. The text-DSL macro (sequence, Mermaid, PlantUML, Markdown)
 * and a modal routed as `sequence` or `mermaid` wait for trackRenderTime. An
 * embed shows another diagram, and `macro_viewed` reports that diagram's type,
 * so an embed viewer waits too; the embed editor is a document picker that
 * renders nothing, so it is `embed`.
 */
export function contextMacroType(context: ClarityTagContext | undefined): MacroTypeValue | undefined {
  const modal = context?.extension?.modal;
  const moduleKey = context?.moduleKey ?? "";
  const editing = modal?.macroMode === "editor" || !!context?.extension?.macro?.isConfiguring;
  if (modal?.macroMode && modal.macroMode !== "editor" && modal.macroMode !== "fullscreen" && modal.macroMode !== "viewer") {
    return "none";
  }
  if (modal?.diagramType) {
    if (MODAL_MACRO_TYPES[modal.diagramType]) return MODAL_MACRO_TYPES[modal.diagramType];
    if (modal.diagramType === "embed") return editing ? "embed" : undefined;
    return undefined;
  }
  if (moduleKey.startsWith("zenuml-graph-macro")) return "graph";
  if (moduleKey.startsWith("zenuml-openapi-macro")) return "openapi";
  if (moduleKey.startsWith("zenuml-asyncapi-embed-macro")) return editing ? "embed" : "asyncapi";
  if (moduleKey.startsWith("zenuml-asyncapi-macro")) return "asyncapi";
  if (moduleKey.startsWith("zenuml-embed-macro")) return editing ? "embed" : undefined;
  if (isMacroModule(moduleKey)) return undefined;
  return "none";
}

export interface ClarityTagInputs {
  productType: string;
  appVersion?: string;
  clientDomain?: string;
}

/** The tags known when Clarity starts; macro_type may still be pending. */
export function clarityContextTags(
  context: ClarityTagContext | undefined,
  { productType, appVersion, clientDomain }: ClarityTagInputs,
): Partial<Record<ClarityTagKey, string>> {
  const macroType = contextMacroType(context);
  return {
    product_type: productType,
    mode: clarityMode(context),
    ...(macroType ? { macro_type: macroType } : {}),
    ...(clientDomain ? { client_domain: clientDomain } : {}),
    ...(appVersion ? { app_version: appVersion } : {}),
  };
}

type TagSink = (key: ClarityTagKey, value: string) => void;

let sink: TagSink | null = null;
const pending = new Map<ClarityTagKey, string>();
const sent = new Set<ClarityTagKey>();

/** Sends a tag once Clarity runs. The first value for a key wins. */
export function setClarityTag(key: ClarityTagKey, value: string | undefined): void {
  if (!value || sent.has(key)) return;
  if (!sink) {
    if (!pending.has(key)) pending.set(key, value);
    return;
  }
  sent.add(key);
  try {
    sink(key, value);
  } catch {
    // a tag must never break the host
  }
}

/** Called once Clarity has started: sends the queued tags, then sends directly. */
export function bindClarityTags(set: TagSink): void {
  sink = set;
  for (const [key, value] of pending) setClarityTag(key, value);
  pending.clear();
}

/** Test hook. */
export function _resetClarityTagsForTests(): void {
  sink = null;
  pending.clear();
  sent.clear();
}
