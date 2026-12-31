import path, { resolve, dirname } from 'path';
import { defineConfig } from 'vite';
import createVuePlugin from '@vitejs/plugin-vue';
import { execSync } from "child_process";
import fs from 'fs'
import copy from 'rollup-plugin-copy'
import { visualizer } from 'rollup-plugin-visualizer'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { fileURLToPath } from 'url';
import { zenumlCoreClosureGuard } from './scripts/build/zenumlCoreClosureGuard.mjs';
import { mermaidIntegrity } from './scripts/build/mermaid-integrity.mjs'

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);


console.log(process.env.NODE_ENV)
process.env.VITE_APP_GIT_HASH = execSync('git rev-parse --short HEAD').toString().trim()
process.env.VITE_APP_GIT_BRANCH = execSync('git branch --show-current').toString().trim()
// Scope --match to the current variant so that a lite build gets v*-lite, not v*-full,
// even when all three variant tags point to the same commit.
const _productType = process.env.PRODUCT_TYPE || 'full'
// Variants whose bundle carries the AsyncAPI runtime (@asyncapi/react-component
// viewer + the Studio editor iframe assets): the asyncapi variant, plus lite
// and full, which ship the AsyncAPI macro per ADR-0005 Option A. Gates every
// asyncapi-specific build treatment below (CJS interop, fs/stream stubs,
// node polyfills, Studio asset copy) — diagramly stays untouched.
// Never under Vitest: PRODUCT_TYPE defaults to 'full', and the node polyfills
// would replace the Node `Buffer` the backend specs rely on (base64url).
const _hasAsyncApiRuntime = !process.env.VITEST &&
  (_productType === 'asyncapi' || _productType === 'lite' || _productType === 'full')
// Fallback for local/staging builds. Production release builds pass VITE_APP_VERSION
// explicitly from github.event.release.tag_name because git describe --abbrev=0
// returns the nearest reachable matching tag, not necessarily the release event tag.
process.env.VITE_APP_GIT_TAG = execSync(`git describe --tags --always --abbrev=0 --match "v*-${_productType}"`).toString().trim()
const appVersion = process.env.VITE_APP_VERSION || process.env.VITE_APP_GIT_TAG || 'dev'
console.log(`Building ${appVersion} (${process.env.VITE_APP_GIT_HASH}) on ${process.env.VITE_APP_GIT_BRANCH}`)

// Mixpanel token: CI passes via process.env (set from `vars.VITE_MIXPANEL_TOKEN`
// in staging-deploy.yml / release.yml). Local dev builds don't have that env var
// set, which would leave `mixpanel.init("")` in the bundle and drop all events.
// Fall back to reading `Token=` from .env.mixpanel (gitignored, each dev has
// their own copy) so `pnpm build:lite` from a clean shell still produces a
// bundle that emits analytics.
const mixpanelToken = (() => {
  if (process.env.VITE_MIXPANEL_TOKEN) return process.env.VITE_MIXPANEL_TOKEN
  try {
    const m = fs.readFileSync(path.resolve(__dirname, '.env.mixpanel'), 'utf8').match(/^Token=(.+)$/m)
    if (m?.[1]) return m[1].trim()
  } catch {}
  return ''
})()
if (!mixpanelToken) {
  console.warn('[vite] VITE_MIXPANEL_TOKEN is empty — analytics events will be dropped. Set the env var or populate .env.mixpanel.')
}

// Dev-only HTML entries — driven by `src/{test-viewer,viewerPreview,sandbox}.ts`.
// Each ships a sandbox/preview UI (`localStorage.mock*` flags, sandbox-preset
// catalog, etc.) that has no place in a production bundle. Excluding them
// drops their independent module graphs from `pnpm build:*` and trims the
// dist file count.
const DEV_ONLY_HTML_ENTRIES = new Set([
  'test-viewer.html',
  'viewer-preview.html',
  'editor-preview.html',
  'sandbox.html',
]);

function getHtmlFiles(dir, { isBuild = false } = {}) {
  const htmlFiles = [];
  const files = fs.readdirSync(dir);

  for (let i = 0; i < files.length; i++) {
    // Filter by NAME before touching the filesystem. Vite writes a temp
    // `vite.config.mjs.timestamp-<ts>-<rand>.mjs` into this very directory while
    // it loads this config and deletes it immediately afterwards, so a readdir
    // that catches it reaches lstat after it is gone and takes the whole run
    // down with ENOENT — observed on CI 2026-08-15, where `pnpm test:unit` died
    // at config load with `lstat 'vite.config.mjs.timestamp-…mjs'` and no test
    // ever ran. Checking the extension first means that file, and anything else
    // transient that is not .html, is never stat'd at all.
    if (path.extname(files[i]) !== '.html') continue;
    if (isBuild && DEV_ONLY_HTML_ENTRIES.has(files[i])) continue;

    const filepath = path.join(dir, files[i]);
    let stat;
    try {
      stat = fs.lstatSync(filepath);
    } catch {
      // Vanished between readdir and stat. Anything that transient is not a
      // real entry point, and it must not be able to fail the build.
      continue;
    }
    if (stat.isFile()) htmlFiles.push(filepath);
  }
  return htmlFiles;
}

// A development environment's own Connect key must be the variant's fixed key
// plus a suffix (`com.zenuml.confluence-addon-lite-<name>`): the backend
// recognises dev keys by that convention (functions/magic-writeback.ts), and a
// key belongs to the LONGEST fixed key it extends, so a Full build may not use
// a `…-lite-…` key. See docs/reference/dev-connect-key.md.
const FIXED_CONNECT_KEYS = {
  full: 'com.zenuml.confluence-addon',
  lite: 'com.zenuml.confluence-addon-lite',
  diagramly: 'gptdock-confluence',
  asyncapi: 'my-api',
}
const CONNECT_KEY_OVERRIDE = process.env.CONNECT_KEY_OVERRIDE || ''
if (CONNECT_KEY_OVERRIDE) {
  const fixed = FIXED_CONNECT_KEYS[process.env.PRODUCT_TYPE || 'full']
  const suffix = fixed && CONNECT_KEY_OVERRIDE.startsWith(`${fixed}-`) ? CONNECT_KEY_OVERRIDE.slice(fixed.length + 1) : ''
  const claimedByLonger = Object.values(FIXED_CONNECT_KEYS).some((other) => other.length > (fixed || '').length
    && (CONNECT_KEY_OVERRIDE === other || CONNECT_KEY_OVERRIDE.startsWith(`${other}-`)))
  if (!/^[a-z0-9][a-z0-9.-]{0,40}$/.test(suffix) || claimedByLonger) {
    throw new Error(`CONNECT_KEY_OVERRIDE "${CONNECT_KEY_OVERRIDE}" must be "${fixed}-<suffix>" (suffix lowercase [a-z0-9.-], up to 41 chars) for PRODUCT_TYPE=${process.env.PRODUCT_TYPE || 'full'}`)
  }
}

export default defineConfig(({ command }) => ({
  base: './',
  define: {
    'import.meta.env.PRODUCT_TYPE': JSON.stringify(process.env.PRODUCT_TYPE || 'full'),
    // The diagram macro's key for this variant, the same env var the manifest
    // templates as ${SEQUENCE_MACRO_KEY} (see the forge:deploy:* scripts).
    // src/utils/byline/addToPage.ts builds a macro node's extensionKey from it:
    // hardcoding one variant's key there would emit an extensionKey no other
    // variant can render, which is how a malformed key once rendered as an
    // unknown extension on a customer's page.
    'import.meta.env.SEQUENCE_MACRO_KEY': JSON.stringify(process.env.SEQUENCE_MACRO_KEY || 'zenuml-sequence-macro'),
    // Non-default Connect key for a development environment, the same env var
    // the manifest templates as ${CONNECT_KEY}. Empty means "use the variant's
    // fixed key" (ApWrapper2.getCustomContentTypePrefix). It must match the key
    // the environment was deployed with, or every custom-content read and write
    // targets a type this install did not register. See
    // docs/reference/dev-connect-key.md.
    'import.meta.env.CONNECT_KEY_OVERRIDE': JSON.stringify(CONNECT_KEY_OVERRIDE),
    'import.meta.env.VITE_MIXPANEL_TOKEN': JSON.stringify(mixpanelToken),
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion),
    'import.meta.env.VITE_APP_COMMIT': JSON.stringify(process.env.VITE_APP_GIT_HASH || 'unknown'),
    // Onboarding funnel — "second diagram" viewer prompt (33.6% of tenants
    // create exactly one diagram and never a second). Build-time constant,
    // deliberately NOT a Forge feature flag: Lite is already at the
    // Developer Console's 10-flags-per-app cap, and adding one requires
    // deleting a live flag first — a product-owner decision, not this
    // task's. Defaults OFF; flip this literal to JSON.stringify(true) and
    // redeploy to enable. See src/components/Viewer/SecondDiagramPrompt.vue.
    'import.meta.env.VITE_SECOND_DIAGRAM_PROMPT_ENABLED': JSON.stringify(false),
    // Title-draft offer-copy A/B test. Lite is at the Forge flag cap; this
    // independent build switch avoids another SDK lookup. Set false and
    // rebuild to restore original A copy without experiment attribution.
    'import.meta.env.VITE_TITLE_DRAFT_COPY_EXPERIMENT_ENABLED': JSON.stringify(true),
  },
  // Pre-bundle the hot CJS / Vue / CodeMirror cluster on dev-server cold start.
  // Without this, Vite discovers each lazily on first request and rebuilds the
  // dep graph mid-session, which jitters HMR for the first ~30s after launch.
  optimizeDeps: {
    include: [
      'vue',
      '@codemirror/state',
      '@codemirror/view',
      '@codemirror/language',
      '@codemirror/autocomplete',
      '@codemirror/lint',
      'codemirror-lang-mermaid',
      '@zenuml/codemirror-extensions',
      '@zenuml/core',
      // AsyncAPI variant: @asyncapi/parser pulls in CJS-only modules
      // (readable-stream, qs, avsc, @openapi-contrib/openapi-schema-to-json-schema)
      // whose default exports must be unwrapped via Vite's CJS-interop
      // pre-bundling — otherwise `import { Readable } from 'readable-stream'`
      // resolves to undefined and `class FooStream extends Readable` throws
      // "Class extends value undefined". Mirrors AsyncAPI-Conf-V2's vite config.
      ...(_hasAsyncApiRuntime
        ? [
            'readable-stream',
            'qs',
            'avsc',
            '@openapi-contrib/openapi-schema-to-json-schema',
          ]
        : []),
    ],
    ...(_hasAsyncApiRuntime
      ? {
          needsInterop: [
            'readable-stream',
            'qs',
            'avsc',
            '@openapi-contrib/openapi-schema-to-json-schema',
          ],
          exclude: ['stream-browserify', 'node-stdlib-browser'],
        }
      : {}),
  },
  build: {
    rollupOptions: {
      input: getHtmlFiles('./', { isBuild: command === 'build' }),
      treeshake: {
        // @zenuml/codemirror-extensions' index re-exports its linter, whose
        // module body runs `new ZenUml(div)` and so imports all of
        // @zenuml/core statically. We use our own lazy linter
        // (src/components/Editor/zenumlLinter.ts); marking that module
        // side-effect free lets Rollup drop it, keeping the 3.5 MB core out
        // of every editor's static imports. zenumlCoreClosureGuard (below)
        // fails the build if this path stops matching.
        moduleSideEffects: (id) => !/@zenuml[/+]codemirror-extensions.*[/]extensions[/]zenuml-linter\.js$/.test(id),
      },
    },

    // @asyncapi/parser's transitive deps (qs, avsc, readable-stream, …)
    // ship as mixed CJS/ESM. Enable transformMixedEsModules so Rollup
    // can handle the named-imports-from-CJS the parser depends on.
    commonjsOptions: _hasAsyncApiRuntime
      ? { transformMixedEsModules: true }
      : undefined,

    emptyOutDir: true,
    sourcemap: false,
    reportCompressedSize: false,
    minify: 'esbuild',
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
      // Standalone dev-server only (command === 'serve', e.g. `pnpm start:local`):
      // @forge/bridge's own module-evaluation code (bridge.js's
      // getCallBridge()) throws synchronously outside a real Forge iframe —
      // not just when a bridge call is made, but the instant ANY static
      // `import {...} from '@forge/bridge'` is evaluated (aiTitleFeatureFlag.ts,
      // draftStore.ts, closeGuard.ts, CsatBanner.vue, CreateDemoPage.vue all
      // have one). That crashes the whole standalone/local-dev harness
      // (test-viewer.html, sandbox.html) before forgeGlobal's own try/catch
      // ever gets a chance to run. Storybook hit the identical problem and
      // fixed it with this exact alias (see .storybook/main.ts) — reuse it
      // here. A Forge tunnel still proxies Custom UI assets through a Vite dev
      // server, so joint-debug starts that server with FORGE_TUNNEL=1 to retain
      // the real bridge. `vite build` (command === 'build', every
      // `pnpm build:*` / production bundle) is untouched.
      // BRIDGE_STUB=1 opts a `vite build` into the stub too, so a production
      // bundle can boot outside Confluence for local diagnosis, e.g.
      // `BRIDGE_STUB=1 PRODUCT_TYPE=lite npx vite build --outDir /tmp/d` then
      // serve it and open index.html?sandbox=graph-view&outputType=display.
      // Never set it for a bundle that is deployed.
      ...(((command === 'serve' && process.env.FORGE_TUNNEL !== '1') || process.env.BRIDGE_STUB === '1')
        ? { '@forge/bridge': resolve(__dirname, './src/stubs/forge-bridge.ts') }
        : {}),
      // AsyncAPI variant: @asyncapi/parser pulls in Node's `fs` for its
      // fromURL/fromFile helpers (which we never call — we always pass a
      // pre-parsed schema). Earlier attempts aliased fs -> memfs but
      // memfs@4's internal class hierarchies blow up at module-eval time
      // ("class FileHandle extends <undefined>") under Rollup's CJS interop.
      // Use a hand-written stub instead: exports the names Rollup needs to
      // satisfy strict named-import resolution; bodies throw at call time,
      // which never happens because we don't invoke fromURL/fromFile.
      ...(_hasAsyncApiRuntime
        ? {
            'fs': resolve(__dirname, './src/stubs/empty-fs.ts'),
            'fs/promises': resolve(__dirname, './src/stubs/empty-fs.ts'),
            'stream': 'stream-browserify',
          }
        : {}),
    },
    dedupe: [
      '@codemirror/state',
      '@codemirror/view',
      '@codemirror/language',
      '@codemirror/autocomplete',
      '@lezer/lr',
      '@lezer/highlight',
    ]
  },
  plugins: [createVuePlugin({
    template: {
      compilerOptions: {
        // @vue/compat removed. Pin whitespace to the pre-removal default
        // ('preserve') so rendered template whitespace stays byte-identical.
        // Vue 3's native default is 'condense'; adopting it is a separate change.
        whitespace: 'preserve',
      },
    },
  }),
  // Polyfill Node built-ins that leak through @asyncapi/parser (transitive
  // dep of @asyncapi/react-component used by forge-asyncapi-viewer). Mirror
  // the working config from AsyncAPI-Conf-V2: include buffer/process/util/
  // path/url/crypto/stream; exclude fs/os because they're aliased to memfs
  // / left unresolved below. Only variants that bundle the AsyncAPI viewer
  // (asyncapi, lite and full per ADR-0005) get this runtime — diagramly
  // doesn't import it.
  ...(_hasAsyncApiRuntime
    ? [nodePolyfills({
        protocolImports: true,
        globals: { Buffer: true, global: true, process: true },
        include: ['buffer', 'process', 'util', 'path', 'url', 'crypto', 'stream'],
        exclude: ['fs', 'os'],
      })]
    : []),
  // Dev-only: serve sandbox.html at "/" so engineers opening the URL printed
  // by `pnpm dev:url` get the test-case index instead of the Forge
  // app entry (which only renders meaningfully inside a Confluence iframe).
  // index.html itself is unchanged — production build still uses it.
  {
    name: 'dev-root-to-sandbox',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        // Show sandbox cards at the root and at the bare /index.html.
        // Sandbox cards link to ./index.html?sandbox=<id>... — those (with a
        // query string) pass through unchanged so the actual Forge app mounts.
        if (req.url === '/' || req.url === '/index.html') {
          req.url = '/sandbox.html';
        }
        next();
      });
    },
  },
  copy({
    targets: [
      { src: 'node_modules/@zenuml/core/dist/fonts', dest: 'dist' },
      // Mermaid is loaded at runtime from /vendor/mermaid/ via dynamic URL
      // import (see src/utils/mermaid/loadMermaid.ts) so it's excluded from
      // the Rollup module graph. Copy only the production entry and its
      // minified chunk family. The package also ships hundreds of declarations,
      // tests and source maps; including those can exceed Forge's 5,000-file
      // hosted-resource limit without providing anything used at runtime.
      { src: 'node_modules/mermaid/dist/mermaid.esm.min.mjs', dest: 'dist/vendor/mermaid' },
      {
        src: 'node_modules/mermaid/dist/chunks/mermaid.esm.min/*.mjs',
        dest: 'dist/vendor/mermaid/chunks/mermaid.esm.min',
      },
      // AsyncAPI Studio assets ship with the variants that carry the AsyncAPI
      // macro (asyncapi, lite and full per ADR-0005). Studio is loaded as a nested
      // iframe from the AsyncAPI editor and uses localStorage to sync the
      // document with the host; that requires same-origin, so Studio must
      // live under the same Forge resource as index.html
      // (`*.cdn.prod.atlassian-dev.net/<app-id>/asyncapi-studio/`).
      ...(_hasAsyncApiRuntime
        ? [{ src: 'static/asyncapi-studio', dest: 'dist' }]
        : []),
    ],
    hook: process.env.NODE_ENV === 'development' ? 'buildStart' : 'writeBundle'
  }), ...(process.env.ANALYZE === '1' ? [visualizer({
    filename: 'dist/stats.html',
    open: false,
    gzipSize: true,
    brotliSize: true,
  })] : []),
  // Build-only: emit dist/prefetch-manifest.json mapping renderer family →
  // hashed chunk paths (entry chunk + static import closure + CSS), consumed
  // by the idle renderer prefetch (src/utils/prefetch/prefetchAssets.ts).
  // Hashed names are unknowable at runtime (no build.manifest); this is the
  // only bridge. DrawIO/Mermaid use stable URLs and don't need the manifest.
  // If a refactor renames these entry chunks the family silently drops out of
  // the manifest — the renderer-prefetch unit test on family presence guards
  // a built dist (see docs/features/renderer-prefetch.md).
  // Records which Connect key this dist/ was built for, so scripts/forgex can
  // refuse to deploy it to an environment with a different key (every
  // custom-content read and write would then name types the install does not
  // own). Empty for every staging and production build.
  {
    name: 'connect-key-marker',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'connect-key-override.txt', source: CONNECT_KEY_OVERRIDE });
    },
  },
  zenumlCoreClosureGuard(),
  mermaidIntegrity(resolve(__dirname, 'node_modules/mermaid/dist')),
  {
    name: 'lite-welcome-isolation',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      if (_productType === 'lite') return
      // Match the exact modal mode, not a branch name containing lite-welcome.
      const forbidden = /zenuml-diagram-gallery-page|["'`]lite-welcome["'`]|lite_welcome|welcome_(?:shown|tab_changed|gallery_clicked|dismissed|gallery_viewed|example_opened)|Welcome to ZenUML Lite|ZenUML Diagram Gallery|\/ZenUML\b/g
      for (const file of Object.values(bundle)) {
        if (file.type !== 'chunk') continue
        const hits = file.code.match(forbidden)
        if (hits) this.error(`${_productType} leaked Lite welcome identifiers in ${file.fileName}: ${hits.join(', ')}`)
      }
    },
  },
  {
    name: 'prefetch-manifest',
    // Read the final graph after Vite removes JS stubs for CSS-only imports.
    enforce: 'post',
    apply: 'build',
    generateBundle(_options, bundle) {
      const FAMILIES = {
        sequence: [/^assets\/zenuml\.esm-/],
        openapi: [/^assets\/forge-swagger-ui-/, /^assets\/OpenApiViewer-.*\.js$/],
      };
      const renderers = {};
      for (const [family, patterns] of Object.entries(FAMILIES)) {
        const out = new Set();
        const addWithDeps = (fileName) => {
          if (out.has(fileName)) return;
          const chunk = bundle[fileName];
          if (!chunk) return;
          out.add(fileName);
          for (const dep of chunk.imports || []) addWithDeps(dep);
          for (const css of chunk.viteMetadata?.importedCss || []) out.add(css);
        };
        Object.keys(bundle)
          .filter((f) => patterns.some((re) => re.test(f)))
          .forEach(addWithDeps);
        if (out.size > 0) renderers[family] = [...out].sort();
      }
      this.emitFile({
        type: 'asset',
        fileName: 'prefetch-manifest.json',
        source: JSON.stringify({ version: 1, renderers }, null, 1),
      });
    },
  },
  // Dev-only plugin: serve /vendor/mermaid/* from node_modules/mermaid/dist/*.
  // The runtime loads mermaid via a dynamic URL import (src/utils/mermaid/loadMermaid.ts)
  // resolved against document.baseURI. rollup-plugin-copy puts the assets in dist/
  // for production, but Vite's dev server doesn't serve from dist/, so without
  // this middleware /vendor/mermaid/mermaid.esm.min.mjs hits the SPA fallback
  // (200 text/html) and the import fails.
  {
    name: 'vendor-mermaid-dev',
    apply: 'serve',
    configureServer(server) {
      const VENDOR_PREFIX = '/vendor/mermaid/';
      const SOURCE_DIR = path.join(__dirname, 'node_modules', 'mermaid', 'dist');
      server.middlewares.use((req, res, next) => {
        if (!req.url || !req.url.startsWith(VENDOR_PREFIX)) return next();
        const relPath = req.url.slice(VENDOR_PREFIX.length).split('?')[0].split('#')[0];
        const abs = path.join(SOURCE_DIR, relPath);
        // Prevent path traversal outside SOURCE_DIR.
        if (!abs.startsWith(SOURCE_DIR + path.sep)) return next();
        if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return next();
        const ext = path.extname(abs);
        const contentType = ext === '.mjs' || ext === '.js' ? 'application/javascript'
          : ext === '.json' ? 'application/json'
          : ext === '.css' ? 'text/css'
          : 'application/octet-stream';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'no-cache');
        fs.createReadStream(abs).pipe(res);
      });
    },
  },
  // Dev-only plugin: persist rerun test data to docs/fullscreen-test-rerun-data.json
  // so it survives across sessions without relying on localStorage.
  {
    name: 'rerun-data-api',
    configureServer(server) {
      const DATA_FILE = path.join(__dirname, 'docs', 'fullscreen-test-rerun-data.json');
      server.middlewares.use('/api/rerun-data', (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        if (req.method === 'GET') {
          try {
            res.end(fs.existsSync(DATA_FILE) ? fs.readFileSync(DATA_FILE, 'utf8') : '{}');
          } catch (e) {
            res.statusCode = 500; res.end(JSON.stringify({ error: e.message }));
          }
        } else if (req.method === 'POST') {
          let body = '';
          req.on('data', chunk => { body += chunk; });
          req.on('end', () => {
            try {
              JSON.parse(body); // validate
              fs.writeFileSync(DATA_FILE, body, 'utf8');
              res.end('{}');
            } catch (e) {
              res.statusCode = 400; res.end(JSON.stringify({ error: e.message }));
            }
          });
        } else {
          res.statusCode = 405; res.end();
        }
      });
    },
  },
  ],
  test: {
    environment: './tests/setup/persistent-jsdom-environment.ts',
    globals: true,
    // One module graph and one jsdom per worker; see "Unit test cleanup rules"
    // in docs/reference/project-orientation.md. Random order exposes leaks between files and tests.
    // Vitest prints the seed; reproduce a failure with `--sequence.seed=<seed>`.
    isolate: false,
    sequence: { shuffle: { files: true, tests: true } },
    setupFiles: ['./tests/setup/shared-graph-reset.ts', './tests/test-setup.ts'],
    coverage: {
      provider: 'v8',
    },
    server: {
      deps: {
        inline: ['@vue/test-utils'],
      },
    },
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.worktrees/**',
      '**/.worktree/**',
      '**/.claude/worktrees/**',
      '**/cypress/**',
      '**/.{idea,git,cache,output,temp}/**',
      '**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build}.config.*',
      '**/tests/e2e-tests/**',
      '**/tests/export-modal/**',
      '**/tests/ui-details/**',
      '**/packages/**',
      // Scratch dir — sessions park ad-hoc Playwright specs here; a stray
      // *.spec.ts under tmp/ otherwise fails the whole run at collection.
      '**/tmp/**',
      // Private customer-investigation contains ephemeral Playwright spot
      // checks. They are run with tests/e2e-tests' Playwright config, never
      // as root Vitest unit suites.
      '**/private/customer-investigation/**/*.spec.ts',
      // local-crm is a separate workspace package with its own Vite config,
      // where `@` resolves to local-crm/src. The root config points `@` at
      // ./src, so collecting its suites here fails at import resolution.
      // Run them with `pnpm --dir local-crm test`.
      '**/local-crm/**',
      // Skip the asyncapi-studio submodule's own tests — they import
      // upstream `@/*` aliases that aren't resolvable in our root tsconfig
      // and aren't relevant to this repo's test suite.
      '**/vendor/asyncapi-studio/**',
      // The Pi diagram agent is a standalone tool package with its own
      // package.json; its tests are node:test files run with `npm test`
      // there, and fail when collected by Vitest.
      '**/tools/pi-diagram-agent/**',
    ],
  },
  server: {
    host: process.env.HOST || '127.0.0.1',
    port: Number.parseInt(process.env.PORT || '8080', 10),
    strictPort: Boolean(process.env.PORT),
    proxy: {
      '/api/analytics': {
        target: process.env.LOCAL_BACKEND_URL || 'http://127.0.0.1:8788/',
        changeOrigin: true
      },
      '/track': {
        target: process.env.LOCAL_BACKEND_URL || 'http://127.0.0.1:8788/',
        changeOrigin: true,
      },
      '/diagramly': {
        target: process.env.LOCAL_BACKEND_URL || 'http://127.0.0.1:8788/',
        changeOrigin: true
      },
      '/uninstalled': {
        target: process.env.LOCAL_BACKEND_URL || 'http://127.0.0.1:8788/',
        changeOrigin: true
      }
    },
    allowedHosts: ['.localhost', 'yanhui8080.zenuml.com', '8080.diagramly.net', 'precise-oriented-mink.ngrok-free.app', 'special-lemming-radically.ngrok-free.app', 'poc-fullscreen-app.zenuml.com'],
  }
}));
