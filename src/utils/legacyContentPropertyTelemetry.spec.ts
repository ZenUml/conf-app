import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/window', () => ({ trackEvent: vi.fn() }));

import { trackEvent } from '@/utils/window';
import {
  reportLegacyContentPropertyLoadFailed,
  reportLegacyContentPropertyRestored,
  reportLegacyContentPropertyValueUnexpected,
  reportLegacyCustomContentByUuidRestored,
} from './legacyContentPropertyTelemetry';

const propsOf = (i = 0) => vi.mocked(trackEvent).mock.calls[i][3] as Record<string, unknown>;

// docs/analytics/property-naming.md G2, G9, G10.
describe('legacy content property telemetry names', () => {
  beforeEach(() => vi.mocked(trackEvent).mockClear());

  it.each([
    ['restored', () => reportLegacyContentPropertyRestored('viewer', 'sequence', 'u-1')],
    ['load_failed', () => reportLegacyContentPropertyLoadFailed('viewer', 'sequence', 'u-1', 'http', { httpStatus: 500 })],
    ['value_unexpected', () => reportLegacyContentPropertyValueUnexpected('viewer', 'graph', 'u-1', 'null')],
  ])('%s sends the storage uuid as legacy_uuid, not uuid', (_name, report) => {
    report();
    expect(propsOf().legacy_uuid).toBe('u-1');
    expect(propsOf()).not.toHaveProperty('uuid');
  });

  it('legacy_custom_content_by_uuid_restored: recovered_custom_content_id is a string, is_copy a real boolean', () => {
    reportLegacyCustomContentByUuidRestored('u-1', 'editor', 'graph', 12345, 1, 'page-1');
    reportLegacyCustomContentByUuidRestored('u-2', 'viewer', 'embed', undefined, undefined);
    expect(trackEvent).toHaveBeenNthCalledWith(1, 'u-1', 'legacy_custom_content_by_uuid_restored', 'info', {
      surface: 'editor',
      macro_type: 'graph',
      recovered_custom_content_id: '12345',
      is_copy: true,
      page_id: 'page-1',
    });
    expect(propsOf(1)).toEqual({ surface: 'viewer', macro_type: 'embed', recovered_custom_content_id: '', is_copy: false });
    for (const i of [0, 1]) {
      expect(typeof propsOf(i).is_copy).toBe('boolean');
      expect(propsOf(i)).not.toHaveProperty('recovered_id');
    }
  });
});
