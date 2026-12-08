import { describe, expect, it } from 'vitest';
import { httpStatusProp, viewSubmitFailedProps } from './legacyErrorProps';

// docs/analytics/property-naming.md G9, G10, G11 (rule N8).
describe('httpStatusProp', () => {
  it.each([
    [{ status: 404 }, { http_status: 404 }],
    [{ statusCode: 503 }, { http_status: 503 }],
    [{ xhr: { status: 401 } }, { http_status: 401 }],
    [{ status: '409' }, { http_status: 409 }],
  ])('sends a numeric http_status from %o', (error, expected) => {
    expect(httpStatusProp(error)).toEqual(expected);
    expect(typeof httpStatusProp(error).http_status).toBe('number');
  });

  it.each([[new Error('x')], [{ status: 0 }], [{ status: 'unknown' }], [{ status: '' }], [null], [undefined], ['boom']])(
    'omits http_status when %o has no usable status, never sending "unknown"',
    (error) => {
      expect(httpStatusProp(error)).toEqual({});
    },
  );
});

describe('viewSubmitFailedProps', () => {
  it('sends writeback_required as a real boolean', () => {
    const props = viewSubmitFailedProps({
      error: new Error('close failed'),
      newCustomContentId: 'cc-1',
      writebackRequired: false,
      macroType: 'graph',
    });
    expect(props).toEqual({
      error_message: 'close failed',
      new_custom_content_id: 'cc-1',
      writeback_required: false,
      macro_type: 'graph',
    });
    expect(typeof props.writeback_required).toBe('boolean');
  });

  it('sends selected_custom_content_id as a string even when the picker gives a number', () => {
    const props = viewSubmitFailedProps({ error: 'x', selectedCustomContentId: 98765, macroType: 'embed' });
    expect(props).toEqual({ error_message: 'x', selected_custom_content_id: '98765', macro_type: 'embed' });
    expect(props).not.toHaveProperty('writeback_required');
  });
});
