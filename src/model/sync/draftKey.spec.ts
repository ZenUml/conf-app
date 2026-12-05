import { describe, expect, it } from 'vitest';
import {
  DRAFT_KEY_CONFIG_KEY,
  newDraftKey,
  readDraftKey,
  isFlaggedMacro,
  draftKeyDraftScope,
} from './draftKey';

// ADR-0013 5.2: every macro gets a draftKey, stored in the macro config and in
// the content body on every create. A macro whose config has a draftKey but
// no content id is "flagged" (not synced yet as far as the page knows).
describe('draftKey', () => {
  it('generates distinct keys in the accepted shape', () => {
    const a = newDraftKey();
    const b = newDraftKey();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9-]{16,64}$/);
  });

  it('reads the key from a config and rejects malformed values', () => {
    expect(readDraftKey({ [DRAFT_KEY_CONFIG_KEY]: 'abcdef0123456789abcd' })).toBe('abcdef0123456789abcd');
    expect(readDraftKey({ draftKey: 'short' })).toBeNull();
    expect(readDraftKey({ draftKey: '<script>alert(1)</script>xxxxxxxx' })).toBeNull();
    expect(readDraftKey(undefined)).toBeNull();
    expect(readDraftKey({})).toBeNull();
  });

  it.each([
    [{ draftKey: 'abcdef0123456789abcd' }, true],
    [{ draftKey: 'abcdef0123456789abcd', customContentId: '123' }, false],
    [{ customContentId: '123' }, false],
    [{}, false],
    [{ draftKey: 'bad' }, false],
  ])('flagged(%j) = %s', (config, flagged) => {
    expect(isFlaggedMacro(config)).toBe(flagged);
  });

  it('scopes the editor draft of a flagged macro by its key', () => {
    expect(draftKeyDraftScope('abcdef0123456789abcd')).toBe('pending:abcdef0123456789abcd');
  });
});
