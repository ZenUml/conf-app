/**
 * What to print when a wait times out, so a failed scheduled run can be
 * explained from its log. Screenshots and reports are sealed; the log is not.
 *
 * The repository and its run logs are public. Print only: resource type, a
 * redacted path (no host, no query), status code, fixed state names, booleans
 * and counts. Never page or diagram content, full URLs or headers.
 */
import type { FrameLocator, Page, Request } from '@playwright/test';

const MAX_ENTRIES = 25;
const PROBE_TIMEOUT_MS = 5_000;

/** Path words that say which kind of endpoint it is and name nobody. */
const SAFE_SEGMENTS = new Set([
  'wiki', 'rest', 'api', 'v1', 'v2', 'cgraphql', 'gateway', 'graphql', 'forge',
  'pages', 'content', 'custom-content', 'spaces', 'edit-v2', 'assets', 'vendor',
]);

/**
 * Host and query are dropped. A file of our own bundle keeps its name from
 * `assets/` or `vendor/` on; every other segment outside SAFE_SEGMENTS becomes
 * `*`, because Confluence paths carry space keys, page titles and account ids.
 */
export function redactPath(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return '(unparsable)';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return `(${parsed.protocol.replace(':', '')})`;
  const asset = /\/((?:assets|vendor)\/(?:[\w.-]+\/)*[\w.-]+\.(?:m?js|css|wasm))$/.exec(parsed.pathname);
  if (asset) return `…/${asset[1]}`;
  return parsed.pathname
    .split('/')
    .map((segment) => (segment === '' || SAFE_SEGMENTS.has(segment) ? segment : '*'))
    .join('/');
}

/** Chromium's `net::ERR_…` names are a fixed set; any other text is dropped. */
export function failureCode(errorText: string | undefined): string {
  return /^net::ERR_[A-Z0-9_]+$/.exec(errorText ?? '')?.[0] ?? 'failed';
}

export interface RequestEntry {
  type: string;
  path: string;
  status: number | string;
}

/**
 * Records, from now on, requests of the page and its frames that failed or
 * answered 400 and above, and the scripts and styles still unanswered.
 */
export function watchRequests(page: Page): () => { failed: RequestEntry[]; pending: RequestEntry[] } {
  const failed: RequestEntry[] = [];
  const pending = new Set<Request>();
  const entry = (request: Request, status: number | string): RequestEntry => ({
    type: request.resourceType(),
    path: redactPath(request.url()),
    status,
  });
  const add = (item: RequestEntry) => {
    failed.push(item);
    // Keep the newest; our own bundle files are never pushed out by page noise.
    if (failed.length > MAX_ENTRIES) {
      const noise = failed.findIndex((e) => !e.path.startsWith('…/'));
      failed.splice(noise < 0 ? 0 : noise, 1);
    }
  };
  page.on('request', (request) => {
    if (['script', 'stylesheet'].includes(request.resourceType())) pending.add(request);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) add(entry(response.request(), response.status()));
  });
  page.on('requestfinished', (request) => pending.delete(request));
  page.on('requestfailed', (request) => {
    pending.delete(request);
    add(entry(request, failureCode(request.failure()?.errorText)));
  });
  return () => ({
    failed: [...failed],
    pending: [...pending].slice(-MAX_ENTRIES).map((request) => entry(request, 'pending')),
  });
}

/** State of the Mermaid editor preview: flags and counts only. */
export async function mermaidPreviewState(frame: FrameLocator): Promise<object> {
  try {
    return await frame.locator(':root').evaluate((root) => {
      const doc = root.ownerDocument;
      const count = (selector: string) => doc.querySelectorAll(selector).length;
      const kind = doc.querySelector('.diagram-viewport-content svg')?.getAttribute('aria-roledescription');
      const resources = performance.getEntriesByType('resource') as Array<PerformanceResourceTiming & { responseStatus?: number }>;
      // A load that failed still leaves an entry: status 0 or >= 400.
      const loaded = (pattern: RegExp) => {
        const hits = resources.filter((r) => pattern.test(r.name));
        return hits.length ? hits.map((r) => r.responseStatus ?? 'unknown') : 'no entry';
      };
      return {
        svg: kind === undefined ? 'none' : ['sequence', 'flowchart-v2', 'error'].includes(kind ?? '') ? kind : 'other',
        actorLabels: count('.diagram-viewport-content svg text.actor'),
        messageLabels: count('.diagram-viewport-content svg text.messageText'),
        flowchartNodes: count('.diagram-viewport-content svg g.node'),
        codeLines: count('.cm-line'),
        editable: count('.mie-enabled'),
        cursor: count('.mie-cursor'),
        editLayer: count('div.mie-layer'),
        // The browser keeps 250 entries by default; a full list can miss a chunk.
        resourceListFull: resources.length >= 250,
        chunks: {
          mermaid: loaded(/\/vendor\/mermaid\/mermaid\.esm/),
          inlineEdit: loaded(/\/mermaidInlineEdit-/),
          sequenceSourceMap: loaded(/\/sourcemap-/),
          flowchartSourceMap: loaded(/\/(?:flowchartApi|getFlowchartSourceMap)-/),
        },
      };
    }, undefined, { timeout: PROBE_TIMEOUT_MS });
  } catch {
    return { editorFrame: 'unreachable' };
  }
}

/** What the page shows when the published title never appeared. */
export async function publishState(page: Page): Promise<object> {
  const count = async (selector: string) => page.locator(selector).count().catch(() => -1);
  const path = (() => {
    try {
      return new URL(page.url()).pathname;
    } catch {
      return '';
    }
  })();
  return {
    url: /\/edit(?:-v2)?\//.test(path) ? 'editor' : /\/pages\/\d+/.test(path) ? 'page view' : 'other',
    title: await count('#title-text'),
    publishToolbarButton: await count('button:has-text("Publish...")'),
    publishDialog: await count('[role="dialog"]:has-text("Publish page")'),
    dialogs: await count('[role="dialog"]'),
    alerts: await count('[role="alert"]'),
    spinners: await count('[data-testid*="spinner"]'),
    iframes: await count('iframe'),
  };
}

/**
 * Runs `wait`; when it throws, prints `[diag] <label> {…}` and rethrows the
 * original error. A diagnostic that fails must not replace that error.
 */
export async function withDiagnostics<T>(
  label: string,
  wait: () => Promise<T>,
  collect: () => Promise<object>,
): Promise<T> {
  try {
    return await wait();
  } catch (error) {
    try {
      console.log(`[diag] ${label} ${JSON.stringify(await collect())}`);
    } catch {
      console.log(`[diag] ${label} unavailable`);
    }
    throw error;
  }
}
