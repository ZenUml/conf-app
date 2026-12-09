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

// _routes.json entries with no handler file: _middleware.ts answers them itself.
const MIDDLEWARE_SERVED: Record<string, string> = {
  '/.well-known/oauth-protected-resource': 'oauthDiscoveryResponse in functions/_middleware.ts',
  '/.well-known/oauth-protected-resource/*': 'oauthDiscoveryResponse in functions/_middleware.ts',
  '/.well-known/oauth-authorization-server': 'oauthDiscoveryResponse in functions/_middleware.ts',
  '/.well-known/oauth-authorization-server/*': 'oauthDiscoveryResponse in functions/_middleware.ts',
  '/.well-known/openai-apps-challenge': 'openaiAppsChallengeResponse in functions/_middleware.ts',
};

// Declared handlers (`export const onRequestGet`) and re-exported ones
// (`export { onRequestGet } from './render'`, as in functions/mcp/index.ts).
const HANDLER =
  /export\s+(const|async\s+function|function|let)\s+onRequest(Get|Post|Put|Patch|Delete|Head|Options)?\b|export\s*\{[^}]*\bonRequest(Get|Post|Put|Patch|Delete|Head|Options)?\b[^}]*\}/;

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

/** Glob match: * spans any characters (as in _routes.json); % (handler [name] only) spans one segment. */
function matches(pattern: string, path: string): boolean {
  const body = [...pattern]
    .map((c) => (c === '*' ? '.*' : c === '%' ? '[^/]+' : c.replace(/[.+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp('^' + body + '$').test(path);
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

/** Every concrete path a handler file can serve, as a pattern: [id] becomes % (one segment), [[path]] becomes *. */
function handlerPattern(file: string): string {
  const parts = relative(functionsDir, file).replace(/\.(ts|js)$/, '').split('/');
  if (parts.at(-1) === 'index') parts.pop();
  return '/' + parts.map((p) => (/^\[\[.+\]\]$/.test(p) ? '*' : /^\[.+\]$/.test(p) ? '%' : p)).join('/');
}

/** True when some request path could match both glob patterns. */
function overlaps(a: string, b: string): boolean {
  const sample = (p: string) => p.replaceAll('*', 'x').replaceAll('%', 'x');
  return matches(a, sample(b)) || matches(b, sample(a));
}

const handlerPatterns = routeFiles.map(handlerPattern);

/** The vite.config.mjs `server.proxy` keys. */
function proxyKeysOf(viteConfig: string): string[] {
  const start = viteConfig.indexOf('{', viteConfig.indexOf('proxy:'));
  const keys: string[] = [];
  let depth = 0;
  for (let i = start; i < viteConfig.length; i++) {
    const c = viteConfig[i];
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) break;
    else if (depth === 1 && (c === "'" || c === '"')) {
      const end = viteConfig.indexOf(c, i + 1);
      const key = viteConfig.slice(i + 1, end);
      i = end;
      // A key is a quoted string at the proxy object's top level followed by ':'.
      if (/^\s*:/.test(viteConfig.slice(end + 1)) && key.startsWith('/')) keys.push(key);
    }
  }
  return keys;
}

// Codex review on #1517: the checks themselves must not over-match or skip entries.
describe('route and proxy matching helpers', () => {
  it('a one-segment [name] handler does not serve a nested include', () => {
    const handler = handlerPattern(join(functionsDir, 'macro-icon', '[name].ts'));
    expect(overlaps('/macro-icon/*', handler)).toBe(true);
    expect(overlaps('/macro-icon/alpha', handler)).toBe(true);
    expect(overlaps('/macro-icon/alpha/beta', handler)).toBe(false);
  });

  it('a [[path]] catch-all handler serves nested includes', () => {
    const handler = handlerPattern(join(functionsDir, 'd', '[[path]].ts'));
    expect(overlaps('/d/alpha/beta', handler)).toBe(true);
  });

  it('finds proxy keys in double quotes and with target after other fields', () => {
    const config = `server: {
    proxy: {
      '/one': { target: 'http://x', changeOrigin: true },
      "/two": {
        changeOrigin: true,
        target: 'http://x'
      },
      '/three': {
        target: process.env.X || 'http://x',
      },
    },
    allowedHosts: ['/not-a-key'],
  }`;
    expect(proxyKeysOf(config)).toEqual(['/one', '/two', '/three']);
  });
});

describe('public/_routes.json lists only paths something serves', () => {
  it('MIDDLEWARE_SERVED lists only _routes.json entries', () => {
    for (const p of Object.keys(MIDDLEWARE_SERVED)) expect(routes.include).toContain(p);
  });

  it.each(routes.include.map((p) => [p]))('%s matches a handler file or a middleware-served path', (pattern) => {
    if (MIDDLEWARE_SERVED[pattern]) return;
    const served = handlerPatterns.some((h) => overlaps(pattern, h));
    expect(served, `${pattern} is in _routes.json but no functions/ file exports onRequest* for it: remove it, or add it to MIDDLEWARE_SERVED with the code that answers it`).toBe(true);
  });
});

describe('vite.config.mjs dev proxy forwards only paths a handler serves', () => {
  const viteConfig = readFileSync(join(root, 'vite.config.mjs'), 'utf8');
  const proxyKeys = proxyKeysOf(viteConfig);

  it('finds the proxy keys', () => {
    expect(proxyKeys).toContain('/track');
  });

  it.each(proxyKeys.map((k) => [k]))('%s is a prefix of a handler path', (key) => {
    const served = handlerPatterns.some((h) => h === key || h.startsWith(`${key}/`));
    expect(served, `vite.config.mjs proxies ${key}, but no functions/ file serves it: remove the proxy entry`).toBe(true);
  });
});
