import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MacroMetrics, IMacroMetrics, __resetPageLeavingForTests } from './MacroMetrics';
import { DiagramType } from '@/model/Diagram/Diagram';
import { callRemote } from '@/utils/requestUtil';
import { assertCounts } from '../../functions/metrics-cache/snapshot/common';

// Mock getClientDomain
vi.mock('@/utils/ContextParameters/ContextParameters', () => ({
  getClientDomain: vi.fn(() => 'test-domain')
}));

// Mock callRemote
vi.mock('@/utils/requestUtil', () => ({
  callRemote: vi.fn()
}));

vi.mock('@/utils/window', async (importOriginal) => ({
  serializeError: (await importOriginal<typeof import('@/utils/window')>()).serializeError,
  trackEvent: vi.fn(),
  addonKey: vi.fn(() => 'com.zenuml.confluence-addon-lite')
}));

vi.mock('@/model/globals/forgeGlobal', () => ({
  default: {
    isForge: false,
  },
}));

describe('MacroMetrics', () => {
  const mockSpace = 'TEST-SPACE';
  const mockDomain = 'test-domain';

  // Mock dependencies
  const mockApWrapper = {
    getCurrentSpace: vi.fn(),
    buildTypesClauseFilter: vi.fn(),
    requestAllPaginatedData: vi.fn(),
    requestPaginatedDataUntil: vi.fn(),
    // GET /api/v2/spaces?keys=<key> resolves the numeric space id (#1249).
    request: vi.fn(),
    getMacroContentTypes: vi.fn(),
    isLite: vi.fn()
  };

  const mockEventTracker = vi.fn();
  let macroMetrics: MacroMetrics;

  beforeEach(() => {
    vi.clearAllMocks();
    __resetPageLeavingForTests();
    // Create new instance with mocked dependencies
    // @ts-ignore - partial mock implementation
    macroMetrics = new MacroMetrics(mockApWrapper, mockEventTracker);

    // Default mock implementations
    mockApWrapper.getCurrentSpace.mockResolvedValue({ key: mockSpace });
    mockApWrapper.buildTypesClauseFilter.mockReturnValue('type=page');
    mockApWrapper.request.mockResolvedValue({ results: [{ id: 'space-1', key: mockSpace }] });
    (mockApWrapper as any).getMacroContentTypes = vi.fn().mockReturnValue(['T-seq']);
    // The gate path pages with a stop condition; by default it behaves like
    // requestAllPaginatedData so one mock drives both paths. Re-set each test:
    // clearAllMocks keeps an implementation a previous test installed.
    mockApWrapper.requestPaginatedDataUntil.mockImplementation((url: string, consumer: (d: any) => void) =>
      mockApWrapper.requestAllPaginatedData(url, consumer));
    mockApWrapper.isLite.mockReturnValue(false);
  });

  describe('getMacroMetrics', () => {
    describe('caching behavior', () => {
      it('should return cached metrics from KV if available', async () => {
        const cachedMetrics: IMacroMetrics = {
          space: mockSpace,
          total: 5,
          sequence: 2,
          graph: 1,
          openapi: 1,
          mermaid: 1,
          plantuml: 0,
          asyncapi: 0,
          markdown: 0,
          unknown: 0,
          isLite: false,
          lastUpdated: new Date().toISOString()
        };

        (callRemote as any).mockResolvedValueOnce({ mode: 'legacy', metrics: cachedMetrics });

        const result = await macroMetrics.getMacroMetrics();

        // getMacroMetrics tags KV hits with source:'kv' for the paywall gate's
        // macro_count_source telemetry (#302).
        expect(result).toEqual({ ...cachedMetrics, source: 'kv' });
        expect(callRemote).toHaveBeenCalledWith(
          `/metrics-cache/query?contract=2&domain=${mockDomain}&space=${mockSpace}&addonKey=com.zenuml.confluence-addon-lite`,
          'GET'
        );
        expect(mockApWrapper.requestAllPaginatedData).not.toHaveBeenCalled();
      });

      // #1248: the backend has answered contract=2 with the envelope since
      // 2026-07-18; a bare object is no longer read as a cache hit.
      it('treats a non-envelope 200 body as a miss and collects', async () => {
        (callRemote as any).mockResolvedValueOnce({ space: mockSpace, total: 5 });
        mockApWrapper.requestAllPaginatedData.mockImplementation((url, consumer) => {
          consumer({ results: [] });
          return Promise.resolve({});
        });

        const result = await macroMetrics.getMacroMetrics();

        expect(result?.source).not.toBe('kv');
        expect(mockApWrapper.requestAllPaginatedData).toHaveBeenCalled();
      });

      it('should collect new metrics if KV returns null', async () => {
        (callRemote as any).mockResolvedValueOnce(null);
        mockApWrapper.requestAllPaginatedData.mockImplementation((url, consumer) => {
          consumer({ results: [] });
          return Promise.resolve({});
        });

        await macroMetrics.getMacroMetrics();

        expect(mockApWrapper.requestAllPaginatedData).toHaveBeenCalled();
      });

      it('does not collect when a snapshot-managed space is absent from KV', async () => {
        (callRemote as any).mockResolvedValueOnce({ mode: 'snapshot', metrics: null });

        const result = await macroMetrics.getMacroMetrics();

        expect(result).toBeUndefined();
        expect(mockApWrapper.requestAllPaginatedData).not.toHaveBeenCalled();
        expect(mockApWrapper.requestPaginatedDataUntil).not.toHaveBeenCalled();
      });

      it('should collect new metrics if KV read fails', async () => {
        (callRemote as any).mockRejectedValueOnce(new Error('Network error'));
        mockApWrapper.requestAllPaginatedData.mockImplementation((url, consumer) => {
          consumer({ results: [] });
          return Promise.resolve({});
        });

        await macroMetrics.getMacroMetrics();

        expect(mockApWrapper.requestAllPaginatedData).toHaveBeenCalled();
      });
    });

    describe('content counting', () => {
      it('should correctly count different diagram types', async () => {
        // Mock KV miss to force new collection
        (callRemote as any).mockResolvedValueOnce(null);

        const mockResults = {
          results: [
            { body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Sequence }) } } },
            { body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Sequence }) } } },
            { body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Graph }) } } },
            { body: { raw: { value: JSON.stringify({ diagramType: DiagramType.OpenApi }) } } },
            { body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Mermaid }) } } },
            // Lite ships the AsyncAPI macro under the shared
            // zenuml-content-sequence type (ADR-0005 Option A) — it must land
            // in its own bucket, not in `unknown` alongside corrupt bodies.
            { body: { raw: { value: JSON.stringify({ diagramType: DiagramType.AsyncApi }) } } },
            { body: { raw: { value: JSON.stringify({ diagramType: 'Unknown' }) } } }
          ]
        };

        mockApWrapper.requestAllPaginatedData.mockImplementation((url, consumer) => {
          consumer(mockResults);
          return Promise.resolve({});
        });

        const result = await macroMetrics.getMacroMetrics();

        expect(result).toEqual({
          space: mockSpace,
          total: 7,
          sequence: 2,
          graph: 1,
          openapi: 1,
          mermaid: 1,
          plantuml: 0,
          asyncapi: 1,
          markdown: 0,
          unknown: 1,
          isLite: false,
          source: 'collect'
        });
      });

      // Error radar 2026-11-16: `HTTP 400: {"error":"Macro count invariant failed"}`
      // on POST /metrics-cache/update, 9 tenants. The backend requires
      // total === sum of buckets (assertCounts).
      it('does not count the sample macros on their sample page, but counts copies and the user\'s own diagrams', async () => {
        (callRemote as any).mockResolvedValueOnce(null);
        const body = (b: Record<string, unknown>) => ({ raw: { value: JSON.stringify(b) } });
        const sampleMacro = { pageId: '900', body: body({ diagramType: DiagramType.Sequence, samplePageId: '900' }) };
        mockApWrapper.requestAllPaginatedData.mockImplementation((url: string, consumer: Function) => {
          consumer({ results: [
            sampleMacro, sampleMacro, sampleMacro, sampleMacro,
            { pageId: '901', body: body({ diagramType: DiagramType.Sequence, samplePageId: '900' }) },
            { pageId: '900', body: body({ diagramType: DiagramType.Mermaid }) },
            { pageId: '42', body: body({ diagramType: DiagramType.Graph }) },
          ] });
          return Promise.resolve({});
        });

        const result = await macroMetrics.getMacroMetrics();

        expect(result).toMatchObject({ total: 3, sequence: 1, mermaid: 1, graph: 1, unknown: 0 });
      });

      it('sends counts that pass the backend invariant when a space has a Markdown diagram', async () => {
        (callRemote as any).mockResolvedValueOnce(null);

        const mockResults = {
          results: [
            { body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Sequence }) } } },
            { body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Markdown }) } } },
          ]
        };
        mockApWrapper.requestAllPaginatedData.mockImplementation((url, consumer) => {
          consumer(mockResults);
          return Promise.resolve({});
        });

        await macroMetrics.getMacroMetrics();

        const updateCall = (callRemote as any).mock.calls.find(
          ([url]: [string]) => url.startsWith('/metrics-cache/update')
        );
        expect(updateCall).toBeDefined();
        // The wire format: what the backend receives after JSON serialisation.
        const sent = JSON.parse(JSON.stringify(updateCall[2])).metrics;

        expect(sent.total).toBe(2);
        expect(() => assertCounts(sent)).not.toThrow();
      });

      it('should handle empty results', async () => {
        // Mock KV miss to force new collection
        (callRemote as any).mockResolvedValueOnce(null);

        mockApWrapper.requestAllPaginatedData.mockImplementation((url, consumer) => {
          consumer({ results: [] });
          return Promise.resolve({});
        });

        const result = await macroMetrics.getMacroMetrics();

        expect(result).toEqual({
          space: mockSpace,
          total: 0,
          sequence: 0,
          graph: 0,
          openapi: 0,
          mermaid: 0,
          plantuml: 0,
          asyncapi: 0,
          markdown: 0,
          unknown: 0,
          isLite: false,
          source: 'collect'
        });
      });
    });

    describe('error handling', () => {
      it('should handle invalid JSON in content', async () => {
        // Mock KV miss to force new collection
        (callRemote as any).mockResolvedValueOnce(null);

        const mockResults = {
          results: [
            { body: { raw: { value: 'invalid json' } } }
          ]
        };

        mockApWrapper.requestAllPaginatedData.mockImplementation((url, consumer) => {
          consumer(mockResults);
          return Promise.resolve({});
        });

        const result = await macroMetrics.getMacroMetrics();

        expect(result?.unknown).toBe(1);
        expect(mockEventTracker).toHaveBeenCalledWith(
          expect.any(String),
          'report_macro_metrics',
          'error'
        );
      });

      it('should handle missing content values', async () => {
        // Mock KV miss to force new collection
        (callRemote as any).mockResolvedValueOnce(null);

        const mockResults = {
          results: [
            { body: {} },  // missing raw
            { body: { raw: {} } },  // missing value
            {}  // missing body
          ]
        };

        mockApWrapper.requestAllPaginatedData.mockImplementation((url, consumer) => {
          consumer(mockResults);
          return Promise.resolve({});
        });

        const result = await macroMetrics.getMacroMetrics();

        expect(result?.unknown).toBe(3);
        expect(result?.total).toBe(3);
      });
    });
  });

  // PR dev environments (pr-dev-environment.yml) are Forge DEVELOPMENT
  // environments that call the STAGING backend, whose metrics-cache answers
  // 403 "Forge environment does not match this backend". Their build sets
  // VITE_METRICS_CACHE_DISABLED so the KV cache is not called at all; the
  // count is still collected from Confluence, so the paywall gate keeps working.
  describe('build with the metrics cache disabled', () => {
    beforeEach(() => {
      vi.stubEnv('VITE_METRICS_CACHE_DISABLED', 'true');
      mockApWrapper.requestAllPaginatedData.mockImplementation((url, consumer) => {
        consumer({ results: [{ body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Sequence }) } } }] });
        return Promise.resolve({});
      });
    });
    afterEach(() => { vi.unstubAllEnvs(); });

    it('getMacroMetrics counts from Confluence and never calls metrics-cache', async () => {
      const metrics = await macroMetrics.getMacroMetrics();

      expect(callRemote).not.toHaveBeenCalled();
      expect(metrics).toMatchObject({ space: mockSpace, total: 1, sequence: 1, source: 'collect' });
      expect(mockEventTracker).not.toHaveBeenCalledWith(expect.anything(), 'report_macro_metrics', 'error');
    });

    it('reportMacroMetrics collects without calling metrics-cache and sends no error', async () => {
      await macroMetrics.reportMacroMetrics();

      expect(callRemote).not.toHaveBeenCalled();
      expect(mockApWrapper.requestAllPaginatedData).toHaveBeenCalled();
      expect(mockEventTracker).not.toHaveBeenCalledWith(expect.anything(), 'report_macro_metrics', 'error');
    });

    it('any other value keeps the cache on', async () => {
      vi.stubEnv('VITE_METRICS_CACHE_DISABLED', 'false');
      (callRemote as any).mockResolvedValueOnce(null);

      await macroMetrics.getMacroMetrics();

      expect(callRemote).toHaveBeenCalledWith(expect.stringContaining('/metrics-cache/query'), 'GET');
    });
  });

  describe('reportMacroMetrics', () => {
    it('does not enumerate or write in snapshot-managed mode', async () => {
      (callRemote as any).mockResolvedValueOnce({ mode: 'snapshot', metrics: null });

      await macroMetrics.reportMacroMetrics();

      expect(mockApWrapper.requestAllPaginatedData).not.toHaveBeenCalled();
      expect(mockApWrapper.requestPaginatedDataUntil).not.toHaveBeenCalled();
      expect(callRemote).toHaveBeenCalledTimes(1);
    });

    it('should collect metrics in Forge mode', async () => {
      const forgeGlobal = await import('@/model/globals/forgeGlobal');
      (forgeGlobal.default as any).isForge = true;

      mockApWrapper.requestAllPaginatedData.mockImplementation((url, consumer) => {
        consumer({ results: [] });
        return Promise.resolve({});
      });
      (callRemote as any).mockResolvedValueOnce({ success: true });

      await macroMetrics.reportMacroMetrics();

      expect(mockApWrapper.requestAllPaginatedData).toHaveBeenCalled();

      (forgeGlobal.default as any).isForge = false;
    });

    it('should collect fresh metrics, write to KV, and track event', async () => {
      mockApWrapper.requestAllPaginatedData.mockImplementation((url, consumer) => {
        consumer({
          results: [
            { body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Sequence }) } } },
            { body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Graph }) } } }
          ]
        });
        return Promise.resolve({});
      });

      (callRemote as any).mockResolvedValueOnce({ success: true });

      await macroMetrics.reportMacroMetrics();

      // Should collect fresh metrics
      expect(mockApWrapper.requestAllPaginatedData).toHaveBeenCalled();

      // Should write to KV
      expect(callRemote).toHaveBeenCalledWith(
        '/metrics-cache/update?addonKey=com.zenuml.confluence-addon-lite',
        'POST',
        expect.objectContaining({
          domain: mockDomain,
          space: mockSpace,
          metrics: expect.objectContaining({
            total: 2,
            sequence: 1,
            graph: 1
          })
        })
      );

      // Should track event
      expect(mockEventTracker).toHaveBeenCalledWith(
        expect.stringContaining(mockSpace),
        'report_macro_metrics',
        'info'
      );
    });

    it('should handle errors during reporting', async () => {
      const error = new Error('Test error');
      mockApWrapper.getCurrentSpace.mockRejectedValue(error);

      await macroMetrics.reportMacroMetrics();

      // JSON.stringify(new Error('Test error')) is '{}': the cause was lost (issues #1132, #1136).
      expect(mockEventTracker).toHaveBeenCalledWith(
        'Error: Test error',
        'report_macro_metrics',
        'error'
      );
    });

    it('keeps the fields of a non-Error rejection', async () => {
      mockApWrapper.getCurrentSpace.mockRejectedValue({ code: 'SOME_CODE', name: 'SomeError' });

      await macroMetrics.reportMacroMetrics();

      expect(mockEventTracker).toHaveBeenCalledWith(
        '{"code":"SOME_CODE","name":"SomeError"}',
        'report_macro_metrics',
        'error'
      );
    });

    // #1135: the Forge bridge rejects with ConnectionClosedError when the macro
    // iframe is torn down (the reader moved to another page) while this
    // background refresh is in flight. Mixpanel 2026-12-02..08: 0 of 77 such
    // errors were followed by activity on the same page; 49 by another page
    // within 30 s. Not a product failure, so not an error event.
    it.each([
      ['an Error named ConnectionClosedError', Object.assign(new Error('Cannot send on a destroyed connection'), { name: 'ConnectionClosedError' }), 'ConnectionClosedError: Cannot send on a destroyed connection'],
      ['a plain CONNECTION_CLOSED object', { code: 'CONNECTION_CLOSED', name: 'ConnectionClosedError' }, '{"code":"CONNECTION_CLOSED","name":"ConnectionClosedError"}'],
    ])('reports %s from a torn-down iframe as a warning, not an error', async (_case, rejection, label) => {
      mockApWrapper.getCurrentSpace.mockRejectedValue(rejection);

      await macroMetrics.reportMacroMetrics();
      await macroMetrics.getMacroMetrics();

      expect(mockEventTracker).toHaveBeenCalledTimes(2);
      expect(mockEventTracker).toHaveBeenNthCalledWith(1, label, 'report_macro_metrics', 'warning');
      expect(mockEventTracker).toHaveBeenNthCalledWith(2, label, 'report_macro_metrics', 'warning');
    });

    // #1136: a fetch that the browser aborts because the page is being left
    // rejects with TypeError ("Failed to fetch", "Load failed", "NetworkError
    // when attempting to fetch resource.") right after `pagehide` (checked in
    // headless Chromium: top-level and iframe navigation both fire pagehide
    // first). Only that case is a warning; the same TypeError on a page that
    // is still open is a real network failure and stays an error.
    it.each([
      'Failed to fetch',
      'Load failed',
      'NetworkError when attempting to fetch resource.',
    ])('reports TypeError "%s" after pagehide as a warning', async (message) => {
      window.dispatchEvent(new Event('pagehide'));
      mockApWrapper.getCurrentSpace.mockRejectedValue(new TypeError(message));

      await macroMetrics.reportMacroMetrics();

      expect(mockEventTracker).toHaveBeenCalledWith(`TypeError: ${message}`, 'report_macro_metrics', 'warning');
    });

    it('keeps a TypeError on a page that is still open as an error', async () => {
      mockApWrapper.getCurrentSpace.mockRejectedValue(new TypeError('Failed to fetch'));

      await macroMetrics.getMacroMetrics();

      expect(mockEventTracker).toHaveBeenCalledWith('TypeError: Failed to fetch', 'report_macro_metrics', 'error');
    });

    // Back/forward cache: a page restored after pagehide is open again, so a
    // failed fetch there is a real network failure (#1512 review).
    it('keeps a TypeError as an error after pagehide then pageshow (restored from bfcache)', async () => {
      window.dispatchEvent(new Event('pagehide'));
      window.dispatchEvent(new Event('pageshow'));
      mockApWrapper.getCurrentSpace.mockRejectedValue(new TypeError('Failed to fetch'));

      await macroMetrics.reportMacroMetrics();

      expect(mockEventTracker).toHaveBeenCalledWith('TypeError: Failed to fetch', 'report_macro_metrics', 'error');
    });

    it('keeps a non-network TypeError as an error even after pagehide', async () => {
      window.dispatchEvent(new Event('pagehide'));
      mockApWrapper.getCurrentSpace.mockRejectedValue(new TypeError("Cannot read properties of undefined (reading 'key')"));

      await macroMetrics.reportMacroMetrics();

      expect(mockEventTracker).toHaveBeenCalledWith(
        "TypeError: Cannot read properties of undefined (reading 'key')",
        'report_macro_metrics',
        'error',
      );
    });

    it('still reports an HTTP failure as an error', async () => {
      mockApWrapper.getCurrentSpace.mockRejectedValue(Object.assign(new Error('HTTP 500: {"error":"Internal Server Error"}'), { status: 500 }));

      await macroMetrics.reportMacroMetrics();

      expect(mockEventTracker).toHaveBeenCalledWith(
        'Error: HTTP 500: {"error":"Internal Server Error"}',
        'report_macro_metrics',
        'error'
      );
    });
  });

  describe('structured logging', () => {
    let debugSpy: ReturnType<typeof vi.spyOn>;
    let warnSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
      warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    it('should log [metrics:kv:read] hit on cache hit', async () => {
      const cachedMetrics: IMacroMetrics = {
        space: mockSpace, total: 5, sequence: 2, graph: 1,
        openapi: 1, mermaid: 1, plantuml: 0, asyncapi: 0, markdown: 0, unknown: 0,
        isLite: false, lastUpdated: new Date().toISOString()
      };
      (callRemote as any).mockResolvedValueOnce({ mode: 'legacy', metrics: cachedMetrics });

      await macroMetrics.getMacroMetrics();

      expect(debugSpy).toHaveBeenCalledWith(
        expect.stringContaining('[metrics:kv:read] hit'),
        expect.objectContaining({ space: mockSpace })
      );
    });

    it('should log [metrics:kv:read] miss on cache miss', async () => {
      (callRemote as any).mockResolvedValueOnce(null);
      mockApWrapper.requestAllPaginatedData.mockImplementation((_url: string, consumer: Function) => {
        consumer({ results: [] });
        return Promise.resolve({});
      });

      await macroMetrics.getMacroMetrics();

      expect(debugSpy).toHaveBeenCalledWith(
        expect.stringContaining('[metrics:kv:read] miss'),
        expect.objectContaining({ space: mockSpace })
      );
    });

    it('should log [metrics:kv:read] failed on cache error', async () => {
      (callRemote as any).mockRejectedValueOnce(new Error('Network error'));
      mockApWrapper.requestAllPaginatedData.mockImplementation((_url: string, consumer: Function) => {
        consumer({ results: [] });
        return Promise.resolve({});
      });

      await macroMetrics.getMacroMetrics();

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('[metrics:kv:read] failed'),
        expect.objectContaining({ error: 'Network error' })
      );
    });

    it('should log [metrics:collect] success with total count', async () => {
      (callRemote as any).mockResolvedValueOnce(null);
      mockApWrapper.requestAllPaginatedData.mockImplementation((_url: string, consumer: Function) => {
        consumer({ results: [
          { body: { raw: { value: JSON.stringify({ diagramType: 'Sequence' }) } } },
        ]});
        return Promise.resolve({});
      });

      await macroMetrics.getMacroMetrics();

      expect(debugSpy).toHaveBeenCalledWith(
        expect.stringContaining('[metrics:collect] success'),
        expect.objectContaining({ total: 1 })
      );
    });
  });

  // #1249: a space known only by key (page banner after SPA navigation, a
  // context without space) used to fall back to the under-counting v1 CQL
  // search with no gate-path ceiling. Resolve the numeric id and count via V2.
  describe('space without a numeric id', () => {
    it('resolves the id from the key and counts through V2 with the gate ceiling', async () => {
      (callRemote as any).mockResolvedValueOnce(null);
      mockApWrapper.requestAllPaginatedData.mockResolvedValue({});

      await macroMetrics.getMacroMetrics();

      expect(mockApWrapper.request).toHaveBeenCalledWith(`/api/v2/spaces?keys=${mockSpace}&limit=1`);
      expect(mockApWrapper.requestPaginatedDataUntil).toHaveBeenCalledWith(
        '/api/v2/spaces/space-1/custom-content?type=T-seq&body-format=raw&limit=250',
        expect.any(Function),
        expect.any(Function),
      );
      expect(mockApWrapper.requestAllPaginatedData).not.toHaveBeenCalledWith(
        expect.stringContaining('/rest/api/content/search'), expect.anything());
    });

    // Codex review of #1528: the gate path stops at the ceiling, so its count
    // is partial. Caching it would store a low total as the space's count.
    it('does not cache a count that stopped at the ceiling', async () => {
      (callRemote as any).mockResolvedValueOnce(null); // KV miss
      mockApWrapper.requestPaginatedDataUntil.mockImplementation(
        async (_url: string, consumer: (d: any) => void, shouldStop: () => boolean) => {
          for (const page of [new Array(120).fill({ body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Sequence }) } } }),
            new Array(80).fill({ body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Sequence }) } } })]) {
            consumer({ results: page });
            if (shouldStop()) return;
          }
        });

      const result = await macroMetrics.getMacroMetrics();

      expect(result?.total).toBe(120);
      expect(result?.source).toBe('collect');
      expect(callRemote).not.toHaveBeenCalledWith(expect.stringContaining('/metrics-cache/update'), 'POST', expect.anything());
    });

    it('caches a count that finished under the ceiling', async () => {
      (callRemote as any).mockResolvedValueOnce(null).mockResolvedValueOnce({ success: true });
      mockApWrapper.requestAllPaginatedData.mockImplementation((_url: string, consumer: (d: unknown) => void) => {
        consumer({ results: new Array(40).fill({ body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Sequence }) } } }) });
        return Promise.resolve({});
      });

      await macroMetrics.getMacroMetrics();

      expect(callRemote).toHaveBeenCalledWith(
        expect.stringContaining('/metrics-cache/update'), 'POST',
        expect.objectContaining({ metrics: expect.objectContaining({ total: 40 }) }));
    });

    it('does not count when the key does not resolve to a space id', async () => {
      (callRemote as any).mockResolvedValueOnce(null);
      mockApWrapper.request.mockResolvedValue({ results: [] });

      const result = await macroMetrics.getMacroMetrics();

      expect(result).toBeUndefined();
      expect(mockApWrapper.requestAllPaginatedData).not.toHaveBeenCalled();
      expect(mockApWrapper.requestPaginatedDataUntil).not.toHaveBeenCalled();
    });
  });

  // Large/bulk-grown spaces were under-counted because the v1 CQL content
  // search is search-index-backed and returns incomplete results. When a
  // numeric space id is available (Forge), count from the V2 space
  // custom-content endpoint (system of record), paginated per type.
  describe('collectMetrics via V2 space custom-content (large-space safe)', () => {
    beforeEach(() => {
      mockApWrapper.getCurrentSpace.mockResolvedValue({ key: mockSpace, id: 'space-789' });
      (mockApWrapper as any).getMacroContentTypes = vi.fn().mockReturnValue(['T-seq', 'T-graph']);
    });

    // Read/gate path (getMacroMetrics feeds the awaited paywall gate, so it is
    // latency-critical): early-exit once the count crosses the limit — a huge
    // space must not stall the editor/fullscreen gate enumerating thousands.
    it('early-exits at the macro limit on the read/gate path (does not enumerate the whole space)', async () => {
      (callRemote as any).mockResolvedValueOnce(null); // KV miss → collect fresh

      mockApWrapper.requestPaginatedDataUntil.mockImplementation(
        async (url: string, consumer: (d: any) => void, shouldStop: () => boolean) => {
          const pagesByType: Record<string, any[][]> = {
            'T-seq': [
              new Array(250).fill({ body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Sequence }) } } }),
              new Array(150).fill({ body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Mermaid }) } } }),
            ],
            'T-graph': [new Array(60).fill({ body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Graph }) } } })],
          };
          for (const page of pagesByType[url.includes('type=T-seq') ? 'T-seq' : 'T-graph']) {
            consumer({ results: page });
            if (shouldStop()) return;
          }
        }
      );

      const result = await macroMetrics.getMacroMetrics();

      // first page (250) already crosses the 100 limit → stop: never fetch the
      // second T-seq page, never query the T-graph type, never touch v1 CQL.
      expect(mockApWrapper.requestPaginatedDataUntil).toHaveBeenCalledTimes(1);
      expect(mockApWrapper.requestPaginatedDataUntil.mock.calls[0][0]).toContain('/api/v2/spaces/space-789/custom-content');
      expect(mockApWrapper.requestPaginatedDataUntil.mock.calls[0][0]).toContain('type=T-seq');
      expect(mockApWrapper.requestAllPaginatedData).not.toHaveBeenCalled();
      expect(result?.total).toBe(250);
      expect(result?.sequence).toBe(250);
      expect(result?.graph).toBe(0);      // Partial count: returned to the gate, never cached (Codex review of #1528).
      expect(callRemote).not.toHaveBeenCalledWith(expect.stringContaining('/metrics-cache/update'), 'POST', expect.anything());
    });

    // Codex review of #1528: the banner shows above 100, so a type that ends at
    // exactly 100 must not stop the count before the other types.
    it('keeps counting past exactly 100 on the gate path', async () => {
      (callRemote as any).mockResolvedValueOnce(null); // KV miss
      mockApWrapper.requestPaginatedDataUntil.mockImplementation(
        async (url: string, consumer: (d: any) => void, shouldStop: () => boolean) => {
          const count = url.includes('type=T-seq') ? 100 : 5;
          consumer({ results: new Array(count).fill({ body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Sequence }) } } }) });
          shouldStop();
        });

      const result = await macroMetrics.getMacroMetrics();

      expect(mockApWrapper.requestPaginatedDataUntil).toHaveBeenCalledTimes(2);
      expect(result?.total).toBe(105);
    });

    // Save path (reportMacroMetrics is fire-and-forget, not latency-critical):
    // enumerate the whole space so the cached/analytics count stays accurate.
    it('counts the full space on the save path (no early-exit) so KV/analytics stay accurate', async () => {
      mockApWrapper.requestAllPaginatedData.mockImplementation((url: string, consumer: Function) => {
        if (url.includes('type=T-seq')) {
          consumer({ results: new Array(250).fill({ body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Sequence }) } } }) });
          consumer({ results: new Array(150).fill({ body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Mermaid }) } } }) });
        } else if (url.includes('type=T-graph')) {
          consumer({ results: new Array(60).fill({ body: { raw: { value: JSON.stringify({ diagramType: DiagramType.Graph }) } } }) });
        }
        return Promise.resolve({});
      });
      (callRemote as any).mockResolvedValueOnce({ success: true }); // KV write

      await macroMetrics.reportMacroMetrics();

      // full enumeration of both types via the unbounded paginator; no early-exit
      expect(mockApWrapper.requestAllPaginatedData).toHaveBeenCalledTimes(2);
      expect(mockApWrapper.requestPaginatedDataUntil).not.toHaveBeenCalled();
      const urls = mockApWrapper.requestAllPaginatedData.mock.calls.map((c: any[]) => c[0] as string);
      expect(urls.every((u) => u.includes('/api/v2/spaces/space-789/custom-content'))).toBe(true);
      expect(callRemote).toHaveBeenCalledWith(
        '/metrics-cache/update?addonKey=com.zenuml.confluence-addon-lite',
        'POST',
        expect.objectContaining({ metrics: expect.objectContaining({ total: 460, sequence: 250, mermaid: 150, graph: 60 }) })
      );
    });

  });

  // A silent (swallowed) KV write failure left stale-low counts cached with no
  // signal. Write failures must be surfaced via the error tracker.
  describe('KV write failure surfacing', () => {
    it('surfaces a KV write failure instead of swallowing it', async () => {
      mockApWrapper.requestAllPaginatedData.mockImplementation((_url: string, consumer: Function) => {
        consumer({ results: [] });
        return Promise.resolve({});
      });
      // mode check succeeds, then the KV update POST rejects
      (callRemote as any)
        .mockResolvedValueOnce({ mode: 'legacy', metrics: null })
        .mockRejectedValueOnce(new Error('KV write failed'));

      await macroMetrics.reportMacroMetrics();

      expect(mockEventTracker).toHaveBeenCalledWith(
        expect.any(String),
        'report_macro_metrics',
        'error'
      );
    });
  });
});
