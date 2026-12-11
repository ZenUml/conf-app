import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

// #1604: every write of diagram content (create, update, background sync,
// delete) checks page edit permission first. The check lives in one place,
// ApWrapper2.request; the few files that write custom content without it must
// call the same gate themselves. A new writer fails this test until it does.

const root = resolve(__dirname, '..', '..');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : walk(p);
    return /\.(ts|vue)$/.test(name) && !/\.(spec|test|stories)\.[a-z]+$/.test(name) && !name.endsWith('.d.ts') ? [p] : [];
  });
}

// Forge functions that run on the server as the app, not in a viewer's
// browser: a reader cannot reach them.
const SERVER_SIDE = new Set(['src/lite-full-conversion.ts', 'src/macro-count-snapshot.ts']);
// Test doubles.
const DOUBLES = /^src\/(stubs|model\/Ap)\/|MockAp\.ts$|fixtures/;

function customContentWriters(): string[] {
  return walk(join(root, 'src'))
    .map((p) => relative(root, p))
    .filter((p) => !DOUBLES.test(p))
    .filter((p) => {
      const src = readFileSync(join(root, p), 'utf8');
      return /api\/v2\/custom-content/.test(src) && /['"](PUT|POST|DELETE)['"]/.test(src);
    })
    .sort();
}

// Backend (Cloudflare Pages Functions). The headless Agent Link tools write a
// user's diagram with the user's token and must check the page first.
// magic-writeback stores a derived render artifact as the app, only when the
// stored source is unchanged; it never changes diagram source.
const BACKEND_APP_ARTIFACT = new Set(['functions/magic-writeback.ts']);

function backendCustomContentWriters(): string[] {
  return walk(join(root, 'functions'))
    .map((p) => relative(root, p))
    .filter((p) => {
      const src = readFileSync(join(root, p), 'utf8');
      return /api\/v2\/custom-content/.test(src) && /method:\s*['"](PUT|POST|DELETE)['"]/.test(src);
    })
    .sort();
}

describe('diagram content writes check page edit permission (#1604)', () => {
  it('the backend writers are exactly the known set', () => {
    expect(backendCustomContentWriters()).toEqual([
      'functions/agent-link/oauth/headlessTools.ts',
      'functions/magic-writeback.ts',
    ]);
  });

  it('every backend writer of user content checks the page before writing', () => {
    for (const p of backendCustomContentWriters().filter((f) => !BACKEND_APP_ARTIFACT.has(f))) {
      const src = readFileSync(join(root, p), 'utf8');
      const writes = src.match(/request\([^)]*custom-content[^)]*\{\s*method:\s*'(PUT|POST)'/g) ?? [];
      const checks = src.match(/await assertCanEditContainer\(/g) ?? [];
      expect(writes.length, p).toBeGreaterThan(0);
      expect(checks.length, p).toBeGreaterThanOrEqual(writes.length);
    }
  });

  it('the writers are exactly the known set', () => {
    expect(customContentWriters()).toEqual([
      'src/components/AsyncApiDashboard/AsyncApiDashboard.vue',
      'src/features/titleDraft/undo.ts',
      'src/lite-full-conversion.ts',
      'src/macro-count-snapshot.ts',
      'src/model/ApWrapper2.ts',
    ]);
  });

  it('every browser-side writer calls the shared gate', () => {
    for (const p of customContentWriters().filter((f) => !SERVER_SIDE.has(f))) {
      expect(readFileSync(join(root, p), 'utf8'), p).toMatch(/assertCanEditPageForWrite\(/);
    }
  });

  it('ApWrapper2.request gates every custom-content write before it is sent', () => {
    const src = readFileSync(join(root, 'src/model/ApWrapper2.ts'), 'utf8');
    const body = src.slice(src.indexOf('async request(url: string'), src.indexOf('async requestAllPaginatedData'));
    expect(body).toMatch(/isCustomContentWrite\(url, type\)[\s\S]*assertCanEditPageForWrite\([\s\S]*forgeRequest\(/);
  });
});
