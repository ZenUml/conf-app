// The API-spec parser turns a sequence used as a mapping key into a string. That
// string must stay short however often the sequence repeats an alias. This pins the
// js-yaml version that caps it. The document is small on purpose: an uncapped key
// fails the length check below and costs nothing.
import { describe, expect, it, vi } from 'vitest';

const parsed = vi.hoisted(() => [] as unknown[]);

vi.mock('js-yaml', async (importOriginal) => {
  const original = await importOriginal<typeof import('js-yaml')>();
  return {
    ...original,
    load: (...args: Parameters<typeof original.load>) => {
      const document = original.load(...args);
      parsed.push(document);
      return document;
    },
  };
});

import { parseDsl } from './parseDsl';

describe('parseDsl: sequence keys in API specs', () => {
  it.each(['openapi', 'asyncapi'])('keeps a key built from repeated aliases short (%s)', async (dialect) => {
    parsed.length = 0;
    const name = 'n'.repeat(40);
    const source = [
      `${dialect}: 3.0.0`,
      `x-name: &name ${name}`,
      'x-keys:',
      `  ? [${Array(40).fill('*name').join(', ')}]`,
      '  : value',
    ].join('\n');

    await expect(parseDsl(dialect, source)).resolves.toMatchObject({ ok: true });

    expect(parsed).toHaveLength(1);
    const keys = Object.keys((parsed[0] as Record<string, object>)['x-keys']);
    expect(keys).toHaveLength(1);
    expect(keys[0].startsWith(name)).toBe(true);
    expect(keys[0].length).toBeLessThan(300);
  });
});
