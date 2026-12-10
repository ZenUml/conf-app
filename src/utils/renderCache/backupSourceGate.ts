/**
 * Which rendered source the sequence-family viewer may write as the backup PNG.
 *
 * The view-time backup (forgeIndex `diagramLoaded` -> createAttachmentIfContentChanged)
 * writes whatever the viewer rendered. On a content-SWR cache hit
 * (contentCacheStore.ts) that is the CACHED doc, which can be older than
 * Confluence: the cache is per browser, and the macro editor modal primes it
 * with the pre-edit doc when it opens and does not refresh it on save. So the
 * inline preview that reloads behind the modal after Publish rendered the old
 * diagram and overwrote the PNG the save had just written (reproduced on
 * full-stg, 2026-12-10), and a viewer whose cache predates another user's save
 * overwrote that user's PNG the same way.
 *
 * Confluence is the system of record: on a cache-hit page load the backup waits
 * for the background revalidate and writes only a source equal to the fetched
 * doc. A changed doc re-mounts and its own `diagramLoaded` carries the fresh
 * source; an unchanged doc lets the cached render's backup through (the #212
 * view-time backfill). Page loads that fetched before mounting are unaffected.
 *
 * Graph, OpenAPI and embed viewers (viewerBootstrap.ts) already back up only
 * from the revalidate's fetched doc, so they do not use this gate.
 */

/** Resolves to the fetched doc's rendered source; undefined when the fetch failed. */
let confirmedSource: Promise<string | undefined> | null = null;

/**
 * Call before mounting a cache-hit render. Returns the function the
 * revalidate calls with the fetched doc's source (undefined if it could not fetch).
 */
export function holdBackupForCachedRender(): (fetchedSource: string | undefined) => void {
  let confirm!: (fetchedSource: string | undefined) => void;
  confirmedSource = new Promise<string | undefined>((resolve) => { confirm = resolve; });
  return confirm;
}

/** True when `renderedSource` may be written as this macro's backup PNG. */
export async function isBackupSourceConfirmed(renderedSource: string): Promise<boolean> {
  if (!confirmedSource) return true;
  return (await confirmedSource) === renderedSource;
}

export function _resetForTesting(): void {
  confirmedSource = null;
}
