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
