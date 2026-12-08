import { createHash } from 'node:crypto';
import { MACROS } from './demoPageContent';

// Per-variant facts the sample-page function needs at runtime. Build-time
// manifest variables (CONNECT_KEY, SEQUENCE_MACRO_KEY, ...) are not visible
// inside a Forge function, so the variant is resolved from the app id, the same
// map functions/metrics-cache/snapshot/common.ts uses (APP_PRODUCTS).
// AsyncAPI is absent on purpose: it gets no sample page.
const VARIANTS = {
  '8ad26115-211f-4216-971b-0540f606303d': {
    productType: 'lite',
    appLabel: 'ZenUML for Confluence Lite',
    // Slash-menu title of the diagram macro (manifest title + LITE_TITLE_SUFFIX).
    insertMacroTitle: 'Diagram (Mermaid, PlantUML & ZenUML) Lite',
    connectKey: 'com.zenuml.confluence-addon-lite',
    contentKey: 'zenuml-content-sequence',
    // zenuml-content-graph is a legacy type still present on older sites.
    usageContentKeys: ['zenuml-content-sequence', 'zenuml-content-graph'],
    macroKeys: {
      'gpt-diagram-macro': 'zenuml-sequence-macro-lite',
      'zenuml-graph-macro': 'zenuml-graph-macro-lite',
      'zenuml-openapi-macro': 'zenuml-openapi-macro-lite',
    },
  },
  'd9e4002b-120b-426b-834b-402a4a5adce7': {
    productType: 'full',
    appLabel: 'ZenUML for Confluence',
    // Slash-menu title of the diagram macro (manifest title + LITE_TITLE_SUFFIX).
    insertMacroTitle: 'Diagram (Mermaid, PlantUML & ZenUML)',
    connectKey: 'com.zenuml.confluence-addon',
    contentKey: 'zenuml-content-sequence',
    usageContentKeys: ['zenuml-content-sequence', 'zenuml-content-graph'],
    macroKeys: {
      'gpt-diagram-macro': 'zenuml-sequence-macro',
      'zenuml-graph-macro': 'zenuml-graph-macro',
      'zenuml-openapi-macro': 'zenuml-openapi-macro',
    },
  },
  '01ede8b1-4e88-451a-b9ef-89eeef93afaf': {
    productType: 'diagramly',
    appLabel: 'Diagramly',
    // Slash-menu title of the diagram macro (manifest title + LITE_TITLE_SUFFIX).
    insertMacroTitle: 'Diagram (Mermaid, PlantUML & ZenUML)',
    connectKey: 'gptdock-confluence',
    contentKey: 'gpt-custom-content-key',
    usageContentKeys: ['gpt-custom-content-key'],
    macroKeys: {
      'gpt-diagram-macro': 'gpt-diagram-macro',
      'zenuml-graph-macro': 'zenuml-graph-macro',
      'zenuml-openapi-macro': 'zenuml-openapi-macro',
    },
  },
};

export function variantForAppId(appId) {
  const id = String(appId || '').split('/').pop();
  const v = VARIANTS[id];
  if (!v) return null;
  return {
    ...v,
    contentType: `ac:${v.connectKey}:${v.contentKey}`,
    usageContentTypes: v.usageContentKeys.map((k) => `ac:${v.connectKey}:${k}`),
    macros: MACROS.map((m) => ({ ...m, macroKey: v.macroKeys[m.macroKey] })),
  };
}

// A site that already has diagrams from any of our three Confluence apps is
// not a new site, whichever of them is being installed. Searched as the
// installing app: CQL finds another app's custom content when that app is
// installed (Diagramly development on lite-dev, 2026-12-08: Lite types 200
// with 1202 results), and rejects the type with 400 when it is not. Macros
// stay on pages after their app is uninstalled, so they are searched too.
// Macro keys that two apps share cannot name one product; the unsuffixed
// OpenAPI macro is left out because the AsyncAPI app declares it as well.
export const USAGE_PRODUCTS = [
  {
    product: 'lite',
    contentTypes: VARIANTS['8ad26115-211f-4216-971b-0540f606303d'].usageContentKeys.map(
      (k) => `ac:com.zenuml.confluence-addon-lite:${k}`,
    ),
    macroKeys: [
      'zenuml-sequence-macro-lite',
      'zenuml-graph-macro-lite',
      'zenuml-openapi-macro-lite',
      'zenuml-embed-macro-lite',
      'zenuml-asyncapi-macro-lite',
    ],
  },
  {
    product: 'full',
    contentTypes: VARIANTS['d9e4002b-120b-426b-834b-402a4a5adce7'].usageContentKeys.map(
      (k) => `ac:com.zenuml.confluence-addon:${k}`,
    ),
    macroKeys: ['zenuml-sequence-macro'],
  },
  {
    product: 'diagramly',
    contentTypes: VARIANTS['01ede8b1-4e88-451a-b9ef-89eeef93afaf'].usageContentKeys.map(
      (k) => `ac:gptdock-confluence:${k}`,
    ),
    macroKeys: ['gpt-diagram-macro'],
  },
];
export const SHARED_USAGE = { product: 'full_or_diagramly', macroKeys: ['zenuml-graph-macro', 'zenuml-embed-macro'] };

// Sample-page titles of every variant, the installing variant's first.
export function samplePageTitles(variant) {
  const labels = [variant.appLabel, ...Object.values(VARIANTS).map((v) => v.appLabel)];
  return [...new Set(labels)].map((label) => `Sample diagrams from ${label}`);
}

// Share of new sites kept as a holdout (no page) so the two groups can be
// compared. Forge percentage rules can bucket by installContext, but a false
// from checkFlag cannot be told apart from "flag off", so the split is made
// here instead: stable per site, independent of the flag.
export const HOLDOUT_SHARE = 0.5;
// Fixed salt: changing it reshuffles every site between the arms.
export const HOLDOUT_SALT = 'zenuml-sample-page-holdout-2026-12';

export function isHoldout(installContext) {
  const firstByte = createHash('sha256').update(`${HOLDOUT_SALT}:${installContext}`).digest()[0];
  return firstByte < Math.round(256 * HOLDOUT_SHARE);
}
