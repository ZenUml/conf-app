import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  reportOrphanObserved,
  reportOrphanMacroRepaired,
  diagramKindProps,
  _setOrphanReportStorageForTest,
  type ProbeResult,
} from './orphanTelemetry';
import { trackEvent } from '@/utils/window';
import forgeGlobal from '@/model/globals/forgeGlobal';

vi.mock('@/utils/window', () => ({
  trackEvent: vi.fn(),
}));

// Most specs below check one event's payload; run them with no day storage so
// the once-a-day rule (covered in its own describe) never drops their event.
beforeEach(() => _setOrphanReportStorageForTest(() => null));
afterEach(() => _setOrphanReportStorageForTest(null));

function fakeProbe(overrides: Partial<ProbeResult> = {}): ProbeResult {
  return {
    recoverable: overrides.recoverable ?? false,
    candidateCount: overrides.candidateCount ?? 0,
    pageChildrenTotal: overrides.pageChildrenTotal ?? 0,
    ...(overrides.candidateIds && { candidateIds: overrides.candidateIds }),
    ...(overrides.truncated && { truncated: true }),
    ...(overrides.probeError && { probeError: overrides.probeError }),
  };
}

describe('reportOrphanObserved', () => {
  beforeEach(() => vi.clearAllMocks());

  it('fires customcontent_orphan_observed with probe result and recovery_used=false by default', () => {
    const probe = fakeProbe({ recoverable: true, candidateCount: 1, pageChildrenTotal: 3 });

    reportOrphanObserved('5553291265', '3916300417', 'graph', probe);

    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith(
      '3916300417',
      'customcontent_orphan_observed',
      'warning',
      expect.objectContaining({
        macro_type: 'graph',
        diagram_kind: 'graph',
        page_id: '5553291265',
        recoverable: 'true',
        candidate_count: 1,
        page_children_total: 3,
        recovery_used: false,
      }),
    );
  });

  it('sets recovery_used=true and recovered_custom_content_id when recovery was applied', () => {
    const probe = fakeProbe({ recoverable: true, candidateCount: 1, candidateIds: ['abc'] });

    reportOrphanObserved('page1', 'orphan1', 'sequence', probe, {
      recoveryUsed: true,
      recoveredId: 'abc',
    });

    expect(trackEvent).toHaveBeenCalledWith(
      'orphan1',
      'customcontent_orphan_observed',
      'warning',
      expect.objectContaining({
        recovery_used: true,
        recovered_custom_content_id: 'abc',
      }),
    );
  });

  it('records probe failure details when the probe could not run', () => {
    const probe = fakeProbe({ recoverable: 'probe_failed', probeError: 'network down' });

    reportOrphanObserved('5553291265', '3916300417', 'sequence', probe);

    expect(trackEvent).toHaveBeenCalledWith(
      '3916300417',
      'customcontent_orphan_observed',
      'warning',
      expect.objectContaining({
        recoverable: 'probe_failed',
        probe_error_message: 'network down',
        recovery_used: false,
      }),
    );
  });

  it('reports probe_skipped_no_page_id and omits page_id when pageId is missing', () => {
    const probe = fakeProbe();

    reportOrphanObserved(undefined, '3916300417', 'openapi', probe);

    expect(trackEvent).toHaveBeenCalledWith(
      '3916300417',
      'customcontent_orphan_observed',
      'warning',
      expect.objectContaining({
        macro_type: 'openapi',
        diagram_kind: 'openapi',
        recoverable: 'probe_skipped_no_page_id',
        recovery_used: false,
      }),
    );
    const call = vi.mocked(trackEvent).mock.calls[0];
    expect(call[3]).not.toHaveProperty('page_id');
  });

  it('reports probe_skipped_no_probe_result and keeps page_id when probeResult is undefined', () => {
    reportOrphanObserved('page1', 'orphan1', 'embed', undefined);

    expect(trackEvent).toHaveBeenCalledWith(
      'orphan1',
      'customcontent_orphan_observed',
      'warning',
      expect.objectContaining({
        recoverable: 'probe_skipped_no_probe_result',
        page_id: 'page1',
        recovery_used: false,
      }),
    );
  });

  // #148: the direct by-id fetch detail rides on the event so a failed fetch
  // can be told apart (403 vs 5xx vs thrown vs malformed). #1014: a fetch
  // that failed WITHOUT proving the content absent is not an orphan, so it
  // goes out as customcontent_fetch_unavailable, not customcontent_orphan_observed.
  describe('direct-fetch detail (#148)', () => {
    function lastProps() {
      return vi.mocked(trackEvent).mock.calls[0][3] as Record<string, unknown>;
    }

    it('reports a structured 403 as other_error / 403 / FORBIDDEN / structured', () => {
      reportOrphanObserved('page1', 'orphan1', 'sequence', undefined, {
        recoveryUsed: false,
        directFetch: {
          directFetchStatus: 'other_error',
          directFetchHttpStatus: 403,
          directFetchErrorCode: 'FORBIDDEN',
          directFetchErrorClass: 'structured',
        },
      });

      expect(vi.mocked(trackEvent).mock.calls[0][1]).toBe('customcontent_fetch_unavailable');
      expect(lastProps()).toMatchObject({
        direct_fetch_status: 'other_error',
        direct_fetch_http_status: 403,
        direct_fetch_error_code: 'FORBIDDEN',
        direct_fetch_error_class: 'structured',
      });
    });

    it('reports a thrown fetch with class thrown and no http status / code', () => {
      reportOrphanObserved('page1', 'orphan1', 'sequence', undefined, {
        directFetch: { directFetchStatus: 'other_error', directFetchErrorClass: 'thrown' },
      });

      expect(lastProps()).toMatchObject({ direct_fetch_status: 'other_error', direct_fetch_error_class: 'thrown' });
      expect(lastProps()).not.toHaveProperty('direct_fetch_http_status');
      expect(lastProps()).not.toHaveProperty('direct_fetch_error_code');
    });

    it('reports the error name and message of a thrown fetch', () => {
      reportOrphanObserved('page1', 'orphan1', 'sequence', undefined, {
        directFetch: {
          directFetchStatus: 'other_error',
          directFetchErrorClass: 'thrown',
          directFetchErrorName: 'TypeError',
          directFetchErrorMessage: 'Load failed',
        },
      });

      expect(lastProps()).toMatchObject({
        direct_fetch_error_class: 'thrown',
        direct_fetch_error_name: 'TypeError',
        direct_fetch_error_message: 'Load failed',
      });
    });

    it('reports a malformed body with class malformed', () => {
      reportOrphanObserved('page1', 'orphan1', 'graph', undefined, {
        directFetch: { directFetchStatus: 'other_error', directFetchErrorClass: 'malformed' },
      });

      expect(lastProps()).toMatchObject({ direct_fetch_error_class: 'malformed' });
    });

    it('keeps the probe fields unchanged next to a strict-404 direct fetch', () => {
      const probe = fakeProbe({ recoverable: true, candidateCount: 1, pageChildrenTotal: 3 });

      reportOrphanObserved('page1', 'orphan1', 'sequence', probe, {
        recoveryUsed: false,
        directFetch: {
          directFetchStatus: 'not_found',
          directFetchHttpStatus: 404,
          directFetchErrorCode: 'NOT_FOUND',
          directFetchErrorClass: 'structured',
        },
      });

      expect(lastProps()).toMatchObject({
        recoverable: 'true',
        candidate_count: 1,
        page_children_total: 3,
        recovery_used: false,
        direct_fetch_status: 'not_found',
        direct_fetch_http_status: 404,
        direct_fetch_error_code: 'NOT_FOUND',
        direct_fetch_error_class: 'structured',
      });
    });

    it('adds no direct_fetch_* keys when no detail is supplied', () => {
      reportOrphanObserved('page1', 'orphan1', 'sequence', undefined);

      expect(Object.keys(lastProps()).filter((k) => k.startsWith('direct_fetch_'))).toEqual([]);
    });
  });

});

describe('reportOrphanObserved — transient fetch failure is not an orphan (#1014)', () => {
  beforeEach(() => vi.clearAllMocks());

  const rateLimited = {
    directFetchStatus: 'other_error' as const,
    directFetchHttpStatus: 429,
    directFetchErrorClass: 'thrown' as const,
  };

  it('emits customcontent_fetch_unavailable, not customcontent_orphan_observed, on a 429', () => {
    reportOrphanObserved('page1', 'cc1', 'sequence', undefined, {
      recoveryUsed: false,
      directFetch: rateLimited,
    });

    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).not.toHaveBeenCalledWith(
      expect.anything(), 'customcontent_orphan_observed', expect.anything(), expect.anything(),
    );
    expect(trackEvent).toHaveBeenCalledWith(
      'cc1',
      'customcontent_fetch_unavailable',
      'warning',
      {
        macro_type: 'sequence',
        diagram_kind: 'sequence',
        page_id: 'page1',
        direct_fetch_status: 'other_error',
        direct_fetch_http_status: 429,
        direct_fetch_error_class: 'thrown',
      },
    );
  });

  it('emits customcontent_fetch_unavailable without page_id when the 429 happened with no page id', () => {
    reportOrphanObserved(undefined, 'cc1', 'graph', undefined, { directFetch: rateLimited });

    expect(vi.mocked(trackEvent).mock.calls[0][1]).toBe('customcontent_fetch_unavailable');
    expect(vi.mocked(trackEvent).mock.calls[0][3]).not.toHaveProperty('page_id');
  });

  it('still reports a confirmed 404 with no page id as an orphan (probe_skipped_no_page_id)', () => {
    reportOrphanObserved(undefined, 'cc1', 'openapi', undefined, {
      directFetch: { directFetchStatus: 'not_found', directFetchHttpStatus: 404 },
    });

    expect(trackEvent).toHaveBeenCalledWith(
      'cc1',
      'customcontent_orphan_observed',
      'warning',
      expect.objectContaining({ recoverable: 'probe_skipped_no_page_id', direct_fetch_status: 'not_found' }),
    );
  });

  it('still reports a recovered orphan as an orphan', () => {
    reportOrphanObserved('page1', 'cc1', 'sequence', fakeProbe({ recoverable: true, candidateCount: 1 }), {
      recoveryUsed: true,
      recoveredId: 'cc2',
      directFetch: { directFetchStatus: 'not_found', directFetchHttpStatus: 404 },
    });

    expect(vi.mocked(trackEvent).mock.calls[0][1]).toBe('customcontent_orphan_observed');
  });
});

describe('reportOrphanMacroRepaired', () => {
  beforeEach(() => vi.clearAllMocks());

  it('fires customcontent_orphan_macro_repaired with old/new ids', () => {
    reportOrphanMacroRepaired('page1', 'old-id', 'new-id', 'graph');

    expect(trackEvent).toHaveBeenCalledWith(
      'old-id',
      'customcontent_orphan_macro_repaired',
      'info',
      expect.objectContaining({
        macro_type: 'graph',
        diagram_kind: 'graph',
        page_id: 'page1',
        old_custom_content_id: 'old-id',
        new_custom_content_id: 'new-id',
      }),
    );
  });

  it('omits page_id when pageId is undefined', () => {
    reportOrphanMacroRepaired(undefined, 'old-id', 'new-id', 'sequence');

    const call = vi.mocked(trackEvent).mock.calls[0];
    expect(call[3]).not.toHaveProperty('page_id');
  });

});

// docs/analytics/property-naming.md G3, G4, G9: canonical names, and the
// dual-write of macro_type beside diagram_kind until 2027-01-05.
describe('orphan telemetry property names', () => {
  beforeEach(() => vi.clearAllMocks());

  it('diagramKindProps sends macro_type and diagram_kind with the same string value', () => {
    expect(diagramKindProps('embed')).toEqual({ macro_type: 'embed', diagram_kind: 'embed' });
  });

  it('customcontent_orphan_observed uses probe_error_message and recovered_custom_content_id, never the old names', () => {
    const probe = fakeProbe({ recoverable: 'probe_failed', probeError: 'network down' });
    reportOrphanObserved('p', 'o', 'sequence', probe, { recoveryUsed: true, recoveredId: 'abc' });
    const props = vi.mocked(trackEvent).mock.calls[0][3] as Record<string, unknown>;
    expect(props).toMatchObject({
      macro_type: 'sequence',
      probe_error_message: 'network down',
      recovered_custom_content_id: 'abc',
    });
    expect(typeof props.probe_error_message).toBe('string');
    expect(props).not.toHaveProperty('probe_error');
    expect(props).not.toHaveProperty('recovered_id');
  });
});

describe('reportOrphanObserved — once per browser, page, orphan, outcome and day', () => {
  function memStorage() {
    const data: Record<string, string> = {};
    return {
      getItem: (k: string) => (k in data ? data[k] : null),
      setItem: (k: string, v: string) => { data[k] = v; },
    };
  }
  const orphanCalls = () =>
    vi.mocked(trackEvent).mock.calls.filter(c => c[1] === 'customcontent_orphan_observed');

  beforeEach(() => {
    vi.clearAllMocks();
    const storage = memStorage();
    _setOrphanReportStorageForTest(() => storage);
  });
  afterEach(() => vi.useRealTimers());

  it('sends the first report and drops repeats of the same outcome that day', () => {
    const probe = fakeProbe({ recoverable: false });
    reportOrphanObserved('p1', 'o1', 'sequence', probe);
    reportOrphanObserved('p1', 'o1', 'sequence', probe);
    reportOrphanObserved('p1', 'o1', 'sequence', probe);
    expect(orphanCalls()).toHaveLength(1);
  });

  it('still sends another orphan id, another page, and a changed outcome', () => {
    reportOrphanObserved('p1', 'o1', 'sequence', fakeProbe({ recoverable: false }));
    reportOrphanObserved('p1', 'o2', 'sequence', fakeProbe({ recoverable: false }));
    reportOrphanObserved('p2', 'o1', 'sequence', fakeProbe({ recoverable: false }));
    reportOrphanObserved('p1', 'o1', 'sequence', fakeProbe({ recoverable: true, candidateCount: 1 }), {
      recoveryUsed: true,
      recoveredId: 'r1',
    });
    reportOrphanObserved('p1', 'o1', 'sequence', fakeProbe({ recoverable: 'probe_failed' }));
    expect(orphanCalls()).toHaveLength(5);
  });

  it('sends again on the next UTC day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00Z'));
    reportOrphanObserved('p1', 'o1', 'sequence', fakeProbe({ recoverable: false }));
    vi.setSystemTime(new Date('2026-12-20T00:00:01Z'));
    reportOrphanObserved('p1', 'o1', 'sequence', fakeProbe({ recoverable: false }));
    expect(orphanCalls()).toHaveLength(2);
  });

  it('sends every time when the browser cannot remember', () => {
    _setOrphanReportStorageForTest(() => null);
    reportOrphanObserved('p1', 'o1', 'sequence', fakeProbe({ recoverable: false }));
    reportOrphanObserved('p1', 'o1', 'sequence', fakeProbe({ recoverable: false }));
    expect(orphanCalls()).toHaveLength(2);
  });

  it('never drops a transient fetch failure (customcontent_fetch_unavailable)', () => {
    const detail = { directFetch: { directFetchStatus: 'other_error' as const, directFetchHttpStatus: 429 } };
    reportOrphanObserved('p1', 'o1', 'sequence', undefined, detail);
    reportOrphanObserved('p1', 'o1', 'sequence', undefined, detail);
    expect(vi.mocked(trackEvent).mock.calls.filter(c => c[1] === 'customcontent_fetch_unavailable')).toHaveLength(2);
  });
});

describe('reportOrphanObserved — probe source and host type', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => { (forgeGlobal as any).forgeContext = undefined; });

  it('marks a live probe and keeps page_children_total', () => {
    reportOrphanObserved('p1', 'o1', 'sequence', fakeProbe({ recoverable: false, pageChildrenTotal: 4 }));
    expect(trackEvent).toHaveBeenCalledWith('o1', 'customcontent_orphan_observed', 'warning',
      expect.objectContaining({ probe_source: 'live', page_children_total: 4 }));
  });

  it('marks a remembered outcome and omits page_children_total', () => {
    reportOrphanObserved('p1', 'o1', 'sequence', { ...fakeProbe({ recoverable: false }), fromMemo: true });
    const props = vi.mocked(trackEvent).mock.calls[0][3] as Record<string, unknown>;
    expect(props.probe_source).toBe('memo');
    expect(props).not.toHaveProperty('page_children_total');
  });

  it('sends the host content type so blog-post orphans can be told apart', () => {
    (forgeGlobal as any).forgeContext = { extension: { content: { id: 'p1', type: 'blogpost' } } };
    reportOrphanObserved('p1', 'o1', 'sequence', fakeProbe({ recoverable: 'probe_failed' }));
    expect(trackEvent).toHaveBeenCalledWith('o1', 'customcontent_orphan_observed', 'warning',
      expect.objectContaining({ host_content_type: 'blogpost' }));
  });
});
