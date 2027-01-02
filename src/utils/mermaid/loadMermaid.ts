/**
 * Lazy-loaded Mermaid singleton.
 *
 * Loads mermaid from a bundle-relative URL (`vendor/mermaid/mermaid.esm.min.mjs`)
 * so Vite/Rollup cannot statically resolve it and bundle it into the app graph.
 * The mermaid runtime is copied to `dist/vendor/mermaid/` at build time via
 * rollup-plugin-copy in vite.config.mjs.
 *
 * Resolve against `document.baseURI` (the document's URL or its <base> tag)
 * rather than the origin root. Forge Custom UI iframes are served from
 * `<app-id>.cdn.prod.atlassian-dev.net/<bundle-hash>/index.html`, so a leading
 * "/vendor/..." would resolve to `/vendor/...` at the origin (wrong path) —
 * the vendor assets actually live at `<bundle-hash>/vendor/...`. Using
 * `document.baseURI` as the resolution base keeps the URL inside the bundle.
 *
 * Failure handling (2026-08-10 production evidence):
 * - `zeptonow` logged `Failed to fetch dynamically imported module: …` — a
 *   transient CDN fetch, worth one retry.
 * - `onstage` (Firefox 153) logged three `The requested module '…'` errors and
 *   one `r.initialize is not a function` inside four minutes. The repeat is the
 *   tell: the in-flight promise used to be cached on the rejection path too, so
 *   the first failure was terminal for every macro in that iframe session. A
 *   failed load now clears the cache and the next macro gets a real attempt.
 * - A module can arrive incomplete and stay in the HTTP cache, and several
 *   engines remember a failed module load for the life of the iframe (reproduced
 *   in Firefox, Chromium and WebKit). Importing the same URL again then cannot
 *   work, so the retry imports the second copy of Mermaid (mermaidDirs.mjs).
 *   scripts/build/mermaid-integrity.mjs makes browsers that support import map
 *   integrity reject an incomplete file. What production readers hit is not
 *   confirmed.
 */

import zenuml from '@mermaid-js/mermaid-zenuml';

import { MERMAID_CONFIG } from './mermaidConfig';
import { MERMAID_DIRS } from './mermaidDirs.mjs';

export { MERMAID_CONFIG };

const ENTRY = 'mermaid.esm.min.mjs';

export interface LoadMermaidDeps {
  importer?: (url: string) => Promise<any>;
  retries?: number;
  retryDelayMs?: number;
}

let cached: any = null;
let loading: Promise<any> | null = null;
// Which of MERMAID_DIRS loads are tried from first.
let copy = 0;

// Test seam: the module-level singleton would otherwise leak between cases.
export function __resetMermaidLoaderForTests(): void {
  cached = null;
  loading = null;
  copy = 0;
}

/** Drops the instance so the next load uses the second copy. False if already on it. */
export function useOtherMermaidCopy(): boolean {
  if (copy !== 0) return false;
  copy = 1;
  cached = null;
  loading = null;
  return true;
}

// Bundle-relative; resolved at runtime against `document.baseURI`.
function resolveMermaidUrl(dir: string): string {
  return new URL(dir + ENTRY, document.baseURI).href;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function loadMermaid(deps: LoadMermaidDeps = {}): Promise<any> {
  const {
    importer = (url: string) => import(/* @vite-ignore */ url),
    retries = 1,
    retryDelayMs = 300,
  } = deps;

  if (cached) return cached;
  if (loading) return loading;

  loading = (async () => {
    let lastError: unknown;
    const first = copy;
    for (let attempt = 0; attempt <= retries; attempt++) {
      // A retry uses the other copy: the same URL can answer from a bad cache
      // entry or from the browser's record of the failed load.
      const index = (first + attempt) % MERMAID_DIRS.length;
      const url = resolveMermaidUrl(MERMAID_DIRS[index]);
      if (attempt > 0 && retryDelayMs > 0) await delay(retryDelayMs);
      try {
        const mod = await importer(url);
        const instance = mod?.default ?? mod;
        if (typeof instance?.initialize !== 'function') {
          // `r.initialize is not a function` in the wild carried no clue about
          // which URL produced the unusable module. This one does.
          throw new Error(`mermaid module at ${url} has no initialize()`);
        }
        instance.initialize(MERMAID_CONFIG);
        // Register before sharing the instance with renderers and validators.
        // The extension's SVG renderer loads only when a ZenUML diagram is used.
        await instance.registerExternalDiagrams([zenuml], { lazyLoad: true });
        cached = instance;
        copy = index;
        return cached;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  })();

  try {
    return await loading;
  } catch (error) {
    // Drop the rejected promise so the next macro on this page re-attempts the
    // import instead of replaying this failure for the rest of the session.
    loading = null;
    throw error;
  }
}
