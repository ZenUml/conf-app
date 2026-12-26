import { describe, it, expect, vi, beforeEach } from 'vitest';
import { trackViewerRenderCrash } from './trackViewerRenderCrash';
import { trackAnalyticsEvent } from './trackAnalyticsEvent';

vi.mock('./trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
}));

describe('trackViewerRenderCrash', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fires viewer_load_failed with failure_stage render_crash when in display mode', () => {
    trackViewerRenderCrash('mermaid', true, new Error('boom'));

    expect(trackAnalyticsEvent).toHaveBeenCalledWith('viewer_load_failed', {
      feature_area: 'macro',
      surface: 'viewer',
      macro_type: 'mermaid',
      failure_reason: 'boom',
      failure_stage: 'render_crash',
    });
  });

  it('extracts the message from an Error instance', () => {
    trackViewerRenderCrash('sequence', true, new TypeError('cannot read x of undefined'));

    const [, props] = vi.mocked(trackAnalyticsEvent).mock.calls[0];
    expect(props.failure_reason).toBe('cannot read x of undefined');
  });

  it('passes a string error straight through as failure_reason', () => {
    trackViewerRenderCrash('graph', true, 'plain string failure');

    const [, props] = vi.mocked(trackAnalyticsEvent).mock.calls[0];
    expect(props.failure_reason).toBe('plain string failure');
  });

  it('records a non-Error object by its diagnostic fields only, never its body (#1001)', () => {
    trackViewerRenderCrash('openapi', true, { status: 502, body: 'SYNTHETIC-DIAGRAM-SOURCE' });

    const [, props] = vi.mocked(trackAnalyticsEvent).mock.calls[0];
    expect(props.failure_reason).toBe('Non-Error object: status=502');
    expect(JSON.stringify(props)).not.toContain('SYNTHETIC');
  });

  it('names a thrown DOM Event instead of "[object Event]" (#1001)', () => {
    trackViewerRenderCrash('graph', true, new Event('error'));

    const [, props] = vi.mocked(trackAnalyticsEvent).mock.calls[0];
    expect(props.failure_reason).toBe('DOM error event (no error message)');
  });

  it('sends a Mermaid module failure as fixed text plus timing fields, never the URL or the message', () => {
    const url = 'https://cdn.example.test/app/_ctx_SECRETCONTEXT/hash/vendor/mermaid/chunks/mermaid.esm.min/chunk-N6HA57SN.mjs';
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{
      name: url, nextHopProtocol: 'http/1.1', decodedBodySize: 0, encodedBodySize: 0, transferSize: 300, responseStatus: 200,
    }] as unknown as PerformanceEntryList);
    const error = new SyntaxError(`The requested module '${url}' doesn't provide an export named: 'a'`);
    trackViewerRenderCrash('mermaid', true, error);

    expect(trackAnalyticsEvent).toHaveBeenCalledTimes(1);
    const [, props] = vi.mocked(trackAnalyticsEvent).mock.calls[0];
    expect(props).toEqual({
      feature_area: 'macro',
      surface: 'viewer',
      macro_type: 'mermaid',
      failure_stage: 'render_crash',
      failure_reason: 'Mermaid requested module lacks an export: chunk-N6HA57SN.mjs',
      mermaid_module_file: 'chunk-N6HA57SN.mjs',
      mermaid_module_timing: 'zero',
      mermaid_module_entry_count: 1,
      mermaid_module_protocol: 'http/1.1',
      mermaid_module_decoded_bytes: 0,
      mermaid_module_transfer_bytes: 300,
      mermaid_module_http_status: 200,
    });
    expect(JSON.stringify(props)).not.toMatch(/https?:|_ctx_|SECRET|export named/);

    vi.mocked(trackAnalyticsEvent).mockClear();
    trackViewerRenderCrash('graph', true, error);
    expect(vi.mocked(trackAnalyticsEvent).mock.calls[0][1]).not.toHaveProperty('mermaid_module_file');
    vi.restoreAllMocks();
  });

  it('caps failure_reason at 500 characters (#1001)', () => {
    trackViewerRenderCrash('mermaid', true, new Error('x'.repeat(600)));

    const [, props] = vi.mocked(trackAnalyticsEvent).mock.calls[0];
    expect(props.failure_reason).toHaveLength(500);
  });

  it('does not fire when not in display mode (editor-preview crash)', () => {
    trackViewerRenderCrash('mermaid', false, new Error('editor preview crash'));

    expect(trackAnalyticsEvent).not.toHaveBeenCalled();
  });
});
