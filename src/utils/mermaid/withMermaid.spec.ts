import { beforeEach, describe, expect, it, vi } from 'vitest';

const load = vi.hoisted(() => vi.fn());
const other = vi.hoisted(() => vi.fn());
vi.mock('./loadMermaid', () => ({ loadMermaid: load, useOtherMermaidCopy: other }));

import { withMermaid } from './withMermaid';

describe('withMermaid', () => {
  beforeEach(() => {
    load.mockReset().mockResolvedValueOnce('first').mockResolvedValue('second');
    other.mockReset().mockReturnValue(true);
  });

  // What each engine reports. None of them is read for a path.
  it.each([
    ['Firefox', new TypeError('error loading dynamically imported module: https://x/a.mjs')],
    ['Chromium', new TypeError('Failed to fetch dynamically imported module: https://x/importer.mjs')],
    ['Safari', new TypeError('Cannot load script due to integrity mismatch')],
    ['an empty module', new SyntaxError("The requested module './a.mjs' does not provide an export named 'a'")],
  ])('runs once more on the other copy after a load failure in %s', async (_, failure) => {
    const operation = vi.fn().mockRejectedValueOnce(failure).mockResolvedValue('drawn');
    await expect(withMermaid(operation)).resolves.toBe('drawn');
    expect(operation.mock.calls).toEqual([['first'], ['second']]);
  });

  it('does not run again for a syntax error', async () => {
    const operation = vi.fn().mockRejectedValue(new Error('Parse error on line 2'));
    await expect(withMermaid(operation)).rejects.toThrow('Parse error');
    expect(operation).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
  });

  it('gives up when the other copy fails too', async () => {
    const operation = vi.fn().mockRejectedValue(new TypeError('Importing a module script failed.'));
    await expect(withMermaid(operation)).rejects.toThrow('Importing a module script failed');
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('does not run again once the page has switched', async () => {
    other.mockReturnValue(false);
    const operation = vi.fn().mockRejectedValue(new TypeError('Importing a module script failed.'));
    await expect(withMermaid(operation)).rejects.toThrow();
    expect(operation).toHaveBeenCalledTimes(1);
  });
});
