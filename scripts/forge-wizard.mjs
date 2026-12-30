import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

// Loaded in main() only: CI imports this module for its manifest edits
// (scripts/ci/manifest-edits.mjs) without installing dependencies.
let confirm, input, select

// Insert-menu icon counter: a variant with this edit loads the three macro icons
// from GET /macro-icon/<name>.png on its own backend, so each load is one request
// we can count (functions/macro-icon/[name].ts). ${BACKEND_API_BASE_URL} is the
// Forge environment variable, so staging counts in staging and production in
// production. An image URL in `icon` is not an egress entry, so this is not a
// major version. Add it to a variant only when that variant's production backend
// serves the endpoint; otherwise the insert menu shows a broken image.
const macroIconEdit = (variant) => ({
  description: 'Load the Mermaid, OpenAPI and Graph macro icons from the backend icon endpoint',
  yqEvalExpr: ['mermaid', 'swagger', 'drawio']
    .map(
      (name) =>
        `(.modules.macro[] | select(.icon == "resource:main;image/macro_icon_${name}.png")).icon = "\${BACKEND_API_BASE_URL}/macro-icon/${name}.png?v=${variant}"`,
    )
    .join(' | '),
})

/**
 * Single source of truth for all (app, environment) configuration required by Forge.
 * Keep this data local to this script so developers never need to memorize 28 scripts.
 */
export const APPS = {
  lite: {
    appKey: 'lite',
    appId: '8ad26115-211f-4216-971b-0540f606303d',
    connectKey: 'com.zenuml.confluence-addon-lite',
    sequenceMacroKey: 'zenuml-sequence-macro-lite',
    customContentKey: 'zenuml-content-sequence',
    liteKeySuffix: '-lite',
    liteTitleSuffix: ' Lite',
    appLabel: 'ZenUML for Confluence Lite',
    backendUrls: {
      staging: 'https://conf-stg-lite.zenuml.com',
      production: 'https://conf-lite.zenuml.com',
    },
    manifestEdits: [
      macroIconEdit('lite'),
      {
        description: 'Remove licensing (lite is free)',
        yqEvalExpr: 'del(.app.licensing)',
      },
      {
        // Key-scoped: Lite ships TWO byline entries — zenuml-byline-newuser
        // (the activation nudge) and zenuml-byline-diagrams (the diagram
        // index). Only zenuml-byline-aiaide is Diagramly-branded and opens the
        // diagramly chat backend, so only it goes. A whole-module delete here
        // would take both of the others with it — don't reintroduce that.
        description: 'Remove zenuml-byline-aiaide from confluence:contentBylineItem (keep zenuml-byline-newuser)',
        yqEvalExpr:
          'del(.modules["confluence:contentBylineItem"][] | select(.key == "zenuml-byline-aiaide"))',
      },
      {
        // ADR-0005 Option A: Lite ships the page-rendered AsyncAPI macro
        // (`zenuml-asyncapi-macro`) — content stored under the shared
        // `zenuml-content-sequence` type, discriminated by diagramType, like
        // OpenAPI. Only the embed macro is stripped: it references documents
        // of the `async-api-doc` type, which Lite does not claim (that type
        // stays asyncapi-variant-only, along with the dashboard spacePage).
        description: 'Remove asyncapi embed macro (zenuml-asyncapi-embed-macro; Lite keeps zenuml-asyncapi-macro per ADR-0005)',
        yqEvalExpr:
          'del(.modules.macro[] | select(.key == "zenuml-asyncapi-embed-macro"))',
      },
      {
        description: 'Remove asyncapi custom content (async-api-doc)',
        yqEvalExpr:
          'del(.modules["confluence:customContent"][] | select(.key | test("async-api-doc")))',
      },
      {
        description: 'Remove asyncapi spacePage (zenuml-asyncapi-dashboard-page)',
        yqEvalExpr: 'del(.modules["confluence:spacePage"])',
      },
      {
        // AsyncAPI Studio (transitively via AJV / @asyncapi/parser) compiles
        // JSON Schema validators at runtime via `new Function()`, which the
        // default Forge Custom UI CSP forbids. Required now that Lite ships
        // the AsyncAPI macro (ADR-0005); scoped to the app's sandboxed
        // iframe. Same edit as the asyncapi variant's.
        description: "Allow 'unsafe-eval' in CSP (required by AsyncAPI Studio runtime schema compilation)",
        yqEvalExpr: '.permissions.content.scripts = ["unsafe-eval"]',
      },
      {
        // Strip the Connect lifecycle module (connectModules). It lives in
        // manifest.yml only so the asyncapi variant — which still serves
        // legacy Connect (my-api / AsyncAPI-Conf-V2) installs — keeps it.
        // lite/full/diagramly are Forge-only in production; the Forge
        // remote-installed-trigger covers install/upgrade lifecycle.
        description: 'Remove Connect lifecycle module (connectModules)',
        yqEvalExpr: 'del(.connectModules)',
      },
      {
        description: 'Remove Diagramly demo-page modules (Lite keeps only macro snapshot schedule)',
        yqEvalExpr:
          'del(.modules["confluence:globalSettings"][] | select(.key == "diagramly-admin-create-demo-page")) | del(.modules.function[] | select(.key == "createDemoPage" or .key == "createDemoPageScheduled" or .key == "liteFullConversionFn" or .key == "fullPresenceFn")) | del(.modules.scheduledTrigger[] | select(.key == "diagramly-demo-page-pipeline" or .key == "full-lite2full-hourly" or .key == "full-presence-daily"))',
      },
      {
        // Sample page (item 212): Lite keeps the install trigger; the removal
        // trigger runs on every page trash/archive/delete of every site, so it
        // ships on Diagramly first and Lite decides after a week of its counts.
        description: 'Remove the sample-page removal trigger (Diagramly only for now)',
        yqEvalExpr:
          'del(.modules.function[] | select(.key == "samplePageRemovedFn")) | del(.modules.trigger[] | select(.key == "sample-page-removed-trigger"))',
      },
    ],
    sites: {
      staging: ['lite-stg.atlassian.net'],
      production: ['zenuml.atlassian.net'],
    },
    productType: 'lite',
    forgeAppLabelVarName: 'APP_LABEL',
  },
  full: {
    appKey: 'full',
    appId: 'd9e4002b-120b-426b-834b-402a4a5adce7',
    connectKey: 'com.zenuml.confluence-addon',
    sequenceMacroKey: 'zenuml-sequence-macro',
    customContentKey: 'zenuml-content-sequence',
    liteKeySuffix: '',
    liteTitleSuffix: '',
    appLabel: 'ZenUML for Confluence',
    backendUrls: {
      staging: 'https://conf-stg-full.zenuml.com',
      production: 'https://conf-full.zenuml.com',
    },
    manifestEdits: [
      // conf-full serves /macro-icon/<name>.png (checked 2026-12-07: production and
      // staging answer 200 image/png), so Full counts insert-menu exposure too.
      macroIconEdit('full'),
      {
        // Plan and Usage is the Lite limit page; keep other globalPage entries
        // intact for Full. Mirrored in staging-deploy.yml and release.yml.
        description: 'Remove the Lite usage and diagram gallery entries from confluence:globalPage',
        yqEvalExpr:
          'del(.modules["confluence:globalPage"][] | select(.key == "zenuml-plan-usage-page" or .key == "zenuml-diagram-gallery-page"))',
      },
      {
        // ADR-0005 "To lift" Half 1: Full ships the page-rendered AsyncAPI
        // macro (`zenuml-asyncapi-macro`), stored under the shared
        // `zenuml-content-sequence` type like Lite. Only the embed macro is
        // stripped — it references `async-api-doc` documents, which stay
        // asyncapi-variant-only along with the dashboard spacePage.
        description: 'Remove asyncapi embed macro (zenuml-asyncapi-embed-macro; Full keeps zenuml-asyncapi-macro per ADR-0005)',
        yqEvalExpr:
          'del(.modules.macro[] | select(.key == "zenuml-asyncapi-embed-macro"))',
      },
      {
        description: 'Remove asyncapi custom content (async-api-doc)',
        yqEvalExpr:
          'del(.modules["confluence:customContent"][] | select(.key | test("async-api-doc")))',
      },
      {
        description: 'Remove asyncapi spacePage (zenuml-asyncapi-dashboard-page)',
        yqEvalExpr: 'del(.modules["confluence:spacePage"])',
      },
      {
        // AsyncAPI Studio compiles JSON Schema validators at runtime via
        // `new Function()`; same edit as Lite's and the asyncapi variant's.
        description: "Allow 'unsafe-eval' in CSP (required by AsyncAPI Studio runtime schema compilation)",
        yqEvalExpr: '.permissions.content.scripts = ["unsafe-eval"]',
      },
      {
        // Strip the Connect lifecycle module (connectModules) — kept in
        // manifest.yml only for the asyncapi variant (legacy Connect
        // installs). See the lite block above.
        description: 'Remove Connect lifecycle module (connectModules)',
        yqEvalExpr: 'del(.connectModules)',
      },
      {
        // Key-scoped: Full keeps zenuml-byline-newuser AND zenuml-byline-diagrams
        // (the diagram index). Only zenuml-byline-aiaide is Diagramly-branded.
        // Mirrored in release.yml and staging-deploy.yml.
        description:
          'Remove zenuml-byline-aiaide from confluence:contentBylineItem (keep zenuml-byline-newuser + zenuml-byline-diagrams)',
        yqEvalExpr:
          'del(.modules["confluence:contentBylineItem"][] | select(.key == "zenuml-byline-aiaide"))',
      },
      {
        // zenuml-byline-diagrams' display condition (`not entityPropertyExists
        // zenuml-full-active`) is Lite-only semantics: it hides Lite's byline
        // where Full is present. Kept in Full it would subtract Full's OWN
        // presence marker and hide the byline on every space, so Full ships
        // it unconditionally. Mirrored in release.yml and staging-deploy.yml.
        description: 'Drop the Lite-only displayConditions from zenuml-byline-diagrams (Full shows it on every space)',
        yqEvalExpr:
          'del(.modules["confluence:contentBylineItem"][] | select(.key == "zenuml-byline-diagrams") | .displayConditions)',
      },
      {
        // The site switch that hides the byline is a Lite setting, and only
        // Lite's backend route writes the app property it reads.
        description: 'Drop the Lite-only site switch from zenuml-byline-newuser',
        yqEvalExpr:
          'del(.modules["confluence:contentBylineItem"][] | select(.key == "zenuml-byline-newuser") | .displayConditions.not)',
      },
      {
        // The typed /d/<type>/*/* paste-to-place matchers move to Full's own
        // host instead of being stripped. Identical patterns in Lite and Full
        // would race for one pasted URL on a both-installed site, and the
        // loser's macro points at app-scoped custom content it cannot read —
        // a permanently broken macro. On conf-full.zenuml.com only Full
        // claims them; buildDiagramDeeplink mints the same host
        // (typedDeeplinkHostForProductType). The /new/<type> matchers go: no
        // Full surface mints them. The embed macro's 3-segment /d/*/* matcher
        // is untouched (repointed by its own edit below). Mirrored in
        // release.yml and staging-deploy.yml.
        description: 'Move byline paste-to-place matchers to conf-full.zenuml.com and drop /new/ matchers (Full byline mints conf-full links)',
        yqEvalExpr:
          'del(.modules.macro[].autoConvert.matchers[] | select(.pattern | test("zenuml[.]com/new/"))) | (.modules.macro[].autoConvert.matchers[] | select(.pattern | test("^https://confluence[.]zenuml[.]com/d/(sequence|mermaid|plantuml|openapi|graph|asyncapi)/")) | .pattern) |= sub("^https://confluence[.]zenuml[.]com/"; "https://conf-full.zenuml.com/") | del(.modules.macro[] | select((.autoConvert.matchers // []) | length == 0) | .autoConvert)',
      },
      {
        description: 'Remove Lite snapshot and Diagramly demo schedules from Full',
        yqEvalExpr:
          'del(.modules["confluence:globalSettings"][] | select(.key == "diagramly-admin-create-demo-page")) | del(.modules.function[] | select(.key == "createDemoPage" or .key == "createDemoPageScheduled" or .key == "macroCountSnapshotFn")) | del(.modules.scheduledTrigger[] | select(.key == "lite-macro-count-daily" or .key == "diagramly-demo-page-pipeline"))',
      },
      {
        // Sample page (item 212): not on Full in this slice. Most Full installs
        // land on sites that already run Lite, which the guard cannot see, so
        // the build carries no trigger rather than relying on the flag.
        description: 'Remove the sample-page triggers and functions (Full gets no sample page yet)',
        yqEvalExpr:
          'del(.modules.function[] | select(.key == "samplePageInstalledFn" or .key == "samplePageRemovedFn" or .key == "samplePageBackfillFn")) | del(.modules.trigger[] | select(.key == "sample-page-installed-trigger" or .key == "sample-page-removed-trigger")) | del(.modules.scheduledTrigger[] | select(.key == "sample-page-backfill-daily"))',
      },
      {
        description: 'Point embed deeplink autoConvert matcher at conf-full.zenuml.com',
        yqEvalExpr:
          '(.modules.macro[] | select(.key | test("zenuml-embed-macro")) | .autoConvert.matchers[0].pattern) = "https://conf-full.zenuml.com/d/*/*"',
      },
    ],
    sites: {
      staging: ['full-stg.atlassian.net'],
      production: ['zenuml.atlassian.net'],
    },
    productType: 'full',
    buildMode: 'production',
    forgeAppLabelVarName: 'APP_LABEL',
  },
  diagramly: {
    appKey: 'diagramly',
    appId: '01ede8b1-4e88-451a-b9ef-89eeef93afaf',
    connectKey: 'gptdock-confluence',
    sequenceMacroKey: 'gpt-diagram-macro',
    customContentKey: 'gpt-custom-content-key',
    liteKeySuffix: '',
    liteTitleSuffix: '',
    appLabel: 'Diagramly for Confluence',
    backendUrls: {
      staging: 'https://conf-stg-lite.zenuml.com',
      production: 'https://conf-lite.zenuml.com',
    },
    // Diagramly includes licensing; remove only the global UI modules. The
    // embed macro ships in Diagramly (task 6 deeplink productization) — do
    // NOT add a "remove embed macro" edit here. Staging and production CI
    // apply these same edits (scripts/ci/manifest-edits.mjs).
    manifestEdits: [
      macroIconEdit('diagramly'),
      {
        // Diagramly keeps its own admin page (diagramly-admin-create-demo-page).
        description: 'Remove ZenUML-only globalSettings entry, globalPage and spacePage',
        yqEvalExpr:
          'del(.modules["confluence:globalSettings"][] | select(.key == "zenuml-get-started-settings")) | del(.modules["confluence:globalPage"]) | del(.modules["confluence:spacePage"])',
      },
      {
        // Strip both `zenuml-asyncapi-macro` (page-rendered spec) and
        // `zenuml-asyncapi-embed-macro` (embed reference) — only the
        // asyncapi variant ships these.
        description: 'Remove asyncapi macros (zenuml-asyncapi-macro + zenuml-asyncapi-embed-macro)',
        yqEvalExpr:
          'del(.modules.macro[] | select(.key | test("zenuml-asyncapi")))',
      },
      {
        description: 'Remove asyncapi custom content (async-api-doc)',
        yqEvalExpr:
          'del(.modules["confluence:customContent"][] | select(.key | test("async-api-doc")))',
      },
      {
        // Strip the Connect lifecycle module (connectModules) — kept in
        // manifest.yml only for the asyncapi variant (legacy Connect
        // installs). See the lite block above.
        description: 'Remove Connect lifecycle module (connectModules)',
        yqEvalExpr: 'del(.connectModules)',
      },
      {
        description: 'Remove the Lite diagrams byline entry (Diagramly keeps Aide)',
        yqEvalExpr:
          'del(.modules["confluence:contentBylineItem"][] | select(.key == "zenuml-byline-diagrams"))',
      },
      {
        // The site switch that hides the byline is a Lite setting, and only
        // Lite's backend route writes the app property it reads.
        description: 'Drop the Lite-only site switch from zenuml-byline-newuser',
        yqEvalExpr:
          'del(.modules["confluence:contentBylineItem"][] | select(.key == "zenuml-byline-newuser") | .displayConditions.not)',
      },
      {
        // The unplaced-diagram banner is gated on a content property that only
        // `zenuml-byline-diagrams` writes, and Diagramly strips that entry just
        // above. Shipped here it is a module that can never fire — an iframe
        // slot Confluence reserves against a key nothing in this variant will
        // ever set. Mirrored in release.yml and staging-deploy.yml.
        description:
          'Remove zenuml-unplaced-banner from confluence:pageBanner — Diagramly ships no zenuml-byline-diagrams, the sole writer of the content property it is gated on',
        yqEvalExpr: 'del(.modules["confluence:pageBanner"][] | select(.key == "zenuml-unplaced-banner"))',
      },
      {
        // The /new/<type> and /d/<type>/*/* matchers are the byline's
        // paste-to-create and paste-to-place links, and Diagramly ships no
        // byline to mint them. Left in place they collide on both-installed
        // sites: identical patterns in two apps, one pasted URL, and if the
        // other app's macro wins the conversion the (app-scoped) custom
        // content behind a /d/ link is unreadable — a permanently broken
        // macro. The embed macro's 3-segment /d/*/* matchers are untouched:
        // that form predates the byline and resolves as a read-only embed.
        // Full and AsyncAPI, which do ship the byline, move these matchers to
        // their own hosts instead. If Diagramly ever ships it, do the same.
        description: 'Remove byline paste-to-create matchers (Diagramly ships no byline that mints them)',
        yqEvalExpr:
          'del(.modules.macro[].autoConvert.matchers[] | select(.pattern | test("zenuml[.]com/(new|d)/(sequence|mermaid|plantuml|openapi|graph|asyncapi)"))) | del(.modules.macro[] | select((.autoConvert.matchers // []) | length == 0) | .autoConvert)',
      },
      {
        description: 'Remove Lite macro snapshot schedule from Diagramly',
        yqEvalExpr:
          'del(.modules.function[] | select(.key == "macroCountSnapshotFn" or .key == "liteFullConversionFn" or .key == "fullPresenceFn")) | del(.modules.scheduledTrigger[] | select(.key == "lite-macro-count-daily" or .key == "full-lite2full-hourly" or .key == "full-presence-daily"))',
      },
    ],
    sites: {
      staging: ['dia-stg.atlassian.net'],
      production: ['zenuml.atlassian.net'],
    },
    productType: 'diagramly',
    forgeAppLabelVarName: 'APP_LABEL',
    extraEnv: {
      production: {
        DIAGRAMLY_BACKEND_API_BASE_URL: 'https://diagramly.ai',
      },
    },
  },
  asyncapi: {
    appKey: 'asyncapi',
    appId: '49017727-af19-4ab6-8d5a-7d28108936b6',
    // Preserve the original AsyncAPI-Conf-V2 Connect key so Atlassian's
    // Forge-from-Connect migration tracking stays continuous. Changing
    // this would trigger a confirmation prompt on every deploy and could
    // affect features that key off the Connect identifier.
    connectKey: 'my-api',
    sequenceMacroKey: 'zenuml-asyncapi-macro',
    customContentKey: 'async-api-doc',
    liteKeySuffix: '',
    liteTitleSuffix: '',
    appLabel: 'AsyncAPI for Confluence',
    backendUrls: {
      // Production keeps the ORIGINAL AsyncAPI-Conf-V2 domain
      // (zenapi.zenuml.com) as the connect remote baseUrl so existing installs
      // — the baseUrl admins already consented to — stay unchanged (avoids a
      // remotes delta → major version → admin re-consent).
      //
      // zenapi.zenuml.com is the live Connect *Worker* (asyncapi-confluence-prod),
      // still serving Connect-installed tenants. It is NOT replaced. Instead it
      // gains a proxy clause that forwards Forge-app backend paths (/forge-*,
      // /api/*, /diagram-likes, …) to the conf-lite Pages deployment (where the
      // functions + D1/KV actually run), while continuing to serve the Connect
      // surface itself. So the Forge app's backend lives on conf-lite; only the
      // *origin it's reached through* is zenapi. See AsyncAPI-Conf-V2 connect
      // branch, src/worker.ts (FORGE_PREFIXES proxy).
      //
      // Staging shares conf-stg-lite directly until a staging zenapi worker
      // exists.
      staging: 'https://conf-stg-lite.zenuml.com',
      production: 'https://zenapi.zenuml.com',
    },
    // AsyncAPI is a single-purpose variant: strip every macro except the
    // API-spec ones, and drop the dashboard / get-started modules and the
    // byline entries that don't apply.
    manifestEdits: [
      // Note: licensing stays enabled — matches the standalone
      // AsyncAPI-Conf-V2 manifest. lite is the only variant that strips
      // licensing.
      {
        description: 'Remove non-asyncapi macros (sequence, graph, embed); keep asyncapi macros + the OpenAPI macro',
        // Keep `zenuml-asyncapi-macro` (page-rendered spec) and
        // `zenuml-asyncapi-embed-macro` (embed reference) — the standalone
        // app's dual-macro setup — PLUS `zenuml-openapi-macro`: AsyncAPI and
        // OpenAPI are sibling API-spec formats, so the asyncapi app ships
        // both. The OpenAPI macro stores its spec under the variant's
        // `async-api-doc` content type (getContentKey() is asyncapi-aware in
        // ApWrapper2), so no extra customContent module is needed.
        yqEvalExpr:
          'del(.modules.macro[] | select(.key | test("zenuml-asyncapi|zenuml-openapi-macro") | not))',
      },
      {
        // AsyncAPI's onboarding surface is confluence:spacePage (the per-space
        // "My API Documents" entry). Strip the ZenUML globalPage + getStarted +
        // homepage-feed entries — they don't apply to asyncapi. The byline is
        // handled key by key below. Mirrored in release.yml and
        // staging-deploy.yml.
        description: 'Remove globalSettings + globalPage + homepageFeed (asyncapi uses spacePage only)',
        yqEvalExpr:
          'del(.modules["confluence:globalSettings"]) | del(.modules["confluence:globalPage"]) | del(.modules["confluence:homepageFeed"])',
      },
      {
        // AsyncAPI keeps only zenuml-byline-diagrams (the diagram index, with
        // OpenAPI + AsyncAPI tiles — src/utils/byline/pickerTypes.ts). aiaide is
        // Diagramly-branded; the newuser nudge opens prepared diagrams of
        // generic types this app does not ship. Its Lite-only display
        // condition goes for the same reason as Full's: it reads Full's
        // presence marker, which says nothing about this app. It is titled
        // "API Docs": this app's byline lists and creates OpenAPI/AsyncAPI
        // specs, not diagrams (its panel copy follows, src/utils/byline/
        // bylineNoun.ts). No collision: Full, the other app with a plain
        // title, cannot be installed beside this one.
        // Mirrored in release.yml and staging-deploy.yml.
        description:
          'Keep only zenuml-byline-diagrams in confluence:contentBylineItem, titled "API Docs", without its Lite-only displayConditions',
        yqEvalExpr:
          'del(.modules["confluence:contentBylineItem"][] | select(.key == "zenuml-byline-aiaide" or .key == "zenuml-byline-newuser")) | del(.modules["confluence:contentBylineItem"][] | select(.key == "zenuml-byline-diagrams") | .displayConditions) | (.modules["confluence:contentBylineItem"][] | select(.key == "zenuml-byline-diagrams") | .title) = "API Docs" | (.modules["confluence:contentBylineItem"][] | select(.key == "zenuml-byline-diagrams") | .tooltip) = "See the API docs on this page, or add one"',
      },
      {
        // ${LITE_KEY_SUFFIX} is empty here, so the templated key would be
        // Full's `zenuml-unplaced-diagrams` — and content properties are
        // site-global across apps, so each app's banner would boot on the
        // other's record. Must equal unplacedPropertyKeyFor('asyncapi') in
        // src/utils/byline/unplacedProperty.ts. Mirrored in release.yml and
        // staging-deploy.yml.
        description: 'Gate zenuml-unplaced-banner on zenuml-unplaced-diagrams-asyncapi (not Full\'s key)',
        yqEvalExpr:
          '(.modules["confluence:pageBanner"][] | select(.key == "zenuml-unplaced-banner") | .displayConditions.entityPropertyExists.propertyKey) = "zenuml-unplaced-diagrams-asyncapi"',
      },
      {
        description: 'Remove non-asyncapi custom content types',
        yqEvalExpr:
          'del(.modules["confluence:customContent"][] | select(.key | test("async-api-doc") | not))',
      },
      {
        // AsyncAPI Studio (transitively via AJV / @asyncapi/parser) compiles
        // JSON Schema validators at runtime via `new Function()`. Forge
        // Custom UI's default CSP forbids 'unsafe-eval'. Granting it only
        // for the asyncapi variant keeps the blast radius scoped to this
        // single app's sandboxed iframe — not the Confluence top-level page.
        description: "Allow 'unsafe-eval' in CSP (required by AsyncAPI Studio runtime schema compilation)",
        yqEvalExpr: '.permissions.content.scripts = ["unsafe-eval"]',
      },
      {
        // Same move as Full's, onto this app's own host: the asyncapi app keeps
        // zenuml-asyncapi-macro and zenuml-openapi-macro, whose typed
        // /d/<type>/*/* matchers would otherwise race Lite's (and Full's
        // openapi one) on a both-installed site — and the loser's macro points
        // at custom content scoped to the other app, which it cannot read.
        // buildDiagramDeeplink mints zenapi.zenuml.com here
        // (typedDeeplinkHostForProductType). /new/<type> goes: nothing in this
        // app mints it. The trailing del is not optional: yq's `|=` over
        // `.modules.macro[].autoConvert.matchers[]` CREATES `matchers: []` on
        // every macro that had no autoConvert (here zenuml-asyncapi-embed-macro),
        // and Forge's lint rejects an empty matchers list, failing the deploy.
        // Full's edit carries it too, for when the macros Full keeps change.
        // Mirrored in release.yml and staging-deploy.yml.
        description: 'Move byline paste-to-place matchers to zenapi.zenuml.com and drop /new/ matchers (AsyncAPI byline mints zenapi links)',
        yqEvalExpr:
          'del(.modules.macro[].autoConvert.matchers[] | select(.pattern | test("zenuml[.]com/new/"))) | (.modules.macro[].autoConvert.matchers[] | select(.pattern | test("^https://confluence[.]zenuml[.]com/d/(sequence|mermaid|plantuml|openapi|graph|asyncapi)/")) | .pattern) |= sub("^https://confluence[.]zenuml[.]com/"; "https://zenapi.zenuml.com/") | del(.modules.macro[] | select((.autoConvert.matchers // []) | length == 0) | .autoConvert)',
      },
      {
        description: 'Remove Lite snapshot, Diagramly demo schedules and the sample-page triggers from AsyncAPI',
        yqEvalExpr:
          'del(.modules.function[] | select(.key == "createDemoPage" or .key == "createDemoPageScheduled" or .key == "macroCountSnapshotFn" or .key == "liteFullConversionFn" or .key == "fullPresenceFn" or .key == "samplePageInstalledFn" or .key == "samplePageRemovedFn" or .key == "samplePageBackfillFn")) | del(.modules.scheduledTrigger) | del(.modules.trigger[] | select(.key == "sample-page-installed-trigger" or .key == "sample-page-removed-trigger"))',
      },
    ],
    sites: {
      // No dedicated asyncapi staging site yet; reuse lite-stg for early validation.
      staging: ['lite-stg.atlassian.net'],
      production: ['zenuml.atlassian.net'],
    },
    productType: 'asyncapi',
    forgeAppLabelVarName: 'APP_LABEL',
  },
}

export function getAppConfig(appKey) {
  const cfg = APPS[appKey]
  if (!cfg) throw new Error(`Unknown app key: ${appKey}`)
  return cfg
}

export function getManifestEditDescriptions(appKey) {
  return getAppConfig(appKey).manifestEdits.map((e) => e.description)
}

export function getManifestEditYqArgs(appKey) {
  return getAppConfig(appKey).manifestEdits.map((e) => ({ expr: e.yqEvalExpr }))
}

function formatEnvPrefix(envMap) {
  const entries = Object.entries(envMap).filter(([, v]) => v !== undefined && v !== null)
  entries.sort(([a], [b]) => a.localeCompare(b))
  return entries.map(([k, v]) => `${k}=${String(v)}`).join(' ')
}

function toForgeEnvName(environmentChoice, devEnvVars) {
  if (environmentChoice === 'staging') return 'staging'
  if (environmentChoice === 'production') return 'production'
  if (environmentChoice === 'development') {
    const forgeEnv = devEnvVars.FORGE_ENV
    if (!forgeEnv) {
      throw new Error(
        'Missing FORGE_ENV in .env.forge.local. Create it from .env.forge.local.example.',
      )
    }
    return forgeEnv
  }
  throw new Error(`Unknown environmentChoice: ${environmentChoice}`)
}

function parseEnvFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8')
  const vars = {}
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const idx = line.indexOf('=')
    if (idx === -1) continue
    const key = line.slice(0, idx).trim()
    const value = line.slice(idx + 1).trim()
    vars[key] = value
  }
  return vars
}

function resolveBackendApiBaseUrl({ app, environmentChoice, devEnvVars }) {
  if (environmentChoice === 'development') {
    if (devEnvVars.BACKEND_API_BASE_URL) return devEnvVars.BACKEND_API_BASE_URL
    return app.backendUrls.staging
  }
  if (environmentChoice === 'staging') return app.backendUrls.staging
  if (environmentChoice === 'production') return app.backendUrls.production
  throw new Error(`Unknown environmentChoice: ${environmentChoice}`)
}

function resolveKnownSites({ app, environmentChoice, devEnvVars }) {
  if (environmentChoice === 'development') {
    const site = devEnvVars.ATLASSIAN_SITE
    if (!site) {
      throw new Error(
        'Missing ATLASSIAN_SITE in .env.forge.local. Create it from .env.forge.local.example.',
      )
    }
    return [site]
  }
  return environmentChoice === 'staging' ? app.sites.staging : app.sites.production
}

async function runCommandLogged({
  label,
  command,
  args,
  env,
  liveOutput = 'full', // 'full' | 'limited'
  maxLiveChars = 0,
  progressDotsEveryMs = 0,
  maxCaptureChars = 300_000,
}) {
  const envPrefix = env ? formatEnvPrefix(env) : ''
  const fullCmd = `${envPrefix ? envPrefix + ' ' : ''}${command} ${args.join(' ')}`
  console.log(`${label}\n  → ${fullCmd}`)

  const child = spawn(command, args, {
    env: env ? { ...process.env, ...env } : process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  // Live streaming behavior:
  // - capture complete-ish output for error messages
  // - optionally forward only a limited amount to terminal to avoid flooding scrollback
  let capturedStderr = ''
  let capturedStdout = ''
  const MAX_CAPTURE_CHARS = maxCaptureChars
  let livePrintedChars = 0
  let truncationNoticePrinted = false

  let dotsTimer = null
  let lastPrintedWasDot = false
  if (progressDotsEveryMs > 0) {
    dotsTimer = setInterval(() => {
      process.stdout.write('.')
      lastPrintedWasDot = true
    }, progressDotsEveryMs)
  }

  function maybeNewlineBeforeText(stream) {
    // If the spinner has just printed '.', ensure we break the line before any text output.
    if (stream === 'stdout' && lastPrintedWasDot) {
      process.stdout.write('\n')
      lastPrintedWasDot = false
    }
  }

  function maybeForwardChunk({ chunkStr, stream }) {
    if (liveOutput === 'full') {
      maybeNewlineBeforeText(stream)
      if (stream === 'stdout') process.stdout.write(chunkStr)
      else process.stderr.write(chunkStr)
      livePrintedChars += chunkStr.length
      return
    }

    if (liveOutput === 'limited') {
      if (livePrintedChars < maxLiveChars) {
        const remaining = maxLiveChars - livePrintedChars
        const toPrint = chunkStr.slice(0, remaining)
        maybeNewlineBeforeText(stream)
        if (stream === 'stdout') process.stdout.write(toPrint)
        else process.stderr.write(toPrint)
        livePrintedChars += toPrint.length
        return
      }
      if (!truncationNoticePrinted) {
        truncationNoticePrinted = true
        process.stdout.write('\n[output truncated; still running]\n')
        lastPrintedWasDot = false
      }
    }
  }

  child.stdout.on('data', (chunk) => {
    const chunkStr = chunk.toString('utf-8')
    maybeForwardChunk({ chunkStr, stream: 'stdout' })
    if (capturedStdout.length < MAX_CAPTURE_CHARS) {
      capturedStdout += chunkStr
    }
  })

  child.stderr.on('data', (chunk) => {
    const chunkStr = chunk.toString('utf-8')
    maybeForwardChunk({ chunkStr, stream: 'stderr' })
    if (capturedStderr.length < MAX_CAPTURE_CHARS) {
      capturedStderr += chunkStr
    }
  })

  const exitCode = await new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })

  if (dotsTimer) clearInterval(dotsTimer)

  if (exitCode !== 0) {
    console.error(`Command failed (exit ${exitCode}): ${fullCmd}`)
    const combinedOutput = [capturedStderr, capturedStdout].filter((s) => s && s.trim().length > 0).join('\n')
    throw new Error(
      combinedOutput
        ? `Command failed: ${command} ${args.join(' ')}\n${combinedOutput}`
        : `Command failed: ${command} ${args.join(' ')}`,
    )
  }

  return { stdout: capturedStdout, stderr: capturedStderr, exitCode }
}

async function buildApp({ app }) {
  // The asyncapi variant calls `scripts/build-studio.sh` before the
  // vite build. The script rebuilds the AsyncAPI Studio from the
  // vendor/asyncapi-studio submodule (pinned to @asyncapi/studio@1.0.1
  // — the version AsyncAPI-Conf-V2 used) and writes the output to
  // static/asyncapi-studio/ (which is gitignored). A .studio-commit
  // stamp inside that dir lets re-runs skip the rebuild when the
  // submodule SHA is unchanged; set FORCE_REBUILD=1 to override.
  // Other variants don't have any pre-build step, so we keep their
  // command at a bare `vite build`.
  let args
  if (app.productType === 'asyncapi') {
    args = ['run', 'build:asyncapi']
  } else {
    args = ['exec', 'vite', 'build']
    if (app.buildMode) args.push('--mode', app.buildMode)
  }
  await runCommandLogged({
    label: 'Building',
    command: 'pnpm',
    args,
    env: {
      PRODUCT_TYPE: app.productType,
    },
    liveOutput: 'limited',
    maxLiveChars: 5000,
    progressDotsEveryMs: 1500,
  })

  // The Diagramly development deploy script also omits this large asset tree.
  // Keeping it in the Forge resource can make the upload time out.
  if (app.productType === 'diagramly') {
    fs.rmSync(path.resolve(process.cwd(), 'dist/drawio'), {
      recursive: true,
      force: true,
    })
  }
}

async function runTunnel({ appEnvVars, forgeEnv }) {
  const command = 'forge'
  const args = ['tunnel', '-e', forgeEnv]
  const envPrefix = formatEnvPrefix(appEnvVars)
  const fullCmd = `${envPrefix ? envPrefix + ' ' : ''}${command} ${args.join(' ')}`
  console.log(`Start tunnel\n  → ${fullCmd}`)

  await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...appEnvVars },
      stdio: 'inherit',
    })
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`forge tunnel exited with code ${code}`))
    })
    child.on('error', reject)
  })
}

function getForgeEnvVarsForApp({ app, backendApiBaseUrl, appEnvironmentChoice, devEnvVars }) {
  const appEnvVars = {
    APP_ID: app.appId,
    CONNECT_KEY: app.connectKey,
    SEQUENCE_MACRO_KEY: app.sequenceMacroKey,
    CUSTOM_CONTENT_KEY: app.customContentKey,
    LITE_KEY_SUFFIX: app.liteKeySuffix,
    LITE_TITLE_SUFFIX: app.liteTitleSuffix,
    APP_LABEL: app.appLabel,
    BACKEND_API_BASE_URL: backendApiBaseUrl,
  }

  if (app.extraEnv?.production && appEnvironmentChoice === 'production') {
    Object.assign(appEnvVars, app.extraEnv.production)
  }

  // Development optional overrides (if present in .env.forge.local)
  if (appEnvironmentChoice === 'development') {
    if (devEnvVars.DIAGRAMLY_BACKEND_API_BASE_URL) {
      appEnvVars.DIAGRAMLY_BACKEND_API_BASE_URL =
        devEnvVars.DIAGRAMLY_BACKEND_API_BASE_URL
    }
    // A development environment that shares a site with another environment
    // of the same app needs its own Connect key; build dist/ with the same
    // CONNECT_KEY_OVERRIDE. See docs/reference/dev-connect-key.md.
    if (devEnvVars.CONNECT_KEY_OVERRIDE) {
      appEnvVars.CONNECT_KEY = devEnvVars.CONNECT_KEY_OVERRIDE
    }
  }

  return appEnvVars
}

function ensureManifestRestoredOnce({ manifestPath, backupPath }) {
  return () => {
    if (fs.existsSync(backupPath)) {
      // Restore file contents deterministically.
      fs.copyFileSync(backupPath, manifestPath)
      fs.unlinkSync(backupPath)
    }
  }
}

function safeJsonParse(text) {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function extractFirstJsonArray(text) {
  if (!text) return null
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start === -1 || end === -1 || end <= start) return null
  const candidate = text.slice(start, end + 1)
  return safeJsonParse(candidate)
}

async function isAppInstalledOnSite({ site, forgeEnv, appEnvVars }) {
  // Forge's `install list` output is a JSON array. We determine whether our app is installed
  // by checking if any entry's `site` matches the requested site.
  const res = await runCommandLogged({
    label: 'Check installed (forge install list)',
    command: 'forge',
    args: ['install', 'list', '--site', site, '--product', 'confluence', '-e', forgeEnv, '--json'],
    env: appEnvVars,
    liveOutput: 'limited',
    maxLiveChars: 2000,
    progressDotsEveryMs: 0,
    maxCaptureChars: 2_000_000,
  })

  const parsed = extractFirstJsonArray(res.stdout)
  if (!Array.isArray(parsed)) {
    throw new Error('Unexpected JSON from `forge install list --json` (expected an array).')
  }

  return parsed.some((entry) => entry && entry.site === site)
}

async function main() {
  ;({ confirm, input, select } = await import('@inquirer/prompts'))
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log([
      'Forge wizard (deterministic, command-logging)',
      '',
      'Usage:',
      '  pnpm forge-wizard',
      '',
      'Interactive:',
      '  Select app → select environment → build → deploy → install/upgrade (optional) → tunnel (optional)',
    ].join('\n'))
    return
  }

  const argMap = {}
  for (let i = 0; i < process.argv.length; i++) {
    const a = process.argv[i]
    if (!a.startsWith('--')) continue
    const key = a.replace(/^--/, '')
    const next = process.argv[i + 1]
    if (!next || next.startsWith('--')) {
      argMap[key] = true
    } else {
      argMap[key] = next
      i++
    }
  }

  const nonInteractive = typeof argMap.app === 'string' && typeof argMap.env === 'string'

  const appKey = nonInteractive
    ? String(argMap.app)
    : await select({
        message: 'Select app',
        choices: [
          { name: 'lite', value: 'lite' },
          { name: 'full', value: 'full' },
          { name: 'diagramly', value: 'diagramly' },
          { name: 'asyncapi', value: 'asyncapi' },
        ],
      })

  const app = getAppConfig(appKey)
  const manifestChanges = getManifestEditDescriptions(appKey)

  console.log(`\nApp: ${appKey}`)
  console.log(`  APP_ID: ${app.appId}`)
  if (manifestChanges.length === 0) {
    console.log('  Manifest changes: none')
  } else {
    console.log('  Manifest changes:')
    for (const d of manifestChanges) console.log(`    - ${d}`)
  }

  const environmentChoice = nonInteractive
    ? String(argMap.env)
    : await select({
        message: 'Select environment',
        choices: [
          { name: 'development', value: 'development' },
          { name: 'staging', value: 'staging' },
          { name: 'production', value: 'production' },
        ],
      })

  const devEnvVars =
    environmentChoice === 'development'
      ? parseEnvFile(path.resolve(process.cwd(), '.env.forge.local'))
      : {}

  if (environmentChoice === 'production') {
    const ok = await confirm({
      message: 'You are about to deploy to PRODUCTION. Continue?',
    })
    if (!ok) {
      console.log('Exiting (production deploy canceled).')
      return
    }
  }

  // Build before any Forge deploy to ensure dist/ is fresh.
  console.log('\nBuild step may take ~1 minute. Please wait...')
  await buildApp({ app })

  const forgeEnv = toForgeEnvName(environmentChoice, devEnvVars)
  const backendApiBaseUrl = resolveBackendApiBaseUrl({
    app,
    environmentChoice,
    devEnvVars,
  })

  // Backup manifest.yml before applying yq edits.
  const manifestPath = path.resolve(process.cwd(), 'manifest.yml')
  const backupPath = path.resolve(process.cwd(), 'manifest.yml.bak')
  if (fs.existsSync(backupPath)) {
    throw new Error(
      'manifest.yml.bak already exists. Please remove it (or restore manifest.yml) before running the wizard.',
    )
  }
  console.log(`\nBackup manifest\n  → cp manifest.yml ${path.basename(backupPath)}`)
  fs.copyFileSync(manifestPath, backupPath)

  const restore = ensureManifestRestoredOnce({ manifestPath, backupPath })

  try {
    // Enable analytics (command is app-aware via env var templates).
    const analyticsEnvVars = getForgeEnvVarsForApp({
      app,
      backendApiBaseUrl,
      appEnvironmentChoice: environmentChoice,
      devEnvVars,
    })

    await runCommandLogged({
      label: 'Enable Forge usage analytics',
      command: 'forge',
      args: ['settings', 'set', 'usage-analytics', 'true'],
      env: analyticsEnvVars,
      liveOutput: 'limited',
      maxLiveChars: 2000,
      progressDotsEveryMs: 1000,
    })

    if (app.manifestEdits.length > 0) {
      console.log('\nEditing manifest')
    }
    for (const edit of app.manifestEdits) {
      await runCommandLogged({
        label: edit.description,
        command: 'yq',
        args: ['eval', edit.yqEvalExpr, '-i', manifestPath],
      })
    }

    // Forge deploy always runs before install/tunnel.
    const appEnvVars = getForgeEnvVarsForApp({
      app,
      backendApiBaseUrl,
      appEnvironmentChoice: environmentChoice,
      devEnvVars,
    })
    // `--no-verify` skips Forge's manifest lint. The asyncapi variant
    // (and the other variants too — sequence/openapi/graph/embed all
    // use `viewportSize: fullscreen` in macro config) hits a lint rule
    // that rejects `fullscreen` as an allowed value for macro
    // `viewportSize`, even though the runtime accepts it and the other
    // variants deploy with it in production. Skip lint so the deploy
    // matches what's actually validated server-side.
    const deployArgs = ['deploy', '-e', forgeEnv, '--non-interactive', '--no-verify']
    await runCommandLogged({
      label: 'Deploy to Forge',
      command: 'forge',
      args: deployArgs,
      env: appEnvVars,
      liveOutput: 'limited',
      maxLiveChars: 12000,
      progressDotsEveryMs: 2000,
    })

    // Site selection only applies to install/upgrade + tunnel.
    console.log('\nSelection context (already chosen):')
    console.log(`  App: ${app.appKey} (APP_ID: ${app.appId})`)
    console.log(`  Environment: ${environmentChoice} (forge -e: ${forgeEnv})`)
    if (manifestChanges.length === 0) {
      console.log('  Manifest changes: none')
    } else {
      console.log('  Manifest changes:')
      for (const d of manifestChanges) console.log(`    - ${d}`)
    }

    const knownSites = resolveKnownSites({ app, environmentChoice, devEnvVars })
    let siteChoice
    if (nonInteractive) {
      const siteArg = String(argMap.site ?? 'none').toLowerCase()
      if (siteArg === 'none') siteChoice = '__none__'
      else if (siteArg === 'custom') siteChoice = '__custom__'
      else siteChoice = String(argMap.site)
    } else {
      siteChoice = await select({
        message: 'Select site for install/upgrade (required for tunnel)',
        choices: [
          ...knownSites.map((s) => ({ name: s, value: s })),
          { name: 'Enter custom site...', value: '__custom__' },
          { name: 'None (skip install)', value: '__none__' },
        ],
      })
    }

    if (siteChoice === '__none__') {
      console.log('\nNo site selected; exiting after deploy.')
      return
    }

    const site =
      siteChoice === '__custom__'
        ? nonInteractive
          ? String(argMap.customSite ?? argMap.site)
          : await input({ message: 'Atlassian site (e.g. xxx.atlassian.net)' })
        : siteChoice

    const installArgs = [
      'install',
      '--site',
      site,
      '--product',
      'confluence',
      '-e',
      forgeEnv,
      '--non-interactive',
    ]
    const upgradeArgs = [
      'install',
      '--upgrade',
      '--site',
      site,
      '--product',
      'confluence',
      '-e',
      forgeEnv,
      '--non-interactive',
    ]

    let installedState = null
    try {
      installedState = await isAppInstalledOnSite({
        site,
        forgeEnv,
        appEnvVars,
      })
    } catch (err) {
      console.warn(
        `Install list check failed; falling back to command-based detection.\nReason: ${String(
          err?.message || err,
        )}`,
      )
    }

    if (installedState === true) {
      await runCommandLogged({
        label: 'Forge upgrade (already installed)',
        command: 'forge',
        args: upgradeArgs,
        env: appEnvVars,
        liveOutput: 'limited',
        maxLiveChars: 12000,
        progressDotsEveryMs: 2000,
      })
    } else if (installedState === false) {
      await runCommandLogged({
        label: 'Forge install',
        command: 'forge',
        args: installArgs,
        env: appEnvVars,
        liveOutput: 'limited',
        maxLiveChars: 12000,
        progressDotsEveryMs: 2000,
      })
    } else {
      // Fallback path: try install; if already installed then upgrade.
      try {
        await runCommandLogged({
          label: 'Forge install',
          command: 'forge',
          args: installArgs,
          env: appEnvVars,
          liveOutput: 'limited',
          maxLiveChars: 12000,
          progressDotsEveryMs: 2000,
        })
      } catch (err) {
        const msg = String(err?.message || '')
        if (!/already installed/i.test(msg)) throw err
        await runCommandLogged({
          label: 'Forge upgrade (already installed)',
          command: 'forge',
          args: upgradeArgs,
          env: appEnvVars,
          liveOutput: 'limited',
          maxLiveChars: 12000,
          progressDotsEveryMs: 2000,
        })
      }
    }

    let startTunnel = false
    if (nonInteractive) {
      const tunnelArg = String(argMap.tunnel ?? 'no').toLowerCase()
      startTunnel = tunnelArg === 'yes' || tunnelArg === 'true'
    } else {
      startTunnel = await confirm({
        message: 'Start forge tunnel?',
        default: false,
      })
    }
    if (startTunnel) await runTunnel({ appEnvVars, forgeEnv })
    else console.log('Tunnel skipped.')
  } finally {
    // Always restore manifest, even when deploy/install fails.
    console.log('\nRestore manifest\n  → mv manifest.yml.bak manifest.yml')
    restore()
  }
}

// Execute only when run directly via node scripts/forge-wizard.mjs
if (import.meta.url === `file://${process.argv[1]}`) {
  await main()
}
