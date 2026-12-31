/**
 * Macro types that can be created through the REST API, and therefore have a
 * fixture page in the render suite. `utils/page-registry.ts` (which page id) and
 * `utils/page-creator.ts` (which emoji) are both keyed on exactly this set.
 */
export type RenderMacroType = 'sequence' | 'graph' | 'openapi' | 'embed' | 'mermaid';

/**
 * Every macro an app profile can claim to ship.
 *
 * Derived from RenderMacroType rather than re-listed, so the two can never drift
 * — which is exactly how adding 'asyncapi' broke things: page-registry.ts kept
 * its OWN hardcoded copy of the five, `macro-test.ts` aliased this type to it,
 * and widening one made the assignment fail. AsyncAPI is UI-only (no API-created
 * fixture: Studio owns the document), so it belongs here and NOT in
 * RenderMacroType.
 */
export type MacroType = RenderMacroType | 'asyncapi';

/** Same axis as `PRODUCT_TYPE` in Vite / `scripts/forge-wizard.mjs` (`lite` | `full` | `diagramly` | `asyncapi`). */
export type ProductType = 'lite' | 'full' | 'diagramly' | 'asyncapi';

export interface AppProfile {
  /** Unique identifier: <app>@<env> */
  id: string;
  /** Confluence site domain */
  domain: string;
  /** Confluence space key */
  spaceKey: string;
  /** Parent page ID for smoke test page creation */
  parentPageId: string;
  /** Parent page name for URL construction */
  parentPageName: string;
  /** Whether this is the Lite variant */
  isLite: boolean;
  /** Build / Forge product variant — mirrors `PRODUCT_TYPE`. */
  productType: ProductType;
  /** Whether this is a Forge app (vs Connect) */
  isForge: boolean;
  /**
   * The Full app is co-installed on this site's tenant.
   *
   * True only for the @prod profiles, which all share zenuml.atlassian.net —
   * our dogfood tenant carries Lite, Full, and Diagramly at once. It matters to
   * the Lite `zenuml-byline-diagrams` byline: that entry's display condition
   * (manifest.yml) hides itself wherever Full marks its presence
   * (`zenuml-full-active`, written by Full's `full-presence-daily` sweep —
   * src/full-presence.ts), so the byline is BY DESIGN dark on this site and its
   * create/paywall specs cannot open it. Specs that drive the byline skip when
   * this is set. Absent (stg/dev Lite profiles) means a Lite-only tenant where
   * the byline renders normally.
   */
  fullCoinstalled?: boolean;
  /** Supported macro types for this app */
  macros: MacroType[];
  /** Addon key for custom content type construction */
  addonKey: string;
  /** Sequence macro extension key (e.g. 'gpt-diagram-macro' or 'zenuml-sequence-macro-lite') */
  sequenceMacroKey: string;
  /** Custom content key (e.g. 'gpt-custom-content-key' or 'zenuml-content-sequence') */
  customContentKey: string;
  /** App label shown in macro description — used to disambiguate macros from different apps on the same site */
  appLabel: string;
  /** Macros to test in render project (API-created pages). May differ from `macros` when
   *  macro keys collide with another app on the same site — API-created pages can't target
   *  a specific Forge app, so Confluence falls back to the Connect app. */
  renderMacros: MacroType[];
  /**
   * Per-macro display name overrides. Keys are canonical base names; values are what
   * the macro is actually called in the Confluence macro browser for this profile.
   * Used when the macro was renamed (e.g., "Diagram (Mermaid, PlantUML & ZenUML)" →
   * "Diagram as Code" on the production ZenUML full Forge app).
   */
  macroNameOverrides?: Record<string, string>;
  /**
   * Forge environment key whose install API-created pages must render with.
   * Defaults by profile suffix (@stg -> staging, @prod -> production). A site
   * can hold two environments of one app (e.g. a PR dev environment next to
   * the PR slot), and a bare macro key then lets Confluence pick either; see
   * utils/forge-extension.ts.
   */
  forgeEnvironment?: string;
  /**
   * false = API-created pages keep the bare macro key (no environment lookup).
   * For a profile whose Forge environment could not be confirmed on its site.
   */
  pinForgeKey?: boolean;
}

/** Forge app id of each variant; one app per variant, environments inside it (package.json forge:* scripts). */
export const FORGE_APP_IDS: Record<ProductType, string> = {
  lite: '8ad26115-211f-4216-971b-0540f606303d',
  full: 'd9e4002b-120b-426b-834b-402a4a5adce7',
  diagramly: '01ede8b1-4e88-451a-b9ef-89eeef93afaf',
  asyncapi: '49017727-af19-4ab6-8d5a-7d28108936b6',
};

const ALL_MACROS: MacroType[] = ['sequence', 'graph', 'openapi', 'embed', 'mermaid'];
const NO_EMBED: MacroType[] = ['sequence', 'graph', 'openapi', 'mermaid'];
// Lite ships the AsyncAPI macro (ADR-0005 Option A); full/diagramly/zenuml
// strip it, so it is NOT in ALL_MACROS. Deliberately absent from `renderMacros`
// too: the render suite builds its pages through the API, and no API-created
// AsyncAPI fixture exists — the macro's coverage is UI-driven (tests/asyncapi/,
// tests/insert/byline-asyncapi.spec.ts).
//
// Safe to widen this axis because nothing ITERATES it: every consumer is an
// `.includes(...)` skip guard, so adding a member enables only the specs that
// name it.
//
// Applied to the STAGING and DEV Lite profiles only. `zenuml-lite@prod` stays on
// ALL_MACROS until the release carrying the AsyncAPI macro ships — a prod run
// would otherwise look for a macro that install does not have and fail for the
// wrong reason. Move it over in the same change that releases Lite.
const LITE_MACROS: MacroType[] = [...ALL_MACROS, 'asyncapi'];

export const APP_PROFILES: Record<string, AppProfile> = {
  'zenuml-lite@stg': {
    id: 'zenuml-lite@stg',
    domain: 'lite-stg.atlassian.net',
    spaceKey: 'SD',
    // "E2E test pages 2026-10-27". The previous parent, "Before release test
    // pages" (524297), held about 43,000 child pages because staging runs never
    // delete their pages. With that many children, Confluence's post-publish
    // step ran into its ~28 s internal timeout (504 ServiceCallTimeoutError),
    // the editor showed "Can't save changes", and publishPage() failed waiting
    // for #title-text. Move to a fresh parent again if this one grows large.
    parentPageId: '366149957',
    parentPageName: 'E2E test pages 2026-10-27',
    isLite: true,
    productType: 'lite',
    isForge: true,
    macros: LITE_MACROS,
    renderMacros: ALL_MACROS,
    addonKey: 'com.zenuml.confluence-addon-lite',
    sequenceMacroKey: 'zenuml-sequence-macro-lite',
    customContentKey: 'zenuml-content-sequence',
    appLabel: 'ZenUML for Confluence',
  },
  'zenuml-lite@dev': {
    id: 'zenuml-lite@dev',
    domain: 'lite-dev.atlassian.net',
    spaceKey: 'SD',
    // Space homepage (id 196866) — stable parent for test pages.
    parentPageId: '196866',
    parentPageName: 'Software Development',
    // lite-dev hosts the PR validation slot (pr-validation.yml), Forge
    // environment `pr`. PR dev environments may be installed next to it.
    forgeEnvironment: 'pr',
    isLite: true,
    productType: 'lite',
    isForge: true,
    macros: LITE_MACROS,
    renderMacros: ALL_MACROS,
    addonKey: 'com.zenuml.confluence-addon-lite',
    sequenceMacroKey: 'zenuml-sequence-macro-lite',
    customContentKey: 'zenuml-content-sequence',
    appLabel: 'ZenUML for Confluence',
  },
  // One PR's own Lite build: Forge environment `pr-N` with its own Connect key,
  // installed on whimet6 by .github/workflows/pr-dev-environment.yml. Only the
  // cloud spot check uses it; spot/run.mjs sets PR_NUMBER.
  'zenuml-lite@pr': {
    id: 'zenuml-lite@pr',
    domain: 'whimet6.atlassian.net',
    spaceKey: 'WHIMET6',
    // Test pages are made through the API, which needs no parent page.
    parentPageId: '',
    parentPageName: '',
    forgeEnvironment: `pr-${process.env.PR_NUMBER}`,
    isLite: true,
    productType: 'lite',
    isForge: true,
    macros: LITE_MACROS,
    renderMacros: ALL_MACROS,
    addonKey: `com.zenuml.confluence-addon-lite-pr${process.env.PR_NUMBER}`,
    sequenceMacroKey: 'zenuml-sequence-macro-lite',
    customContentKey: 'zenuml-content-sequence',
    appLabel: 'ZenUML for Confluence',
  },
  'zenuml-full@stg': {
    id: 'zenuml-full@stg',
    domain: 'full-stg.atlassian.net',
    spaceKey: 'SD',
    parentPageId: '229492',
    parentPageName: 'Software Development',
    isLite: false,
    productType: 'full',
    isForge: true,
    macros: ALL_MACROS,
    renderMacros: ALL_MACROS,
    addonKey: 'com.zenuml.confluence-addon',
    sequenceMacroKey: 'zenuml-sequence-macro',
    customContentKey: 'zenuml-content-sequence',
    appLabel: 'ZenUML for Confluence',
  },
  'diagramly@stg': {
    id: 'diagramly@stg',
    domain: 'dia-stg.atlassian.net',
    spaceKey: 'SD',
    parentPageId: '1736705',
    parentPageName: 'Test pages',
    isLite: false,
    productType: 'diagramly',
    isForge: true,
    macros: NO_EMBED,
    // graph/openapi/embed macro keys collide with Full Connect on this shared site.
    // API-created pages render with Connect, so Forge iframe assertions fail.
    // Insert tests still cover these macros end-to-end via UI insertion.
    renderMacros: ['sequence', 'mermaid'],
    addonKey: 'gptdock-confluence',
    sequenceMacroKey: 'gpt-diagram-macro',
    customContentKey: 'gpt-custom-content-key',
    appLabel: 'Diagramly for Confluence',
  },
  // AsyncAPI ships both AsyncAPI Studio and the OpenAPI macro/editor.
  // Parentless staging fixtures provision a parent in an accessible test space.
  'asyncapi@stg': {
    id: 'asyncapi@stg',
    domain: 'asyncapi-stg.atlassian.net',
    spaceKey: 'ZEN',
    parentPageId: '',
    parentPageName: '',
    isLite: false,
    productType: 'asyncapi',
    isForge: true,
    macros: ['openapi'],
    renderMacros: ['openapi'],
    addonKey: 'my-api',
    sequenceMacroKey: 'zenuml-asyncapi-macro',
    // Not confirmed: the test robot cannot open asyncapi-stg, so the macro
    // lookup was never run there (2026-11-23). Keep the bare key until it is.
    pinForgeKey: false,
    customContentKey: 'async-api-doc',
    appLabel: 'AsyncAPI for Confluence',
  },
  'zenuml-lite@prod': {
    id: 'zenuml-lite@prod',
    domain: 'zenuml.atlassian.net',
    spaceKey: 'ZEN',
    parentPageId: '247136259',
    parentPageName: 'Test pages',
    isLite: true,
    productType: 'lite',
    isForge: true,
    // Full + Diagramly are installed alongside Lite here; the Lite Diagrams
    // byline is suppressed by design (see fullCoinstalled on AppProfile).
    fullCoinstalled: true,
    macros: ALL_MACROS,
    renderMacros: ALL_MACROS,
    addonKey: 'com.zenuml.confluence-addon-lite',
    sequenceMacroKey: 'zenuml-sequence-macro-lite',
    customContentKey: 'zenuml-content-sequence',
    appLabel: 'ZenUML for Confluence',
  },
  'zenuml-full@prod': {
    id: 'zenuml-full@prod',
    domain: 'zenuml.atlassian.net',
    spaceKey: 'ZEN',
    parentPageId: '247136259',
    parentPageName: 'Test pages',
    isLite: false,
    productType: 'full',
    isForge: true,
    fullCoinstalled: true,
    macros: ALL_MACROS,
    renderMacros: ALL_MACROS,
    addonKey: 'com.zenuml.confluence-addon',
    sequenceMacroKey: 'zenuml-sequence-macro',
    customContentKey: 'zenuml-content-sequence',
    // On zenuml.atlassian.net, the Full app coexists with Lite and Diagramly.
    // appLabel disambiguates ZenUML for Confluence from Diagramly for Confluence.
    appLabel: 'ZenUML for Confluence',
  },
  'diagramly@prod': {
    id: 'diagramly@prod',
    // diagramly.atlassian.net only has the staging Forge app installed.
    // The production Diagramly Forge app is installed on zenuml.atlassian.net alongside Lite and Full.
    domain: 'zenuml.atlassian.net',
    spaceKey: 'ZEN',
    parentPageId: '247136259',
    parentPageName: 'Test pages',
    isLite: false,
    productType: 'diagramly',
    isForge: true,
    fullCoinstalled: true,
    macros: NO_EMBED,
    renderMacros: NO_EMBED,
    addonKey: 'gptdock-confluence',
    sequenceMacroKey: 'gpt-diagram-macro',
    customContentKey: 'gpt-custom-content-key',
    appLabel: 'Diagramly for Confluence',
  },
};

export function getAppProfile(appId: string): AppProfile {
  const profile = APP_PROFILES[appId];
  if (!profile) {
    const valid = Object.keys(APP_PROFILES).join(', ');
    throw new Error(`Unknown APP profile: "${appId}". Valid profiles: ${valid}`);
  }
  return profile;
}
