import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// IMPACT-MAP F13, ADR-0013 P3: closing an editor keeps the draft in this
// browser (utils/closeGuard.ts), so no editor may ask the author to discard
// their work. The old "All changes will be lost!" / "Discard Changes" dialog
// (utils/modalService.ts) had no caller and was removed; this keeps it out.
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|vue|js)$/.test(name) && !/\.(spec|stories)\./.test(name) ? [path] : [];
  });
}

describe('no discard-changes dialog', () => {
  it('no source file shows "All changes will be lost" or a Discard Changes button', () => {
    const offenders = sourceFiles(join(__dirname, '../../src')).filter((file) => {
      const text = readFileSync(file, 'utf8');
      return text.includes('All changes will be lost') || text.includes('Discard Changes');
    });
    expect(offenders).toEqual([]);
  });
});
