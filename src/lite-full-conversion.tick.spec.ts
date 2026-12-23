import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Runs the whole scheduled tick against an in-memory Confluence, so each test
 * states what the customer's page and diagrams look like afterwards.
 * All ids, titles and diagrams are synthetic.
 */
const h = vi.hoisted(() => ({
  requestConfluence: vi.fn(),
  invokeRemote: vi.fn(),
}));
vi.mock('@forge/api', () => ({
  default: { asApp: () => ({ requestConfluence: h.requestConfluence }) },
  invokeRemote: h.invokeRemote,
  route: (parts: TemplateStringsArray, ...values: string[]) =>
    parts.reduce((out, part, i) => out + part + (i < values.length ? encodeURIComponent(values[i]) : ''), ''),
}));

import { LITE_APP_ID, collectLiteExtensions, runConversionTick } from './lite-full-conversion';

const LITE_TYPE = 'ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence';
const FULL_TYPE = 'ac:com.zenuml.confluence-addon:zenuml-content-sequence';
const ENV_ID = '11111111-2222-3333-4444-555555555555';
const FULL_APP_ID = 'd9e4002b-120b-426b-834b-402a4a5adce7';

const liteMacro = (customContentId: string, localId: string) => ({
  type: 'extension',
  attrs: {
    extensionType: 'com.atlassian.ecosystem',
    extensionKey: `${LITE_APP_ID}/${ENV_ID}/static/zenuml-sequence-macro-lite`,
    parameters: { guestParams: { customContentId } },
    localId,
  },
});
const doc = (...content: unknown[]) => JSON.stringify({ type: 'doc', version: 1, content });
const mermaid = (code: string) => JSON.stringify({ diagramType: 'mermaid', mermaidCode: code });

interface Content { id: string; type: string; status: string; title: string; pageId: string; version: number; body: string }
interface Page { status: string; title: string; version: number; adf: string; draft: { title: string; adf: string } | null }

let pages: Record<string, Page>;
let contents: Record<string, Content>;
let mirror: Record<string, { body: string; title: string; contentType: string }>;
let job: Record<string, unknown>;
let reports: any[];
let nextId: number;
/** Lets a test fail or observe one request. Return a status to answer with it. */
let intercept: (method: string, path: string, when: 'before' | 'after') => number | void;

const reply = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body });

const addPage = (id: string, adf: string) => {
  pages[id] = { status: 'current', title: `Page ${id}`, version: 1, adf, draft: { title: `Page ${id}`, adf } };
};
const addLite = (id: string, code: string, over: Partial<Content> = {}) => {
  contents[id] = { id, type: LITE_TYPE, status: 'current', title: `Diagram ${id}`, pageId: '1', version: 1, body: mermaid(code), ...over };
  mirror[id] = { body: contents[id].body, title: contents[id].title, contentType: contents[id].type };
};
const fullCopies = () => Object.values(contents).filter((c) => c.type === FULL_TYPE);
const referencedIds = (pageId: string) =>
  JSON.parse(pages[pageId].adf).content.map((n: any) => n.attrs?.parameters?.guestParams?.customContentId).filter(Boolean);
const lastStats = () => reports.at(-1).stats;

function answer(method: string, path: string, body: any) {
  const url = new URL(`https://site${path}`);
  const page = /^\/wiki\/api\/v2\/pages\/(\d+)$/.exec(url.pathname);
  if (page) {
    const stored = pages[page[1]];
    if (!stored) return reply(404);
    if (method === 'GET') {
      const isDraft = url.searchParams.get('get-draft') === 'true';
      if (isDraft && (!stored.draft || stored.status === 'archived')) return reply(404);
      const source = isDraft ? stored.draft! : stored;
      return reply(200, {
        id: page[1], status: isDraft ? 'draft' : stored.status, title: source.title, spaceId: '9',
        version: { number: isDraft ? 1 : stored.version }, body: { atlas_doc_format: { value: source.adf } },
      });
    }
    // Confluence refuses to write an archived page; its API docs say this PUT restores a trashed one.
    if (stored.status === 'archived') return reply(404);
    if (body.version.number !== stored.version + 1) return reply(409);
    const adf = body.body.value;
    pages[page[1]] = { status: 'current', title: body.title, version: body.version.number, adf, draft: { title: body.title, adf } };
    return reply(200, {});
  }
  const view = (c: Content) => ({ ...c, version: { number: c.version }, body: { raw: { value: c.body } } });
  const children = /^\/wiki\/api\/v2\/pages\/(\d+)\/custom-content$/.exec(url.pathname);
  if (children) {
    // One record per response, so a reader that ignores the cursor misses copies.
    const all = Object.values(contents).filter((c) => c.pageId === children[1] && c.type === url.searchParams.get('type'));
    const at = Number(url.searchParams.get('cursor') ?? 0);
    return reply(200, {
      results: all.slice(at, at + 1).map(view),
      _links: at + 1 < all.length ? { next: `${url.pathname}?cursor=${at + 1}` } : {},
    });
  }
  const one = /^\/wiki\/api\/v2\/custom-content\/(\d+)$/.exec(url.pathname);
  if (one) return contents[one[1]] ? reply(200, view(contents[one[1]])) : reply(404);
  if (url.pathname === '/wiki/api/v2/custom-content' && method === 'POST') {
    const id = String(nextId++);
    contents[id] = { id, type: body.type, status: 'current', title: body.title, pageId: body.pageId, version: 1, body: body.body.value };
    return reply(200, { id });
  }
  throw new Error(`unexpected ${method} ${path}`);
}

beforeEach(() => {
  pages = {}; contents = {}; mirror = {}; reports = []; nextId = 9000;
  intercept = () => {};
  job = { id: 'job-1', spaceKey: null, pageIds: ['1'], dryRun: false, requestSource: 'test' };
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  h.requestConfluence.mockImplementation(async (path: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? 'GET';
    const early = intercept(method, path, 'before');
    if (early) return reply(early);
    const result = answer(method, path, init?.body ? JSON.parse(init.body) : undefined);
    const late = intercept(method, path, 'after');
    return late ? reply(late) : result;
  });
  h.invokeRemote.mockImplementation(async (_remote: string, init: { path: string; body: string }) => {
    const body = JSON.parse(init.body);
    if (init.path === '/conversion/claim') return reply(200, { job, app: { appId: FULL_APP_ID, environmentId: ENV_ID, environmentType: 'PRODUCTION' } });
    if (init.path === '/conversion/bodies') return reply(200, { contents: Object.fromEntries(body.contentIds.filter((id: string) => mirror[id]).map((id: string) => [id, mirror[id]])) });
    reports.push(body);
    return reply(200, {});
  });
});

describe('a clean page', () => {
  it('gets one Full copy and no Lite macro', async () => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'A-->B');
    await runConversionTick();
    expect(fullCopies()).toHaveLength(1);
    expect(referencedIds('1')).toEqual([fullCopies()[0].id]);
    expect(collectLiteExtensions(JSON.parse(pages['1'].adf))).toHaveLength(0);
    expect(contents['101'].body).toBe(mermaid('A-->B'));
    expect(lastStats()).toMatchObject({ pagesSucceeded: 1, macrosConverted: 1 });
  });
});

describe('unpublished edits', () => {
  it.each([
    ['body', { title: 'Page 1', adf: doc({ type: 'paragraph' }) }],
    ['title', { title: 'New title', adf: doc(liteMacro('101', 'a')) }],
  ])('leaves a page alone when its draft has a different %s', async (_what, draft) => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'A-->B');
    pages['1'].draft = draft;
    await runConversionTick();
    expect(pages['1']).toMatchObject({ version: 1, draft });
    expect(fullCopies()).toHaveLength(0);
    expect(lastStats()).toMatchObject({ pagesSkippedUnpublishedEdits: 1, pagesSucceeded: 0, macrosConverted: 0 });
  });

  it('leaves a page alone when its draft cannot be read', async () => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'A-->B');
    pages['1'].draft = null;
    await runConversionTick();
    expect(pages['1'].version).toBe(1);
    expect(fullCopies()).toHaveLength(0);
    expect(lastStats()).toMatchObject({ pagesFailed: 1 });
  });

  it('does not publish when someone starts editing while the copies are made', async () => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'A-->B');
    const draft = { title: 'Page 1', adf: doc({ type: 'paragraph' }) };
    intercept = (method, _path, when) => {
      if (method === 'POST' && when === 'after') pages['1'].draft = draft;
    };
    await runConversionTick();
    expect(pages['1']).toMatchObject({ version: 1, draft });
    expect(lastStats()).toMatchObject({ pagesSkippedUnpublishedEdits: 1, macrosConverted: 0 });
  });

  it('counts a page published by someone else at the last moment as skipped, not failed', async () => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'A-->B');
    intercept = (method, _path, when) => {
      if (method === 'PUT' && when === 'before') pages['1'].version = 2;
    };
    await runConversionTick();
    expect(pages['1'].version).toBe(2);
    expect(lastStats()).toMatchObject({ pagesSkippedUnpublishedEdits: 1, pagesFailed: 0, macrosConverted: 0 });
  });
});

describe('a page that is no longer current', () => {
  const states: [string, () => void][] = [
    ['archived', () => { pages['1'].status = 'archived'; }],
    ['trashed', () => { pages['1'].status = 'trashed'; }],
    ['deleted', () => { delete pages['1']; }],
  ];

  it.each(states)('is skipped and counted when it is %s before its turn', async (_what, leave) => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'A-->B', { pageId: '2' });
    leave();
    const before = JSON.stringify(pages);
    await runConversionTick();
    expect(JSON.stringify(pages)).toBe(before);
    expect(fullCopies()).toHaveLength(0);
    expect(lastStats()).toMatchObject({ pagesSkippedNotCurrent: 1, pagesFailed: 0, pagesSucceeded: 0, macrosConverted: 0 });
    expect(reports.at(-1).status).toBe('done');
  });

  it.each(states)('is not written when it is %s while the copies are made', async (_what, leave) => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'A-->B', { pageId: '2' });
    let before = '';
    intercept = (method, _path, when) => {
      if (method === 'POST' && when === 'after') { leave(); before = JSON.stringify(pages); }
    };
    await runConversionTick();
    expect(JSON.stringify(pages)).toBe(before);
    expect(lastStats()).toMatchObject({ pagesSkippedNotCurrent: 1, pagesFailed: 0, pagesSucceeded: 0, macrosConverted: 0 });
  });
});

describe('diagram source', () => {
  it('copies the version Confluence has now, not an older mirrored one', async () => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'OLD-->OLD');
    contents['101'] = { ...contents['101'], version: 2, title: 'New name', body: mermaid('NEW-->NEW') };
    await runConversionTick();
    expect(JSON.parse(fullCopies()[0].body)).toMatchObject({ diagramType: 'mermaid', mermaidCode: 'NEW-->NEW' });
    expect(fullCopies()[0].title).toBe('New name');
  });

  it('keeps the Lite macro when this site has no such diagram, even if the mirror does', async () => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'A-->B');
    delete contents['101'];
    await runConversionTick();
    expect(pages['1'].version).toBe(1);
    expect(fullCopies()).toHaveLength(0);
    expect(lastStats()).toMatchObject({ macrosSkippedBodyMissing: 1, macrosConverted: 0 });
  });

  it.each([
    ['trashed', { status: 'trashed' }],
    ['not a diagram object', { body: 'not json' }],
  ])('keeps the Lite macro when the source is %s', async (_what, over) => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'A-->B', over);
    await runConversionTick();
    expect(fullCopies()).toHaveLength(0);
    expect(lastStats()).toMatchObject({ macrosSkippedBodyMissing: 1, macrosConverted: 0 });
  });
});

describe('retry after a failure', () => {
  it.each([
    ['the page update failed', 'PUT', 'before'],
    ['the create response was lost', 'POST', 'after'],
  ])('makes no second copy when %s', async (_what, failing, at) => {
    addPage('1', doc(liteMacro('101', 'a'), liteMacro('102', 'b')));
    addLite('101', 'A-->B');
    addLite('102', 'C-->D');
    intercept = (method, _path, when) => (method === failing && when === at ? 500 : undefined);
    await runConversionTick();
    expect(lastStats()).toMatchObject({ pagesFailed: 1, macrosConverted: 0 });
    intercept = () => {};
    await runConversionTick();
    expect(fullCopies()).toHaveLength(2);
    expect(referencedIds('1').sort()).toEqual(fullCopies().map((c) => c.id).sort());
  });

  it('does not reuse a copy of an older Lite version', async () => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'A-->B');
    intercept = (method) => (method === 'PUT' ? 500 : undefined);
    await runConversionTick();
    contents['101'] = { ...contents['101'], version: 2, body: mermaid('A-->C') };
    intercept = () => {};
    await runConversionTick();
    expect(JSON.parse(contents[referencedIds('1')[0]].body).mermaidCode).toBe('A-->C');
  });

  it('keeps two macros that share one Lite diagram on one Full diagram', async () => {
    addPage('1', doc(liteMacro('101', 'a'), liteMacro('101', 'b')));
    addLite('101', 'A-->B');
    await runConversionTick();
    expect(fullCopies()).toHaveLength(1);
    expect(referencedIds('1')).toEqual([fullCopies()[0].id, fullCopies()[0].id]);
    expect(lastStats()).toMatchObject({ macrosConverted: 2 });
  });
});

describe('dry run', () => {
  it('reports the counts of the real run and writes nothing', async () => {
    addPage('1', doc(liteMacro('101', 'a'), liteMacro('102', 'b'), liteMacro('103', 'c')));
    addPage('2', doc(liteMacro('101', 'd')));
    addLite('101', 'A-->B');
    addLite('102', 'C-->D', { type: 'ac:other-app:thing' });
    pages['2'].draft = { title: 'Page 2', adf: doc({ type: 'paragraph' }) };
    job = { ...job, pageIds: ['1', '2'], dryRun: true };
    const before = JSON.stringify([pages, contents]);
    await runConversionTick();
    expect(JSON.stringify([pages, contents])).toBe(before);
    const planned = lastStats();
    job = { ...job, dryRun: false };
    await runConversionTick();
    expect(planned).toEqual({ ...lastStats(), dryRun: true });
    expect(planned).toMatchObject({ macrosConverted: 1, macrosSkippedUnknownKey: 1, macrosSkippedBodyMissing: 1, pagesSkippedUnpublishedEdits: 1 });
  });
});
