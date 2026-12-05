import { describe, expect, it } from 'vitest';
import { isSavedClose, savedClosePayload } from './editorClosePayload';

// F01 (ADR-0013 P1): the dashboard said "Your document has been saved" after
// every modal close, including Cancel and a failed save. Only an editor that
// actually saved sends the saved payload.
describe('editor close payload', () => {
  it.each([
    ['saved close payload', savedClosePayload('123'), true],
    ['view.submit config with a content id', { config: { customContentId: '123' } }, true],
    ['plain close (Cancel, modal X, failed save)', undefined, false],
    ['empty payload', {}, false],
    ['viewer Edit hand-off', { action: 'edit' }, false],
    ['config without a content id', { config: {} }, false],
  ])('%s → saved=%s', (_name, payload, expected) => {
    expect(isSavedClose(payload)).toBe(expected);
  });

  it('carries the saved content id', () => {
    expect(savedClosePayload(42)).toEqual({ action: 'saved', customContentId: '42' });
  });
});
