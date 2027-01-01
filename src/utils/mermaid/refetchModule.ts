/**
 * Downloads a Mermaid module again when its import failed.
 *
 * A cut-off copy that reached the HTTP cache answers every later import of the
 * same URL, so the browser rejects it against the import map again and again
 * without asking the server (reproduced in Firefox 161 and 162, for a module
 * loaded with the entry and for one loaded while drawing). `cache: 'reload'`
 * replaces the cached copy.
 *
 * Only a module that the build vouches for is requested: a file under this
 * app's own vendor/mermaid/ that has a hash in the import map. The error
 * message selects among those URLs and is never requested itself. Each module
 * is requested again at most once per page.
 */

// Firefox's wording, which names the broken module. Chromium names the module
// that imports it, so this does not recover a cached cut-off copy there.
const LOAD_FAILURE = /^error loading dynamically imported module: (\S+)/;
const TIMEOUT_MS = 10_000;

const refetched = new Set<string>();

// Test seam, like the loader's.
export function __resetModuleRefetchForTests(): void {
  refetched.clear();
}

function trustedModules(): string[] {
  const vendor = new URL('vendor/mermaid/', document.baseURI);
  if (vendor.origin !== window.location.origin) return [];
  return [...document.querySelectorAll('script[type="importmap"]')].flatMap((script) => {
    try {
      const { integrity = {} } = JSON.parse(script.textContent ?? '');
      return Object.keys(integrity)
        .map((key) => new URL(key, document.baseURI).href)
        .filter((url) => url.startsWith(vendor.href));
    } catch {
      return [];
    }
  });
}

/** True when the module named by `error` was downloaded again, so another attempt can work. */
export async function refetchFailedModule(error: unknown): Promise<boolean> {
  const named = LOAD_FAILURE.exec(error instanceof Error ? error.message : '')?.[1];
  if (!named) return false;
  const url = trustedModules().find((trusted) => trusted === named);
  if (!url || refetched.has(url)) return false;
  refetched.add(url);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { cache: 'reload', redirect: 'error', signal: abort.signal });
    // The cache entry is written only once the body has been read.
    await response.arrayBuffer();
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
