import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rule (#941): backend code calls outside HTTP services through `fetchOut`
 * (functions/utils/http.ts), which puts a time limit on every call. A bare
 * `fetch(` in functions/** fails this test.
 */
const ROOT = join(__dirname, '..');

/** Files allowed a bare fetch, with the reason. */
const ALLOWED: Record<string, string> = {
  'utils/http.ts': 'the one implementation',
  'graph-icon-proxy.ts': 'already passes AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)',
  'magic-writeback.ts': 'already passes AbortSignal.timeout(5000)',
  'utils/zaraz.ts': 'gets its own AbortSignal.timeout in PR #1501 (#939); move to fetchOut after that merges',
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sourceFiles(path);
    if (!/\.(ts|js|mjs)$/.test(name) || /\.(spec|test)\.[tj]s$/.test(name)) return [];
    return [path];
  });
}

/** A call of the global fetch: not `.fetch(`, not a method definition `async fetch(` / `fetch(input`. */
const BARE_FETCH = /(?<![.\w$])fetch\s*\(/;
const METHOD_DEFINITION = /^\s*(async\s+)?fetch\s*\(\s*\w+\s*[:)]/;
const TYPE_MEMBER = /\{\s*fetch\s*\(/;

function bareFetchLines(file: string): string[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => {
      const code = line.replace(/\/\/.*$/, '');
      if (/^\s*(\*|\/\*)/.test(code)) return false;
      if (!BARE_FETCH.test(code)) return false;
      if (METHOD_DEFINITION.test(code) || TYPE_MEMBER.test(code)) return false;
      return true;
    })
    .map(({ line, n }) => `${n}: ${line.trim()}`);
}

describe('outbound HTTP goes through fetchOut', () => {
  it('has no bare fetch( in functions/** outside the allowed files', () => {
    const offenders = sourceFiles(ROOT)
      .map((file) => ({ file: relative(ROOT, file), lines: bareFetchLines(file) }))
      .filter(({ file, lines }) => lines.length > 0 && !(file in ALLOWED))
      .map(({ file, lines }) => `functions/${file}\n  ${lines.join('\n  ')}`);
    expect(offenders, `Use fetchOut() from functions/utils/http.ts:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('allowed files still exist (remove stale entries)', () => {
    for (const file of Object.keys(ALLOWED)) {
      expect(() => statSync(join(ROOT, file)), file).not.toThrow();
    }
  });
});
