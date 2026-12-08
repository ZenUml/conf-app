import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import yaml from 'js-yaml';
import { APPS, getManifestEditYqArgs } from '../../scripts/forge-wizard.mjs';

// Replaces the prose rule "Pure Forge — no Connect code" (CLAUDE.md,
// docs/policies/forge-only.md): product code must not call Connect browser APIs,
// and manifest.yml must keep the app.connect migration bridge that
// Forge-from-Connect upgrades need.

const root = resolve(__dirname, '..', '..');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : walk(p);
    return /\.(ts|tsx|js|jsx|vue|mjs)$/.test(name) && !/\.(spec|test|stories)\.[a-z]+$/.test(name) && !name.endsWith('.d.ts') ? [p] : [];
  });
}

/** Drop comments so an explanation of legacy behaviour is not a violation. */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

const BANNED: Array<[string, RegExp]> = [
  ['window.AP (Connect all.js)', /\bwindow\.AP\b/],
  ['AP.<module> Connect browser API', /(^|[^\w.$])AP\.(require|request|context|navigator|dialog|events|resize|sizeToParent|user|confluence|flag|history|cookie|host)\b/],
  ['xdm_e Connect URL parameter', /\bxdm_e\b/],
  ['Connect all.js script', /connect-cdn\.atl-paas\.net|atlassian-connect\/all(-debug)?\.js/],
];

const files = ['src', 'functions'].flatMap((d) => walk(join(root, d)));

describe('Forge only: no Connect runtime code', () => {
  it('scans product code', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it.each(BANNED)('no %s in src/ or functions/', (_label, pattern) => {
    const hits = files.filter((f) => pattern.test(code(readFileSync(f, 'utf8')))).map((f) => relative(root, f));
    expect(hits, 'use @forge/bridge instead; see docs/policies/forge-only.md').toEqual([]);
  });
});

describe('manifest.yml keeps the Connect migration bridge', () => {
  const manifest = yaml.load(readFileSync(join(root, 'manifest.yml'), 'utf8')) as any;

  it('declares app.connect with a key and the connect remote', () => {
    expect(manifest.app.connect.key).toBeTruthy();
    expect(manifest.app.connect.remote).toBe('connect');
    expect(manifest.remotes.map((r: any) => r.key)).toContain('connect');
  });

  it.each(Object.keys(APPS))('variant %s manifest edits do not delete app.connect', (variant) => {
    const exprs = getManifestEditYqArgs(variant).map((e: { expr: string }) => e.expr);
    for (const expr of exprs) expect(expr).not.toMatch(/del\(\s*\.app\.connect\b/);
  });
});
