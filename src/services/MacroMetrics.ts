import { DiagramType } from "@/model/Diagram/Diagram";
import { getDiagramConfig } from "@/model/Diagram/DiagramTypeConfig";
import globals from "@/model/globals";
import { trackEvent, addonKey, serializeError } from "@/utils/window";
import ApWrapper2 from "@/model/ApWrapper2";
import { getClientDomain } from "@/utils/ContextParameters/ContextParameters";
import { callRemote } from "@/utils/requestUtil";
import { isSamplePageDiagramRaw } from "@/utils/samplePageContent";
import { MACROS_LIMIT } from "@/utils/paywall/macrosLimit";

// The banner already loads the collector. Share its sample predicate with the
// lazy welcome check without preloading a separate sample chunk on every page.
export { isSamplePageDiagramRaw };

export interface IMacroMetrics {
  space: string;
  total: number;
  sequence: number;
  graph: number;
  openapi: number;
  mermaid: number;
  plantuml: number;
  // Lite ships the AsyncAPI macro (ADR-0005 Option A). Its own bucket keeps
  // these out of `unknown`, which is the corrupt-content signal.
  asyncapi: number;
  markdown: number;
  unknown: number;
  isLite: boolean;
  lastUpdated?: string;
  // Where this count was read from: 'kv' = KV cache hit (may be stale-low),
  // 'collect' = fresh space enumeration. Consumed by the paywall gate's
  // `macro_count_source` telemetry (#302). Absent on the mock/localStorage path.
  source?: 'kv' | 'collect';
}

interface ContentResult {
  pageId?: string | number;
  body?: {
    raw?: {
      value?: string;
    };
  };
}

interface MacroMetricsQueryResult {
  mode: 'legacy' | 'snapshot';
  metrics: IMacroMetrics | null;
}

// Diagram types that own a metric bucket but deliberately have no
// DiagramTypeConfig entry. AsyncAPI renders through the Studio iframe /
// @asyncapi/react-component, not the storeUpdateAction plumbing
// DiagramTypeConfig describes, so giving it a full config would hand it
// capabilities (agent-link writes, the diagram portal, the template gallery)
// that have never been validated for it. It still needs to be counted.
// Typed to `keyof IMacroMetrics`, not `string`: a mistyped field name would
// otherwise compile, and `(stats[field] as number)++` on a key that isn't there
// is `undefined++` → NaN — a silently wrong count, which is the exact defect
// class this bucket exists to prevent.
const EXTRA_METRIC_FIELDS: Partial<Record<DiagramType, keyof IMacroMetrics>> = {
  [DiagramType.AsyncApi]: 'asyncapi',
};

/**
 * Set once this document fires `pagehide`: the reader is leaving (top-level or iframe
 * navigation). Checked in headless Chromium: `pagehide` fires first, then every fetch
 * still in flight rejects with `TypeError: Failed to fetch`.
 */
let pageLeaving = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { pageLeaving = true; });
  // A page restored from the back/forward cache is open again.
  window.addEventListener('pageshow', () => { pageLeaving = false; });
}

/** Test seam: forget an earlier `pagehide`. */
export function __resetPageLeavingForTests(): void {
  pageLeaving = false;
}

/**
 * A failure that says the macro iframe went away under a background request, not that
 * the product failed. The Forge bridge rejects with ConnectionClosedError (sometimes a
 * plain `{ code: 'CONNECTION_CLOSED' }` object) once the host has destroyed the iframe,
 * which happens when the reader moves to another page while the metrics refresh is in
 * flight (#1135); a fetch aborted after `pagehide` is the same case (#1136). Kept as a
 * `warning`, so it stays countable but is not an error event.
 */
export function isTeardownFailure(e: unknown): boolean {
  const failure = e as { name?: unknown; code?: unknown } | null;
  if (failure?.name === 'ConnectionClosedError' || failure?.code === 'CONNECTION_CLOSED') return true;
  // #1136: the browser aborts a fetch in flight when the page is left. Only after
  // `pagehide`: the same TypeError on a page that is still open is a real network failure.
  return pageLeaving && e instanceof TypeError && FETCH_ABORT_MESSAGE.test(e.message);
}

/** Chromium, Safari and Firefox wording of a fetch that never got a response. */
const FETCH_ABORT_MESSAGE = /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?)$/;

/**
 * True in a build made with VITE_METRICS_CACHE_DISABLED=true: the PR dev
 * environments (pr-dev-environment.yml). They are Forge DEVELOPMENT
 * environments that call the staging backend, whose metrics-cache accepts only
 * STAGING and answers 403 "Forge environment does not match this backend".
 * Such a build skips the KV cache and counts from Confluence every time.
 * Read at call time, not import time, so tests can stub it.
 */
function metricsCacheDisabled(): boolean {
  return import.meta.env.VITE_METRICS_CACHE_DISABLED === 'true';
}

export class MacroMetrics {
  constructor(
    private readonly apWrapper: ApWrapper2 = globals.apWrapper,
    private readonly eventTracker = trackEvent
  ) {}

  // Report Macro Metrics for the Current Space.
  async reportMacroMetrics(): Promise<void> {
    try {
      const currentSpace = await this.apWrapper.getCurrentSpace();
      const space = currentSpace.key;
      const domain = getClientDomain();

      // Snapshot-managed Lite installations have one authoritative backend
      // writer. The save path only performs this lightweight mode check and
      // never enumerates the space or races the scheduled whole-object commit.
      const cached = await this.readFromKV(domain, space);
      if (cached?.mode === 'snapshot') {
        console.debug('[metrics:report] snapshot-managed', { space });
        return;
      }

      // Always collect fresh metrics on save
      const metrics = await this.collectMetrics(space, currentSpace.id);

      if (metrics) {
        // Write to KV for shared cache
        await this.writeToKV(domain, space, metrics);

        // Report to analytics
        console.debug('[metrics:report] success', { space: metrics.space, total: metrics.total });
        this.eventTracker(`${JSON.stringify(metrics)}`, 'report_macro_metrics', 'info');
      }
    } catch (e) {
      console.warn('[metrics:report] failed', { error: (e as Error).message });
      this.trackError(e);
    }
  }

  // Get Macro Metrics for the Current Space.
  async getMacroMetrics(): Promise<IMacroMetrics | undefined> {
    try {
      const currentSpace = await this.apWrapper.getCurrentSpace();
      const space = currentSpace.key;
      const domain = getClientDomain();

      // Read from KV cache. Metrics present, whether snapshot-managed or
      // legacy-collected, is always a hit; only an EMPTY snapshot record is
      // a miss that must not fall through to a fresh space enumeration.
      const cached = await this.readFromKV(domain, space);
      if (cached?.metrics) {
        console.debug('[metrics:kv:read] hit', { domain, space });
        return { ...cached.metrics, source: 'kv' };
      }
      if (cached?.mode === 'snapshot') {
        console.warn('[metrics:kv:read] snapshot miss', { domain, space });
        return undefined;
      }

      // KV miss, collect fresh metrics. This feeds the awaited paywall gate, so
      // bound the count at the paywall limit — see collectMetrics.
      console.debug('[metrics:kv:read] miss', { domain, space });
      const metrics = await this.collectMetrics(space, currentSpace.id, MACROS_LIMIT);
      if (metrics) {
        // A count that reached the ceiling is partial: do not cache it.
        if (metrics.total <= MACROS_LIMIT) await this.writeToKV(domain, space, metrics);
        return { ...metrics, source: 'collect' };
      }
      return metrics;
    } catch (e) {
      console.warn('[metrics:kv:read] failed', { error: (e as Error).message });
      this.trackError(e);
      return undefined;
    }
  }

  private async collectMetrics(space: string, spaceId?: string, ceiling?: number): Promise<IMacroMetrics | undefined> {
    const stats = this.createInitialStats();

    const consumer = (data: { results?: ContentResult[] }) => {
      if (!data?.results?.length) return;

      // Diagrams created by the install sample page do not count (same rule as
      // the daily snapshot).
      const counted = data.results.filter((content) => !isSamplePageDiagramRaw(content.body?.raw?.value, content.pageId));
      stats.total += counted.length;
      counted.forEach((content) => this.processContentResult(stats, content));
    };

    // Errors here propagate to the caller (reportMacroMetrics / getMacroMetrics),
    // which already catches and fires the same trackError('report_macro_metrics')
    // event — a local catch here would only duplicate that single error event.
    // A context with only a space key resolves the numeric id (#1249).
    const resolvedSpaceId = spaceId || await this.resolveSpaceId(space);
    if (!resolvedSpaceId) {
      console.warn('[metrics:collect] space id not resolved', { space });
      return undefined;
    }

    // Count from the V2 space custom-content endpoint, per content type.
    // With `ceiling` (gate path) stop once the total passes it (the banner shows above it); the save
    // path passes none and counts fully.
    for (const type of this.apWrapper.getMacroContentTypes()) {
      const url = `/api/v2/spaces/${resolvedSpaceId}/custom-content?type=${encodeURIComponent(type)}&body-format=raw&limit=250`;
      if (ceiling != null) {
        await this.apWrapper.requestPaginatedDataUntil(url, consumer, () => stats.total > ceiling);
        if (stats.total > ceiling) break;
      } else {
        await this.apWrapper.requestAllPaginatedData(url, consumer);
      }
    }

    console.debug('[metrics:collect] success', { space, total: stats.total });
    return {
      space,
      ...stats,
      isLite: this.apWrapper.isLite()
    };
  }

  private createInitialStats(): Omit<IMacroMetrics, 'space' | 'isLite' | 'lastUpdated'> {
    return {
      total: 0,
      sequence: 0,
      graph: 0,
      openapi: 0,
      mermaid: 0,
      plantuml: 0,
      asyncapi: 0,
      markdown: 0,
      unknown: 0
    };
  }

  private processContentResult(stats: Partial<IMacroMetrics>, content: ContentResult): void {
    try {
      const rawValue = content.body?.raw?.value;
      if (!rawValue) {
        stats.unknown!++;
        return;
      }

      const parsedContent = JSON.parse(rawValue);
      if (!parsedContent) {
        stats.unknown!++;
        return;
      }

      this.updateDiagramStats(stats, parsedContent.diagramType);
    } catch (e) {
      stats.unknown!++;
      this.trackError(e);
    }
  }

  private updateDiagramStats(stats: Partial<IMacroMetrics>, diagramType: DiagramType): void {
    const field = (getDiagramConfig(diagramType)?.metricField as keyof IMacroMetrics | undefined)
      ?? EXTRA_METRIC_FIELDS[diagramType];
    // A type without a bucket must land in `unknown`, never NaN: the backend
    // rejects payloads whose buckets do not sum to total.
    if (field && Object.prototype.hasOwnProperty.call(stats, field) && typeof stats[field] === 'number') {
      (stats[field] as number)++;
    } else {
      stats.unknown!++;
    }
  }

  private async resolveSpaceId(space: string): Promise<string | undefined> {
    const data = await this.apWrapper.request(`/api/v2/spaces?keys=${encodeURIComponent(space)}&limit=1`);
    const id = data?.results?.[0]?.id;
    return id == null ? undefined : String(id);
  }

  private async readFromKV(domain: string, space: string): Promise<MacroMetricsQueryResult | null> {
    if (metricsCacheDisabled()) return null;
    try {
      const response = await callRemote(
        `/metrics-cache/query?contract=2&domain=${encodeURIComponent(domain)}&space=${encodeURIComponent(space)}&addonKey=${encodeURIComponent(addonKey())}`,
        'GET'
      );
      if (
        response
        && (response.mode === 'legacy' || response.mode === 'snapshot')
        && Object.prototype.hasOwnProperty.call(response, 'metrics')
      ) {
        return response as MacroMetricsQueryResult;
      }
      // Anything that is not the contract=2 envelope is a miss.
      return null;
    } catch (e) {
      console.warn('[metrics:kv:read] failed', { error: (e as Error).message });
      return null;
    }
  }

  private async writeToKV(domain: string, space: string, metrics: IMacroMetrics): Promise<void> {
    if (metricsCacheDisabled()) return;
    try {
      await callRemote(
        `/metrics-cache/update?addonKey=${encodeURIComponent(addonKey())}`,
        'POST',
        { domain, space, metrics }
      );
    } catch (e) {
      // Surface write failures — a silently-swallowed failure left stale-low
      // counts cached with no signal, producing phantom sub-threshold readings.
      console.warn('[metrics:kv:write] failed', { error: (e as Error).message });
      this.trackError(e);
    }
  }

  private trackError(e: unknown): void {
    // JSON.stringify(new Error('x')) is '{}': message and stack are not enumerable, so the cause was lost.
    const label = e instanceof Error ? `${e.name}: ${e.message}` : serializeError(e);
    this.eventTracker(label, 'report_macro_metrics', isTeardownFailure(e) ? 'warning' : 'error');
  }
}

// Factory function for creating instances
export const createMacroMetrics = () => new MacroMetrics();

// Maintain backward compatibility with existing code
export default createMacroMetrics();
