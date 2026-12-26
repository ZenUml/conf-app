import { describe, it, expect, vi, beforeEach } from 'vitest';

// In-memory Forge KVS whose FAIL_IF_EXISTS check-and-write happens in one
// synchronous step, like the real service's conditional write. Concurrent
// handler calls therefore race on the same semantics production has.
const { kv, asAppRequest, getAppContext, flagState, fetchMock } = vi.hoisted(() => ({
  kv: new Map<string, unknown>(),
  asAppRequest: vi.fn(),
  getAppContext: vi.fn(),
  flagState: {
    value: true,
    rule: 'Everyone' as string | null,
    initError: null as Error | null,
    users: [] as Array<{ identifiers?: Record<string, unknown>; attributes?: Record<string, unknown> }>,
  },
  fetchMock: vi.fn(),
}));

vi.mock('@forge/api', () => ({
  default: { asApp: () => ({ requestConfluence: asAppRequest }) },
  route: (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce((acc, s, i) => acc + s + (i < values.length ? String(values[i]) : ''), ''),
  getAppContext,
}));

vi.mock('@forge/kvs', () => {
  class ForgeKvsAPIError extends Error {
    code: string;
    constructor(code: string) {
      super(code);
      this.code = code;
    }
  }
  const kvs = {
    get: vi.fn(async (key: string) => (kv.has(key) ? structuredClone(kv.get(key)) : undefined)),
    set: vi.fn(async (key: string, value: unknown, options?: { keyPolicy?: string }) => {
      if (options?.keyPolicy === 'FAIL_IF_EXISTS' && kv.has(key)) {
        throw new ForgeKvsAPIError('KEY_ALREADY_EXISTS');
      }
      kv.set(key, structuredClone(value));
      await Promise.resolve();
    }),
    delete: vi.fn(async (key: string) => {
      kv.delete(key);
    }),
  };
  return { kvs, default: kvs, ForgeKvsAPIError };
});

vi.mock('@forge/feature-flags', () => ({
  FeatureFlags: class {
    async initialize() {
      if (flagState.initError) throw flagState.initError;
    }
    checkFlag(user: any) {
      flagState.users.push(user);
      return flagState.value;
    }
    getFlag(user: any, flagId: string) {
      flagState.users.push(user);
      return { flagId, name: flagId, value: flagState.value, matchedRule: flagState.value ? flagState.rule : null, reason: 'rule_match' };
    }
    shutdown() {}
  },
}));

vi.mock('@forge/events', () => ({
  InvocationErrorCode: { FUNCTION_RETRY_REQUEST: 'FUNCTION_RETRY_REQUEST' },
  InvocationError: class {
    retryOptions: unknown;
    constructor(options: unknown) {
      this.retryOptions = options;
    }
  },
}));

import { handleInstalled, handleBackfill, handleRemoved, MARKER_KEY, MAX_RETRIES } from '../../src/sample-page';
import { isHoldout } from '../../src/sample-page-variants';

const LITE_APP_ID = '8ad26115-211f-4216-971b-0540f606303d';
const DIAGRAMLY_APP_ID = '01ede8b1-4e88-451a-b9ef-89eeef93afaf';
const ASYNCAPI_APP_ID = '49017727-af19-4ab6-8d5a-7d28108936b6';
const NOW = Date.parse('2026-12-07T00:00:00Z');

// Holdout is a stable 50/50 split on the site; pick one site in each arm.
function siteIn(arm: 'treatment' | 'holdout'): string {
  for (let i = 0; i < 200; i++) {
    const cloudId = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    if (isHoldout(`ari:cloud:confluence::site/${cloudId}`) === (arm === 'holdout')) return cloudId;
  }
  throw new Error('no site found');
}
const TREATMENT_SITE = siteIn('treatment');
const HOLDOUT_SITE = siteIn('holdout');

function ctx(cloudId = TREATMENT_SITE) {
  return { installContext: `ari:cloud:confluence::site/${cloudId}`, cloudId };
}

function installedEvent(extra: Record<string, unknown> = {}) {
  return {
    eventType: 'avi:forge:installed:app',
    id: 'installation-1',
    installerAccountId: 'installer-1',
    app: { id: 'app', version: '1.0.0' },
    ...extra,
  };
}

function res(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

const daysAgo = (d: number) => new Date(NOW - d * 86400000).toISOString();

type Product = 'lite' | 'full' | 'diagramly';
const CONNECT_KEYS: Record<Product, string> = {
  lite: 'com.zenuml.confluence-addon-lite',
  full: 'com.zenuml.confluence-addon',
  diagramly: 'gptdock-confluence',
};
const PRODUCT_BY_APP_ID: Record<string, Product> = {
  '8ad26115-211f-4216-971b-0540f606303d': 'lite',
  'd9e4002b-120b-426b-834b-402a4a5adce7': 'full',
  '01ede8b1-4e88-451a-b9ef-89eeef93afaf': 'diagramly',
};

interface SiteOptions {
  // Diagrams (custom content) of the installing app.
  existingDiagrams?: number;
  // Diagrams of our other apps that are installed on the site, by product.
  // CQL rejects (400) a custom-content type whose app is not installed.
  otherAppDiagrams?: Partial<Record<Product, number>>;
  // Pages with a macro, by macro key; macros stay on pages after their app is
  // uninstalled.
  macrosOnPages?: Record<string, number>;
  // Titles of sample pages that exist (current, archived or trashed).
  samplePageTitles?: string[];
  existingSamplePages?: number;
  // Any title lookup finds a page (current, archived or trashed).
  samplePagesByTitle?: number;
  pages?: Array<{ spaceId: string; authorId: string; at: string }>;
  spaces?: Record<string, { key: string; type: string; status: string }>;
  permissions?: Record<string, Array<{ principal: { type: string; id: string }; operation: { key: string; targetType: string } }>>;
  writableSpaces?: string[];
  draftStatus?: number;
  publishStatus?: number;
}

const groupRead = [{ principal: { type: 'group', id: 'g-users' }, operation: { key: 'read', targetType: 'space' } }];
// Real sites (lite-dev, 2026-12-07) grant broad read through access classes,
// not groups: ALL_LICENSED_USERS plus ALL_PRODUCT_ADMINS on every team space.
const licensedRead = [
  { principal: { type: 'access-class', id: 'ALL_LICENSED_USERS' }, operation: { key: 'read', targetType: 'space' } },
  { principal: { type: 'access-class', id: 'ALL_PRODUCT_ADMINS' }, operation: { key: 'read', targetType: 'space' } },
];
const adminsOnlyRead = [
  { principal: { type: 'access-class', id: 'ALL_PRODUCT_ADMINS' }, operation: { key: 'read', targetType: 'space' } },
  { principal: { type: 'user', id: 'u1' }, operation: { key: 'read', targetType: 'space' } },
];
const userOnlyRead = [{ principal: { type: 'user', id: 'u1' }, operation: { key: 'read', targetType: 'space' } }];

function defaultPages() {
  return [
    { spaceId: '10', authorId: 'a', at: daysAgo(1) },
    { spaceId: '10', authorId: 'b', at: daysAgo(2) },
    { spaceId: '20', authorId: 'a', at: daysAgo(3) },
    { spaceId: '20', authorId: 'b', at: daysAgo(3) },
    { spaceId: '20', authorId: 'c', at: daysAgo(4) },
  ];
}

function installSite(opts: SiteOptions = {}) {
  const pages = opts.pages ?? defaultPages();
  const spaces = opts.spaces ?? {
    '10': { key: 'TEAM', type: 'global', status: 'current' },
    '20': { key: 'ENG', type: 'global', status: 'current' },
  };
  const permissions = opts.permissions ?? { '10': groupRead, '20': groupRead };
  let cc = 0;
  asAppRequest.mockImplementation(async (url: string, init: any = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    if (method === 'GET' && url.startsWith('/wiki/rest/api/search')) {
      const cql = decodeURIComponent(url);
      if (cql.includes('label = "sample-diagrams"')) {
        return res({ results: Array.from({ length: opts.existingSamplePages ?? 0 }, () => ({})), size: opts.existingSamplePages ?? 0 });
      }
      const hits = (n: number) => res({ results: Array.from({ length: Math.min(n, 1) }, () => ({})), totalSize: n });
      const ownProduct = PRODUCT_BY_APP_ID[getAppContext()?.appAri?.appId];
      const typeKeys = [...cql.matchAll(/"ac:([^:"]+):[^"]+"/g)].map((m) => m[1]);
      if (typeKeys.length) {
        const counts: Partial<Record<string, number>> = {};
        if (ownProduct) counts[CONNECT_KEYS[ownProduct]] = opts.existingDiagrams ?? 0;
        for (const [p, n] of Object.entries(opts.otherAppDiagrams ?? {})) counts[CONNECT_KEYS[p as Product]] = n;
        const unknown = typeKeys.find((k) => !(k in counts));
        if (unknown) return res({ statusCode: 400, message: `BadRequestException: Unsupported value for type, got : ac:${unknown}:x` }, 400);
        return hits([...new Set(typeKeys)].reduce((sum, k) => sum + (counts[k] ?? 0), 0));
      }
      const macroKeys = [...cql.matchAll(/macro (?:=|in) \(?([^)]*)\)?/g)].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));
      if (macroKeys.length) return hits(macroKeys.reduce((sum, k) => sum + (opts.macrosOnPages?.[k] ?? 0), 0));
      return res({ message: `unmocked cql ${cql}` }, 500);
    }
    if (method === 'GET' && url.startsWith('/wiki/api/v2/pages?title=')) {
      const title = decodeURIComponent(url).split('title=')[1].split('&')[0];
      const found = (opts.samplePageTitles ?? []).includes(title) || (opts.samplePagesByTitle ?? 0) > 0;
      return res({ results: found ? [{ id: 'old-0', status: 'trashed' }] : [], _links: {} });
    }
    if (method === 'GET' && url.startsWith('/wiki/api/v2/pages?')) {
      return res({
        results: pages.map((p, i) => ({ id: `p${i}`, spaceId: p.spaceId, version: { authorId: p.authorId, createdAt: p.at } })),
        _links: {},
      });
    }
    const perm = /^\/wiki\/api\/v2\/spaces\/(\d+)\/permissions/.exec(url);
    if (method === 'GET' && perm) return res({ results: permissions[perm[1]] ?? [], _links: {} });
    if (method === 'GET' && url.startsWith('/wiki/api/v2/spaces?ids=')) {
      const ids = decodeURIComponent(url).split('ids=')[1].split('&')[0].split(',');
      return res({ results: ids.filter((id) => spaces[id]).map((id) => ({ id, ...spaces[id] })) });
    }
    const ops = /^\/wiki\/api\/v2\/spaces\/(\d+)\/operations$/.exec(url);
    if (method === 'GET' && ops) {
      const canWrite = (opts.writableSpaces ?? Object.keys(spaces)).includes(ops[1]);
      return res({ operations: canWrite ? [{ operation: 'create', targetType: 'page' }] : [] });
    }
    if (method === 'GET' && url.startsWith('/wiki/api/v2/spaces?')) {
      const results = Object.entries(spaces)
        .filter(([, space]) => space.status === 'current')
        .sort(([, a], [, b]) => a.key.localeCompare(b.key))
        .slice(0, Number(new URLSearchParams(url.split('?')[1]).get('limit')) || undefined)
        .map(([id, space]) => ({ id, ...space }));
      return res({ results, _links: {} });
    }
    if (method === 'POST' && url === '/wiki/api/v2/pages') {
      if (opts.draftStatus) return res({ message: 'nope' }, opts.draftStatus);
      return res({ id: 'page-1' });
    }
    if (method === 'POST' && url === '/wiki/api/v2/custom-content') return res({ id: `cc-${++cc}` });
    if (method === 'PUT' && url === '/wiki/api/v2/pages/page-1') {
      if (opts.publishStatus) return res({ message: 'nope' }, opts.publishStatus);
      return res({ id: 'page-1' });
    }
    if (method === 'POST' && url.includes('/properties')) return res({ id: 'prop' });
    if (method === 'POST' && url.includes('/label')) return res({ results: [] });
    return res({ message: `unmocked ${method} ${url}` }, 500);
  });
}

const drafts = () => asAppRequest.mock.calls.filter(([u, i]) => u === '/wiki/api/v2/pages' && i?.method === 'POST');
const sentEvents = () =>
  fetchMock.mock.calls.flatMap(([, init]) => JSON.parse(init.body)).map((e: any) => ({ event: e.event, ...e.properties }));

beforeEach(() => {
  kv.clear();
  asAppRequest.mockReset();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => '' });
  vi.stubGlobal('fetch', fetchMock);
  flagState.value = true;
  flagState.rule = 'Everyone';
  flagState.initError = null;
  flagState.users = [];
  getAppContext.mockReturnValue({
    appAri: { appId: DIAGRAMLY_APP_ID },
    environmentAri: { environmentId: 'env-1' },
    installationAri: { installationId: 'installation-9' },
    environmentType: 'PRODUCTION',
  });
  process.env.MIXPANEL_TOKEN = 'token';
  delete process.env.MIXPANEL_DISABLED;
  delete process.env.SAMPLE_PAGE_HOLDOUT;
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
});

describe('sample page on a new installation', () => {
  it('creates one page in the space with the most distinct editors and records it', async () => {
    installSite();
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'created', pageId: 'page-1', spaceKey: 'ENG' });
    expect(drafts()).toHaveLength(1);
    expect(JSON.parse(drafts()[0][1].body).spaceId).toBe('20');
    expect(kv.get(MARKER_KEY)).toMatchObject({ state: 'done', pageId: 'page-1', spaceKey: 'ENG' });
    expect(sentEvents()).toEqual([
      expect.objectContaining({ event: 'sample_page_created', group: 'treatment', space_key: 'ENG', product_type: 'diagramly', cloud_id: TREATMENT_SITE, page_id: 'page-1' }),
    ]);
  });

  it('tags the page with the label the existing-sample-page guard searches for', async () => {
    installSite();
    await handleInstalled(installedEvent(), ctx());
    const label = asAppRequest.mock.calls.find(([u, i]) => u.includes('/label') && i?.method === 'POST');
    expect(JSON.parse(label![1].body)).toEqual([{ prefix: 'global', name: 'sample-diagrams' }]);
  });

  it('creates only one page when the trigger is delivered again', async () => {
    installSite();
    await handleInstalled(installedEvent(), ctx());
    const again = await handleInstalled(installedEvent(), ctx());
    expect(again).toMatchObject({ outcome: 'already_done' });
    expect(drafts()).toHaveLength(1);
  });

  it('creates only one page when triggers run concurrently', async () => {
    installSite();
    const outs = await Promise.all([1, 2, 3, 4].map(() => handleInstalled(installedEvent(), ctx())));
    expect(drafts()).toHaveLength(1);
    expect(outs.filter((o: any) => o.outcome === 'created')).toHaveLength(1);
  });

  it('does nothing for an upgrade event', async () => {
    installSite();
    const out = await handleInstalled({ ...installedEvent(), eventType: 'avi:forge:upgraded:app' }, ctx());
    expect(out).toMatchObject({ outcome: 'not_an_install' });
    expect(asAppRequest).not.toHaveBeenCalled();
    expect(kv.size).toBe(0);
  });

  it('does nothing on the AsyncAPI app', async () => {
    getAppContext.mockReturnValue({ appAri: { appId: ASYNCAPI_APP_ID }, environmentAri: { environmentId: 'e' }, environmentType: 'PRODUCTION' });
    installSite();
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'unsupported_variant' });
    expect(asAppRequest).not.toHaveBeenCalled();
  });

  it('creates nothing and writes no marker when the flag is off', async () => {
    flagState.value = false;
    installSite();
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'flag_off' });
    expect(asAppRequest).not.toHaveBeenCalled();
    expect(kv.size).toBe(0);
    expect(sentEvents()).toEqual([expect.objectContaining({ event: 'sample_page_skipped', reason: 'flag_off' })]);
  });

  it('treats a flag that cannot be evaluated as off', async () => {
    flagState.initError = new Error('flag service down');
    installSite();
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'flag_off' });
    expect(asAppRequest).not.toHaveBeenCalled();
  });

  it('skips for good a site that already has diagrams of this app (reinstall, migration)', async () => {
    installSite({ existingDiagrams: 3 });
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'existing_usage' });
    expect(drafts()).toHaveLength(0);
    expect(kv.get(MARKER_KEY)).toMatchObject({ state: 'skipped', reason: 'existing_usage' });
  });

  it('skips for good a site that already has a sample page', async () => {
    installSite({ existingSamplePages: 1 });
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'existing_sample_page' });
    expect(drafts()).toHaveLength(0);
  });

  it('does not recreate a sample page that is in the trash after a reinstall', async () => {
    // lite-dev, 2026-12-07: trash + reinstall recreated the page, because
    // search (CQL) does not return trashed content.
    installSite({ samplePagesByTitle: 1 });
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'existing_sample_page' });
    expect(drafts()).toHaveLength(0);
    const titleQuery = asAppRequest.mock.calls.map((c: any[]) => decodeURIComponent(String(c[0]))).find((u: string) => u.startsWith('/wiki/api/v2/pages?title='));
    expect(titleQuery).toContain('title=Sample diagrams from Diagramly');
    expect(titleQuery).toContain('status=current,archived,trashed');
  });

  it('puts half the new sites in a holdout that gets no page', async () => {
    installSite();
    const out = await handleInstalled(installedEvent(), ctx(HOLDOUT_SITE));
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'holdout' });
    expect(drafts()).toHaveLength(0);
    expect(kv.get(MARKER_KEY)).toMatchObject({ state: 'skipped', reason: 'holdout' });
    expect(sentEvents()).toEqual([
      expect.objectContaining({ event: 'sample_page_skipped', reason: 'holdout', group: 'holdout', cloud_id: HOLDOUT_SITE, space_key: 'ENG', editors_30d: 3 }),
    ]);
  });

  it('lets a non-production environment turn the holdout off for test sites', async () => {
    installSite();
    process.env.SAMPLE_PAGE_HOLDOUT = 'off';
    getAppContext.mockReturnValue({ appAri: { appId: DIAGRAMLY_APP_ID }, environmentAri: { environmentId: 'e' }, environmentType: 'DEVELOPMENT' });
    const out = await handleInstalled(installedEvent(), ctx(HOLDOUT_SITE));
    expect(out).toMatchObject({ outcome: 'created' });
    expect(sentEvents()).toEqual([expect.objectContaining({ event: 'sample_page_created', group: 'treatment' })]);
  });

  it('ignores the holdout override in production', async () => {
    installSite();
    process.env.SAMPLE_PAGE_HOLDOUT = 'off';
    const out = await handleInstalled(installedEvent(), ctx(HOLDOUT_SITE));
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'holdout' });
  });

  it('never uses personal, archived, system or onboarding spaces, or spaces only named users can read', async () => {
    installSite({
      pages: [
        ...['a', 'b', 'c', 'd'].map((a) => ({ spaceId: '1', authorId: a, at: daysAgo(1) })),
        ...['a', 'b', 'c', 'd'].map((a) => ({ spaceId: '2', authorId: a, at: daysAgo(1) })),
        ...['a', 'b', 'c', 'd'].map((a) => ({ spaceId: '3', authorId: a, at: daysAgo(1) })),
        ...['a', 'b', 'c', 'd'].map((a) => ({ spaceId: '5', authorId: a, at: daysAgo(1) })),
        ...['a', 'b', 'c', 'd'].map((a) => ({ spaceId: '6', authorId: a, at: daysAgo(1) })),
        ...['a', 'b'].map((a) => ({ spaceId: '4', authorId: a, at: daysAgo(1) })),
      ],
      spaces: {
        '1': { key: '~me', type: 'personal', status: 'current' },
        '2': { key: 'OLD', type: 'global', status: 'archived' },
        '3': { key: 'SECRET', type: 'global', status: 'current' },
        '4': { key: 'OPEN', type: 'collaboration', status: 'current' },
        '5': { key: 'ONB', type: 'onboarding', status: 'current' },
        '6': { key: 'SYS', type: 'system', status: 'current' },
      },
      permissions: { '3': userOnlyRead, '4': groupRead },
    });
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'created', spaceKey: 'OPEN' });
  });

  it('accepts a space all licensed users can read (access class), not one only admins can read', async () => {
    installSite({ permissions: { '10': licensedRead, '20': adminsOnlyRead } });
    const out = await handleInstalled(installedEvent(), ctx());
    // Space 20 has more editors, but only admins and named users can read it.
    expect(out).toMatchObject({ outcome: 'created', spaceKey: 'TEAM' });
  });

  it('skips for good when no space qualifies (one editor, or no recent edits)', async () => {
    installSite({ pages: [{ spaceId: '10', authorId: 'a', at: daysAgo(1) }, { spaceId: '10', authorId: 'a', at: daysAgo(2) }, { spaceId: '20', authorId: 'b', at: daysAgo(40) }] });
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'no_space' });
    expect(drafts()).toHaveLength(0);
  });

  it('leaves a retryable state and asks Forge to retry when the create fails', async () => {
    installSite({ draftStatus: 403 });
    const out: any = await handleInstalled(installedEvent(), ctx());
    expect(out.retryOptions).toMatchObject({ retryReason: 'FUNCTION_RETRY_REQUEST' });
    expect(kv.get(MARKER_KEY)).toMatchObject({ state: 'retry_pending' });

    installSite();
    const retried = await handleInstalled(installedEvent({ retryContext: { retryCount: 1 } }), ctx());
    expect(retried).toMatchObject({ outcome: 'created' });
  });

  it('a retry still creates when content orphaned by the failed attempt now shows in search', async () => {
    installSite({ publishStatus: 500 });
    const first: any = await handleInstalled(installedEvent(), ctx());
    expect(first.retryOptions).toBeDefined();
    // The failed attempt left custom content behind; the search index lists it.
    installSite({ existingDiagrams: 4, existingSamplePages: 0 });
    const retried = await handleInstalled(installedEvent({ retryContext: { retryCount: 1 } }), ctx());
    expect(retried).toMatchObject({ outcome: 'created', spaceKey: 'ENG' });
  });

  it('a duplicate first delivery leaves a pending Forge retry alone', async () => {
    installSite({ draftStatus: 503 });
    await handleInstalled(installedEvent(), ctx());
    installSite();
    expect(await handleInstalled(installedEvent(), ctx())).toMatchObject({ outcome: 'in_progress' });
    expect(drafts()).toHaveLength(1);
  });

  it('retries while the app user sees no pages yet, and gives up as no_space on the last attempt', async () => {
    installSite({ pages: [] });
    const first: any = await handleInstalled(installedEvent(), ctx());
    expect(first.retryOptions).toBeDefined();
    expect(kv.has(MARKER_KEY)).toBe(false);
    // The empty search must not have been trusted.
    expect(asAppRequest.mock.calls.some(([u]) => u.startsWith('/wiki/rest/api/search'))).toBe(false);
    const last = await handleInstalled(installedEvent({ retryContext: { retryCount: MAX_RETRIES } }), ctx());
    expect(last).toMatchObject({ outcome: 'skipped', reason: 'no_space' });
  });

  it('decides the holdout only for sites that would get a page', async () => {
    installSite({ pages: [{ spaceId: '10', authorId: 'a', at: daysAgo(1) }] });
    const out = await handleInstalled(installedEvent(), ctx(HOLDOUT_SITE));
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'no_space' });
  });

  it('does nothing without an installContext', async () => {
    installSite();
    const out = await handleInstalled(installedEvent(), {});
    expect(out).toMatchObject({ outcome: 'no_install_context' });
    expect(asAppRequest).not.toHaveBeenCalled();
    expect(kv.size).toBe(0);
  });

  it('stops retrying after the last allowed attempt and records a non-terminal failure', async () => {
    installSite({ draftStatus: 503 });
    const out = await handleInstalled(installedEvent({ retryContext: { retryCount: MAX_RETRIES } }), ctx());
    expect(out).toMatchObject({ outcome: 'failed' });
    expect(kv.get(MARKER_KEY)).toMatchObject({ state: 'failed' });
    expect(sentEvents()).toEqual([expect.objectContaining({ event: 'sample_page_skipped', reason: 'failed' })]);

    // A later delivery may still try again: failed is not terminal.
    installSite();
    expect(await handleInstalled(installedEvent(), ctx())).toMatchObject({ outcome: 'created' });
    expect(drafts()).toHaveLength(2);
  });

  it('does not retry after the page was published, so a late failure cannot make a second page', async () => {
    installSite();
    const kvs = (await import('@forge/kvs')).kvs as any;
    const realSet = kvs.set.getMockImplementation();
    kvs.set.mockImplementation(async (key: string, value: any, options: any) => {
      if (value?.state === 'done') throw new Error('kvs down');
      return realSet(key, value, options);
    });
    const out: any = await handleInstalled(installedEvent(), ctx());
    kvs.set.mockImplementation(realSet);
    expect(out.retryOptions).toBeUndefined();
    expect(out).toMatchObject({ outcome: 'created' });
  });
});

describe('sites that already use another of our apps', () => {
  const asApp = (product: Product) =>
    getAppContext.mockReturnValue({
      appAri: { appId: Object.keys(PRODUCT_BY_APP_ID).find((id) => PRODUCT_BY_APP_ID[id] === product) },
      environmentAri: { environmentId: 'env-1' },
      environmentType: 'PRODUCTION',
    });
  const skipped = () => sentEvents().find((e) => e.event === 'sample_page_skipped');

  it.each([
    ['lite', 'full'],
    ['diagramly', 'full'],
    ['diagramly', 'lite'],
    ['lite', 'diagramly'],
    ['full', 'lite'],
  ] as Array<[Product, Product]>)('a %s install on a site with %s diagrams gets no page', async (installing, other) => {
    asApp(installing);
    installSite({ otherAppDiagrams: { [other]: 5 } });
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'existing_usage' });
    expect(drafts()).toHaveLength(0);
    expect(kv.get(MARKER_KEY)).toMatchObject({ state: 'skipped', reason: 'existing_usage' });
    expect(skipped()).toMatchObject({ reason: 'existing_usage', existing_product: other, existing_via: 'content_type' });
  });

  it('names the installing app itself when the site already has its diagrams', async () => {
    asApp('lite');
    installSite({ existingDiagrams: 2 });
    await handleInstalled(installedEvent(), ctx());
    expect(skipped()).toMatchObject({ reason: 'existing_usage', existing_product: 'lite', existing_via: 'content_type' });
  });

  it('still creates on a new site where our other apps are not installed (their types are rejected)', async () => {
    asApp('lite');
    installSite();
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'created' });
  });

  it('finds diagrams of an app that is no longer installed by their macros on pages', async () => {
    asApp('lite');
    installSite({ macrosOnPages: { 'zenuml-sequence-macro': 3 } });
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'existing_usage' });
    expect(skipped()).toMatchObject({ existing_product: 'full', existing_via: 'macro' });
  });

  it.each([
    ['gpt-diagram-macro', 'diagramly'],
    ['zenuml-graph-macro-lite', 'lite'],
    ['zenuml-graph-macro', 'full_or_diagramly'],
    ['zenuml-embed-macro', 'full_or_diagramly'],
  ])('attributes macro %s to %s', async (macroKey, product) => {
    asApp('lite');
    installSite({ macrosOnPages: { [macroKey]: 1 } });
    await handleInstalled(installedEvent(), ctx());
    expect(skipped()).toMatchObject({ reason: 'existing_usage', existing_product: product, existing_via: 'macro' });
  });

  it('does not count an OpenAPI macro without a suffix, which the AsyncAPI app also uses', async () => {
    asApp('lite');
    installSite({ macrosOnPages: { 'zenuml-openapi-macro': 4 } });
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'created' });
  });

  it('reports another app\'s labelled sample page as an existing sample page, not as usage', async () => {
    // The Lite sample page's diagrams are Lite custom content.
    asApp('diagramly');
    installSite({ existingSamplePages: 1, otherAppDiagrams: { lite: 4 } });
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'existing_sample_page' });
  });

  it.each([
    ['Sample diagrams from ZenUML for Confluence Lite'],
    ['Sample diagrams from ZenUML for Confluence'],
  ])('does not create when another app\'s sample page "%s" is in the trash', async (title) => {
    asApp('diagramly');
    installSite({ samplePageTitles: [title] });
    const out = await handleInstalled(installedEvent(), ctx());
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'existing_sample_page' });
    expect(drafts()).toHaveLength(0);
  });
});

describe('sample page deleted or archived', () => {
  it('is never recreated after the page is removed', async () => {
    installSite();
    await handleInstalled(installedEvent(), ctx());
    await handleRemoved({ eventType: 'avi:confluence:trashed:page', content: { id: 'page-1', type: 'page' } }, ctx());
    expect(kv.get(MARKER_KEY)).toMatchObject({ state: 'done', removed: 'trashed' });
    const again = await handleInstalled(installedEvent(), ctx());
    expect(again).toMatchObject({ outcome: 'already_done' });
    expect(drafts()).toHaveLength(1);
  });

  it('reports the removal of the sample page once, and ignores other pages', async () => {
    installSite();
    await handleInstalled(installedEvent(), ctx());
    fetchMock.mockClear();
    await handleRemoved({ eventType: 'avi:confluence:trashed:page', content: { id: 'other', type: 'page' } }, ctx());
    expect(sentEvents()).toEqual([]);
    await handleRemoved({ eventType: 'avi:confluence:archived:page', content: { id: 'page-1', type: 'page' } }, ctx());
    await handleRemoved({ eventType: 'avi:confluence:trashed:page', content: { id: 'page-1', type: 'page' } }, ctx());
    expect(sentEvents()).toEqual([expect.objectContaining({ event: 'sample_page_removed', removal: 'archived', page_id: 'page-1' })]);
  });

  it('does no Confluence calls for pages on sites without a sample page', async () => {
    await handleRemoved({ eventType: 'avi:confluence:trashed:page', content: { id: 'x', type: 'page' } }, ctx());
    expect(asAppRequest).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('variants', () => {
  it('uses the Lite content type and Lite macro keys on Lite', async () => {
    getAppContext.mockReturnValue({ appAri: { appId: LITE_APP_ID }, environmentAri: { environmentId: 'e' }, environmentType: 'PRODUCTION' });
    installSite();
    await handleInstalled(installedEvent(), ctx());
    const ccTypes = asAppRequest.mock.calls
      .filter(([u, i]) => u === '/wiki/api/v2/custom-content' && i?.method === 'POST')
      .map(([, i]) => JSON.parse(i.body).type);
    expect(new Set(ccTypes)).toEqual(new Set(['ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence']));
    const publish = asAppRequest.mock.calls.find(([u, i]) => u === '/wiki/api/v2/pages/page-1' && i?.method === 'PUT');
    const adf = JSON.parse(JSON.parse(publish![1].body).body.value);
    const keys = adf.content.filter((n: any) => n.type === 'extension').map((n: any) => n.attrs.extensionKey.split('/').pop());
    expect(new Set(keys)).toEqual(new Set(['zenuml-sequence-macro-lite', 'zenuml-graph-macro-lite', 'zenuml-openapi-macro-lite']));
    const usageCql = decodeURIComponent(asAppRequest.mock.calls.find(([u]) => u.startsWith('/wiki/rest/api/search') && !decodeURIComponent(u).includes('label'))![0]);
    expect(usageCql).toContain('ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence');
    expect(usageCql).toContain('ac:com.zenuml.confluence-addon-lite:zenuml-content-graph');
  });
});

describe('page content', () => {
  const published = () => {
    const publish = asAppRequest.mock.calls.find(([u, i]) => u === '/wiki/api/v2/pages/page-1' && i?.method === 'PUT');
    return JSON.parse(JSON.parse(publish![1].body).body.value);
  };
  const ccBodies = () => asAppRequest.mock.calls
    .filter(([u, i]) => u === '/wiki/api/v2/custom-content' && i?.method === 'POST')
    .map(([, i]) => JSON.parse(JSON.parse(i.body).body.value));
  const textOf = (n: any): string => (n.content || []).map((c: any) => c.text || textOf(c)).join('');

  it('gives every diagram a real title that matches its section, with no disclaimer in it', async () => {
    installSite();
    await handleInstalled(installedEvent(), ctx());
    const titles = ccBodies().map((b: any) => b.title);
    expect(titles).toHaveLength(4);
    for (const t of titles) {
      expect(typeof t === 'string' && t.trim().length > 0).toBe(true);
      expect(t).not.toMatch(/untitled|demonstration|\(/i);
    }
    expect(titles).toEqual(['Order Service', 'Idea to Ship', 'Web App Architecture', 'Greeting API']);
  });

  it('draws a neutral system diagram in the Graph sample, not an advert', async () => {
    installSite();
    await handleInstalled(installedEvent(), ctx());
    const graph = ccBodies().find((b: any) => b.diagramType === 'graph');
    const labels = Array.from(String(graph.graphXml).matchAll(/value="([^"]*)"[^>]*vertex="1"/g), (m) => m[1]);
    expect(labels.length).toBeGreaterThanOrEqual(3);
    for (const label of labels) expect(label).not.toMatch(/Diagramly|ZenUML|\btry\b/i);
  });

  it.each([
    ['diagramly', DIAGRAMLY_APP_ID, 'Diagram (Mermaid, PlantUML & ZenUML)'],
    ['lite', LITE_APP_ID, 'Diagram (Mermaid, PlantUML & ZenUML) Lite'],
  ])('tells %s readers how to insert a diagram on their own page', async (_v, appId, macroTitle) => {
    getAppContext.mockReturnValue({ appAri: { appId }, environmentAri: { environmentId: 'e' }, environmentType: 'PRODUCTION' });
    installSite();
    await handleInstalled(installedEvent(), ctx());
    const paragraphs = published().content.filter((n: any) => n.type === 'paragraph').map(textOf);
    expect(paragraphs[1]).toBe(`To add a diagram to any page, type /diagram in the editor and choose "${macroTitle}".`);
  });
});

// Scheduled trigger: Forge calls it per installation with ({ context: { cloudId, moduleKey } }, { installContext }).
describe('sample page for an existing installation (scheduled backfill)', () => {
  const tick = (cloudId = TREATMENT_SITE) =>
    handleBackfill({ context: { cloudId, moduleKey: 'sample-page-backfill-daily' } }, { installContext: `ari:cloud:confluence::site/${cloudId}` });
  const BACKFILL_RULE = 'Backfill batch 1';

  it('does no work when the site already has a marker: one KVS read, no flag, no Confluence call, no event', async () => {
    for (const marker of [
      { state: 'done', pageId: 'p', spaceKey: 'S', createdAt: daysAgo(1) },
      { state: 'skipped', reason: 'existing_usage', at: daysAgo(1) },
      { state: 'failed', attempts: 4, at: daysAgo(1) },
    ]) {
      kv.set(MARKER_KEY, marker);
      installSite();
      const out = await tick();
      expect(out).toMatchObject({ outcome: 'already_done' });
    }
    expect(flagState.users).toHaveLength(0);
    expect(asAppRequest).not.toHaveBeenCalled();
    expect(sentEvents()).toEqual([]);
  });

  it('does nothing and sends no event while the site is not in a backfill rule, even with the flag on for everyone', async () => {
    flagState.rule = 'Everyone';
    installSite();
    const out = await tick();
    expect(out).toMatchObject({ outcome: 'flag_off' });
    expect(asAppRequest).not.toHaveBeenCalled();
    expect(kv.size).toBe(0);
    expect(sentEvents()).toEqual([]);
  });

  it('sends no event when the flag is off', async () => {
    flagState.value = false;
    installSite();
    expect(await tick()).toMatchObject({ outcome: 'flag_off' });
    expect(sentEvents()).toEqual([]);
  });

  it('evaluates the flag for the site with trigger=backfill', async () => {
    flagState.rule = BACKFILL_RULE;
    installSite();
    await tick();
    expect(flagState.users[0]).toMatchObject({
      identifiers: { installContext: `ari:cloud:confluence::site/${TREATMENT_SITE}` },
      attributes: { installContext: `ari:cloud:confluence::site/${TREATMENT_SITE}`, trigger: 'backfill' },
    });
  });

  it('creates the page for a site in a backfill batch with zero usage and records trigger=backfill', async () => {
    flagState.rule = BACKFILL_RULE;
    installSite();
    const out = await tick();
    expect(out).toMatchObject({ outcome: 'created', pageId: 'page-1', spaceKey: 'ENG' });
    expect(drafts()).toHaveLength(1);
    expect(kv.get(MARKER_KEY)).toMatchObject({ state: 'done', pageId: 'page-1' });
    expect(sentEvents()).toEqual([
      expect.objectContaining({
        event: 'sample_page_created',
        trigger: 'backfill',
        group: 'treatment',
        cloud_id: TREATMENT_SITE,
        installation_id: 'installation-9',
        distinct_id: 'installation:installation-9',
      }),
    ]);
    // A second tick is a no-op.
    asAppRequest.mockClear();
    expect(await tick()).toMatchObject({ outcome: 'already_done' });
    expect(asAppRequest).not.toHaveBeenCalled();
  });

  it('skips for good a site with diagrams of any of our apps (existing_usage, trigger=backfill)', async () => {
    flagState.rule = BACKFILL_RULE;
    installSite({ macrosOnPages: { 'zenuml-sequence-macro-lite': 2 } });
    const out = await tick();
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'existing_usage' });
    expect(drafts()).toHaveLength(0);
    expect(kv.get(MARKER_KEY)).toMatchObject({ state: 'skipped', reason: 'existing_usage' });
    expect(sentEvents()).toEqual([expect.objectContaining({ event: 'sample_page_skipped', reason: 'existing_usage', trigger: 'backfill' })]);
  });

  it('applies the same holdout', async () => {
    flagState.rule = BACKFILL_RULE;
    installSite();
    const out = await tick(HOLDOUT_SITE);
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'holdout' });
    expect(drafts()).toHaveLength(0);
    expect(sentEvents()).toEqual([expect.objectContaining({ event: 'sample_page_skipped', reason: 'holdout', group: 'holdout', trigger: 'backfill' })]);
  });

  it('uses key order when no pages are listed, skipping spaces that are not readable and writable team spaces', async () => {
    flagState.rule = BACKFILL_RULE;
    installSite({
      pages: [],
      spaces: {
        '10': { key: 'A-READONLY', type: 'global', status: 'current' },
        '20': { key: 'B-RESTRICTED', type: 'global', status: 'current' },
        '30': { key: 'C-PERSONAL', type: 'personal', status: 'current' },
        '40': { key: 'D-TEAM', type: 'global', status: 'current' },
        '50': { key: 'E-TEAM', type: 'global', status: 'current' },
      },
      permissions: { '10': groupRead, '20': userOnlyRead, '30': groupRead, '40': licensedRead, '50': groupRead },
      writableSpaces: ['20', '30', '40', '50'],
    });
    expect(await tick()).toMatchObject({ outcome: 'created', spaceKey: 'D-TEAM' });
    expect(drafts()).toHaveLength(1);
    expect(JSON.parse(drafts()[0][1].body).spaceId).toBe('40');
  });

  it('prefers a space with one recent editor over an earlier key with none', async () => {
    flagState.rule = BACKFILL_RULE;
    installSite({
      pages: [
        { spaceId: '10', authorId: 'a', at: daysAgo(1) },
        { spaceId: '20', authorId: 'b', at: daysAgo(31) },
      ],
    });
    expect(await tick()).toMatchObject({ outcome: 'created', spaceKey: 'TEAM' });
    expect(sentEvents()).toEqual([
      expect.objectContaining({ event: 'sample_page_created', space_key: 'TEAM', editors_30d: 1 }),
    ]);
  });

  it('prefers the most recently edited space over key order when all pages are older than 30 days', async () => {
    flagState.rule = BACKFILL_RULE;
    installSite({
      pages: [
        { spaceId: '10', authorId: 'a', at: daysAgo(31) },
        { spaceId: '20', authorId: 'b', at: daysAgo(60) },
      ],
    });
    expect(await tick()).toMatchObject({ outcome: 'created', spaceKey: 'TEAM' });
    expect(sentEvents()).toEqual([
      expect.objectContaining({ event: 'sample_page_created', space_key: 'TEAM', editors_30d: 0 }),
    ]);
  });

  it('can choose known activity outside the first 50 keys without listing more pages', async () => {
    flagState.rule = BACKFILL_RULE;
    const spaces = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [
      String(i + 1), { key: `TEAM-${String(i + 1).padStart(2, '0')}`, type: 'global', status: 'current' },
    ]));
    installSite({
      pages: [{ spaceId: '51', authorId: 'a', at: daysAgo(1) }],
      spaces,
      permissions: { '51': groupRead },
    });
    expect(await tick()).toMatchObject({ outcome: 'created', spaceKey: 'TEAM-51' });
    expect(asAppRequest.mock.calls.filter(([url]) => url.startsWith('/wiki/api/v2/pages?sort='))).toHaveLength(1);
  });

  it('shares the five-space check budget between the activity and key lists without rechecking a space', async () => {
    flagState.rule = BACKFILL_RULE;
    const spaces = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [
      String(i + 1), { key: `TEAM-${i + 1}`, type: 'global', status: 'current' },
    ]));
    installSite({
      pages: [{ spaceId: '1', authorId: 'a', at: daysAgo(1) }],
      spaces,
      permissions: { '6': groupRead },
      writableSpaces: ['6'],
    });
    expect(await tick()).toMatchObject({ outcome: 'skipped', reason: 'no_space' });
    const checked = asAppRequest.mock.calls.map(([url]) => url).filter((url) => url.endsWith('/operations'));
    expect(checked).toHaveLength(5);
    expect(new Set(checked).size).toBe(5);
    expect(drafts()).toHaveLength(0);
  });

  it('recovers a legacy batch 1 no_space marker and still publishes at most once on duplicate ticks', async () => {
    flagState.rule = BACKFILL_RULE;
    kv.set(MARKER_KEY, { state: 'skipped', reason: 'no_space', at: daysAgo(1) });
    installSite({ pages: [] });
    const outcomes = await Promise.all([tick(), tick(), tick()]);
    expect(outcomes.filter((out: any) => out.outcome === 'created')).toHaveLength(1);
    expect(drafts()).toHaveLength(1);
    expect(await tick()).toMatchObject({ outcome: 'already_done' });
  });

  it.each(['Everyone', 'Backfill batch 2'])('does not reopen a legacy no_space marker under %s', async (rule) => {
    flagState.rule = rule;
    const legacyMarker = { state: 'skipped', reason: 'no_space', at: daysAgo(1) };
    kv.set(MARKER_KEY, legacyMarker);
    installSite({ pages: [] });
    await tick();
    expect(kv.get(MARKER_KEY)).toEqual(legacyMarker);
    expect(asAppRequest).not.toHaveBeenCalled();
  });

  it('still honors existing usage and the holdout if there are no recent editors', async () => {
    flagState.rule = BACKFILL_RULE;
    const pages = [{ spaceId: '20', authorId: 'a', at: daysAgo(31) }];
    installSite({ pages, existingDiagrams: 1 });
    expect(await tick()).toMatchObject({ outcome: 'skipped', reason: 'existing_usage' });

    kv.clear();
    installSite({ pages });
    expect(await tick(HOLDOUT_SITE)).toMatchObject({ outcome: 'skipped', reason: 'holdout' });
    expect(drafts()).toHaveLength(0);
  });

  it('skips for good, without retrying, a site with no writable team space', async () => {
    flagState.rule = BACKFILL_RULE;
    kv.set(MARKER_KEY, { state: 'skipped', reason: 'no_space', at: daysAgo(1) });
    installSite({ pages: [], writableSpaces: [] });
    const out = await tick();
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'no_space' });
    expect(kv.get(MARKER_KEY)).toMatchObject({ state: 'skipped', reason: 'no_space', spaceSelectionVersion: 2 });
    asAppRequest.mockClear();
    expect(await tick()).toMatchObject({ outcome: 'already_done' });
    expect(asAppRequest).not.toHaveBeenCalled();
  });

  it('retries a failed create on later ticks and stops after the last allowed attempt', async () => {
    flagState.rule = BACKFILL_RULE;
    installSite({ publishStatus: 500 });
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      vi.spyOn(Date, 'now').mockReturnValue(NOW + attempt * 86400000);
      const out = await tick();
      expect(out).toMatchObject({ outcome: 'retry_pending' });
      expect(kv.get(MARKER_KEY)).toMatchObject({ state: 'retry_pending', attempts: attempt });
    }
    vi.spyOn(Date, 'now').mockReturnValue(NOW + (MAX_RETRIES + 1) * 86400000);
    expect(await tick()).toMatchObject({ outcome: 'failed' });
    expect(kv.get(MARKER_KEY)).toMatchObject({ state: 'failed' });
    expect(sentEvents()).toEqual([expect.objectContaining({ event: 'sample_page_skipped', reason: 'failed', trigger: 'backfill' })]);
    vi.spyOn(Date, 'now').mockReturnValue(NOW + (MAX_RETRIES + 2) * 86400000);
    expect(await tick()).toMatchObject({ outcome: 'already_done' });
  });

  it('keeps the attempt count when a tick crashes after taking over a pending retry', async () => {
    flagState.rule = BACKFILL_RULE;
    kv.set(MARKER_KEY, { state: 'retry_pending', at: daysAgo(1), guards: null, attempts: 2 });
    installSite();
    // The tick dies (timeout) right after the takeover: no catch runs.
    asAppRequest.mockImplementation(() => new Promise(() => {}));
    void tick();
    await new Promise((r) => setTimeout(r, 0));
    expect(kv.get(MARKER_KEY)).toMatchObject({ state: 'claimed', attempts: 2 });
  });

  it('leaves a pending Forge retry of the install trigger alone', async () => {
    flagState.rule = BACKFILL_RULE;
    kv.set(MARKER_KEY, { state: 'retry_pending', at: new Date(NOW).toISOString(), guards: null });
    installSite();
    expect(await tick()).toMatchObject({ outcome: 'in_progress' });
    expect(asAppRequest).not.toHaveBeenCalled();
  });

  it('says on the page that the app created it for this site, not that it was just installed', async () => {
    flagState.rule = BACKFILL_RULE;
    installSite();
    await tick();
    const publish = asAppRequest.mock.calls.find(([u, i]) => u === '/wiki/api/v2/pages/page-1' && i?.method === 'PUT');
    const text = JSON.stringify(JSON.parse(JSON.parse(publish![1].body).body.value));
    expect(text).not.toMatch(/when it was installed/);
    expect(text).toMatch(/created by the Diagramly app for this site/);
  });

  it('does nothing on the AsyncAPI app', async () => {
    getAppContext.mockReturnValue({ appAri: { appId: ASYNCAPI_APP_ID }, environmentAri: { environmentId: 'e' }, environmentType: 'PRODUCTION' });
    expect(await tick()).toMatchObject({ outcome: 'unsupported_variant' });
    expect(flagState.users).toHaveLength(0);
  });
});

describe('install trigger events carry the trigger', () => {
  it('sets trigger=installed on created and skipped events and in the flag attributes', async () => {
    installSite();
    await handleInstalled(installedEvent(), ctx());
    expect(flagState.users[0].attributes).toMatchObject({ trigger: 'installed' });
    expect(sentEvents()).toEqual([expect.objectContaining({ event: 'sample_page_created', trigger: 'installed' })]);
  });
});
