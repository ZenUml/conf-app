import { describe, expect, it } from 'vitest';
import { isConfluenceId, isUuid } from './ids';

describe('isConfluenceId', () => {
  it.each([
    ['1', true],
    ['1234567890123456789', true], // 19 digits: max 64-bit id length
    ['12345678901234567890', true], // 20
    ['123456789012345678901', false], // 21
    ['', false],
    [' 123', false],
    ['123 ', false],
    ['12a', false],
    ['-1', false],
    ['undefined', false],
    ['null', false],
    ['NaN', false],
    [123, false],
    [null, false],
    [undefined, false],
  ])('%j -> %s', (value, expected) => {
    expect(isConfluenceId(value)).toBe(expected);
  });
});

describe('isUuid', () => {
  const v4 = '3f1c2b9e-8a7d-4c6b-9e5f-1a2b3c4d5e6f';
  const nonRfc = '3f1c2b9e-8a7d-0c6b-1e5f-1a2b3c4d5e6f'; // version 0, variant 0xxx

  it.each([
    [v4, {}, true],
    [v4, { strictVersion: true }, true],
    [v4.toUpperCase(), { strictVersion: true }, true],
    [nonRfc, {}, true],
    [nonRfc, { strictVersion: true }, false],
    ['', {}, false],
    ['not-a-uuid', {}, false],
    [` ${v4}`, {}, false],
    [v4.replaceAll('-', ''), {}, false],
    [undefined, {}, false],
  ])('%j %j -> %s', (value, opts, expected) => {
    expect(isUuid(value, opts)).toBe(expected);
  });
});
