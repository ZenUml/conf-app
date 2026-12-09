import { describe, expect, it } from 'vitest';
import { ERROR_MESSAGE_MAX, errorMessage, serializeError } from './errors.js';

describe('serializeError', () => {
  it.each([
    ['an Error', new Error('boom'), 'boom'],
    ['an object with a string message', { message: 'from object' }, 'from object'],
    ['a DOM Event', new Event('error'), 'DOM error event (no error message)'],
    ['a response-shaped object', { status: 500, body: 'oops' }, '{"status":500,"body":"oops"}'],
    ['an object that serializes to {}', new Map(), 'Non-serializable error: [object Map]'],
    ['a string', 'plain', 'plain'],
    ['a number', 42, '42'],
    ['undefined', undefined, 'undefined'],
    ['null', null, 'null'],
  ])('serializes %s', (_label, input, expected) => {
    expect(serializeError(input)).toBe(expected);
  });

  it('does not throw on a circular object', () => {
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    expect(serializeError(circular)).toBe('Non-serializable error: [object Object]');
  });
});

describe('errorMessage', () => {
  it('never records a message-less object as "[object Object]"', () => {
    expect(errorMessage({ status: 409 })).toBe('Non-Error object: status=409');
  });

  it('keeps only allowlisted diagnostic fields of a message-less object, never its body', () => {
    const text = errorMessage({
      status: 500,
      code: 'save_failed',
      body: 'SYNTHETIC-DIAGRAM-SOURCE A->B',
      headers: { authorization: 'Bearer SYNTHETIC-TOKEN' },
      error: 'Free text with SYNTHETIC-DETAIL',
    });
    expect(text).toBe('Non-Error object: code=save_failed, status=500');
    expect(text).not.toContain('SYNTHETIC');
  });

  it('names the object type when no allowlisted field is present', () => {
    expect(errorMessage({ weird: 'SYNTHETIC-VALUE' })).toBe('Non-Error object: [object Object]');
  });

  it(`caps at ${ERROR_MESSAGE_MAX} characters by default`, () => {
    expect(errorMessage(new Error('x'.repeat(800)))).toHaveLength(ERROR_MESSAGE_MAX);
  });

  it('takes a smaller cap when a caller needs one', () => {
    expect(errorMessage('abcdef', 3)).toBe('abc');
  });

  it('records the name of an Error with an empty message', () => {
    expect(errorMessage(new TypeError(''))).toBe('TypeError');
  });
});
