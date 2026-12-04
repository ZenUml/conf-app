import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

// Replaces the prose rule "any new function path must be added to
// public/_routes.json" (functions/CLAUDE.md). Cloudflare Pages runs a function
// only for paths in the `include` allowlist; any other path gets the static SPA
// HTML with status 200, so a missing entry fails silently in production.

const root = resolve(__dirname, '..', '..');
const functionsDir = join(root, 'functions');
const routes = JSON.parse(readFileSync(join(root, 'public/_routes.json'), 'utf8')) as {
  include: string[];
  exclude?: string[];
};

// Function files that are deliberately not routed. Each needs a reason.
const ANALYTICS_DASHBOARD_ONLY_LOCAL =
  'Internal analytics dashboard (analytics.html). Reached only through the local dev proxy in vite.config.mjs; never in _routes.json since the initial release, so production serves HTML for it. Routing it would publish it: a separate decision.';
const NOT_ROUTED: Record<string, string> = {
  'functions/api/analytics/events.ts': ANALYTICS_DASHBOARD_ONLY_LOCAL,
  'functions/api/analytics/explore.ts': ANALYTICS_DASHBOARD_ONLY_LOCAL,
  'functions/api/analytics/operations.ts': ANALYTICS_DASHBOARD_ONLY_LOCAL,
  'functions/api/analytics/refresh.ts': ANALYTICS_DASHBOARD_ONLY_LOCAL,
  'functions/api/analytics/reports.ts': ANALYTICS_DASHBOARD_ONLY_LOCAL,
  'functions/api/analytics/saved-queries.ts': ANALYTICS_DASHBOARD_ONLY_LOCAL,
};

const HANDLER = /export\s+(const|async\s+function|function|let)\s+onRequest(Get|Post|Put|Patch|Delete|Head|Options)?\b/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' || name === 'migrations' ? [] : walk(p);
    return /\.(ts|js)$/.test(name) && !/\.(spec|test)\.(ts|js)$/.test(name) && !name.endsWith('.d.ts') ? [p] : [];
  });
}

/** functions/a/[id].ts -> /a/x ; functions/a/[[path]].ts -> /a/x/y ; functions/a/index.ts -> /a */
function samplePath(file: string): string {
  const parts = relative(functionsDir, file).replace(/\.(ts|js)$/, '').split('/');
  if (parts.at(-1) === 'index') parts.pop();
  return '/' + parts.map((p) => (/^\[\[.+\]\]$/.test(p) ? 'x/y' : /^\[.+\]$/.test(p) ? 'x' : p)).join('/');
}

function matches(pattern: string, path: string): boolean {
  const re = new RegExp('^' + pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
  return re.test(path);
}

const routeFiles = walk(functionsDir).filter((f) => {
  const name = f.split('/').at(-1)!;
  return !name.startsWith('_') && HANDLER.test(readFileSync(f, 'utf8'));
});

describe('public/_routes.json covers every Pages Function', () => {
  it('NOT_ROUTED lists only existing route files', () => {
    const files = routeFiles.map((f) => relative(root, f));
    for (const f of Object.keys(NOT_ROUTED)) expect(files).toContain(f);
  });

  it('finds route files', () => {
    expect(routeFiles.length).toBeGreaterThan(10);
  });

  it.each(routeFiles.map((f) => [relative(root, f), samplePath(f)]))('%s (%s) is in the include allowlist', (file, path) => {
    if (NOT_ROUTED[file]) return;
    const included = routes.include.some((p) => matches(p, path));
    const excluded = (routes.exclude ?? []).some((p) => matches(p, path));
    expect(included && !excluded, `${path} is not routed: add it to public/_routes.json "include", or to NOT_ROUTED with a reason`).toBe(true);
  });
});
