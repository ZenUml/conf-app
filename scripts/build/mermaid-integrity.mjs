import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const CHUNKS = 'chunks/mermaid.esm.min';

/** The Mermaid files vite.config.mjs copies to dist/vendor/mermaid, relative to `source`. */
function runtimeFiles(source) {
  const chunks = readdirSync(resolve(source, CHUNKS)).filter((name) => name.endsWith('.mjs')).sort();
  return ['mermaid.esm.min.mjs', ...chunks.map((name) => `${CHUNKS}/${name}`)];
}

/**
 * Puts the hash of every Mermaid module in index.html, as an import map.
 *
 * Firefox accepts a compressed HTTP/1.1 response that was cut off before its
 * first content byte as a complete, empty module. It keeps that module for the
 * life of the iframe, so loadMermaid's retry gets the same empty module back.
 * With a hash, the browser rejects the incomplete file. What the retry then does
 * depends on the Firefox version (measured 2026-12-27):
 * - 161 and 162 download the file again, and the diagram draws.
 * - 148 remembers the failed load and does not download again. Mermaid keeps
 *   failing in that iframe, the same result as without the hash.
 * Versions between were not measured.
 *
 * This is one way to get an empty module, not the confirmed cause in production.
 * If the browser took the empty response for a complete file (a real 200 with no
 * body), the hash still rejects it, but the retry can read it from the HTTP
 * cache and fail again.
 *
 * An import map is the only way to give hashes to modules that Mermaid itself
 * imports. Browsers without import map integrity ignore it. The keys resolve
 * against the document, like the URL in src/utils/mermaid/loadMermaid.ts.
 *
 * @param {string} source the installed mermaid/dist folder that is copied
 */
export function mermaidIntegrity(source) {
  return {
    name: 'mermaid-integrity',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, { path }) {
        if (path !== '/index.html') return [];
        const integrity = Object.fromEntries(runtimeFiles(source).map((file) => [
          `./vendor/mermaid/${file}`,
          `sha384-${createHash('sha384').update(readFileSync(resolve(source, file))).digest('base64')}`,
        ]));
        return [{
          tag: 'script',
          attrs: { type: 'importmap' },
          children: JSON.stringify({ integrity }),
          // An import map must come before every module script and preload.
          injectTo: 'head-prepend',
        }];
      },
    },
  };
}
