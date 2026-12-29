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

const liteMacro = (customContentId: string, localId: string, key = 'zenuml-sequence-macro-lite') => ({
  type: 'extension',
  attrs: {
    extensionType: 'com.atlassian.ecosystem',
    extensionKey: `${LITE_APP_ID}/${ENV_ID}/static/${key}`,
    parameters: { guestParams: { customContentId } },
    localId,
  },
});
const doc = (...content: unknown[]) => JSON.stringify({ type: 'doc', version: 1, content });
const mermaid = (code: string) => JSON.stringify({ diagramType: 'mermaid', mermaidCode: code });

interface Content {
  id: string; type: string; status: string; title: string; pageId: string; version: number; body: string;
  authorId?: string; createdAt?: string; versionAuthorId?: string; versionCreatedAt?: string;
}
interface Page { status: string; spaceId: string; title: string; version: number; adf: string; draft: { title: string; adf: string } | null }

let pages: Record<string, Page>;
let contents: Record<string, Content>;
let mirror: Record<string, { body: string; title: string; contentType: string }>;
let job: Record<string, unknown>;
let reports: any[];
let nextId: number;
/** Content that is not a page but shows a Lite macro, e.g. a blog post. */
let blogPostIds: string[];
/** Lets a test fail or observe one request. Return a status to answer with it. */
let intercept: (method: string, path: string, when: 'before' | 'after') => number | void;

const reply = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body });

const addPage = (id: string, adf: string) => {
  pages[id] = { status: 'current', spaceId: '9', title: `Page ${id}`, version: 1, adf, draft: { title: `Page ${id}`, adf } };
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
        id: page[1], status: isDraft ? 'draft' : stored.status, title: source.title, spaceId: stored.spaceId,
        version: { number: isDraft ? 1 : stored.version }, body: { atlas_doc_format: { value: source.adf } },
      });
    }
    // Confluence refuses to write an archived page; its API docs say this PUT restores a trashed one.
    if (stored.status === 'archived') return reply(404);
    if (body.version.number !== stored.version + 1) return reply(409);
    const adf = body.body.value;
    pages[page[1]] = { status: 'current', spaceId: stored.spaceId, title: body.title, version: body.version.number, adf, draft: { title: body.title, adf } };
    return reply(200, {});
  }
  if (url.pathname === '/wiki/api/v2/spaces') {
    return reply(200, { results: url.searchParams.get('keys') === 'DEMO' ? [{ id: '9', key: 'DEMO' }] : [] });
  }
  if (url.pathname === '/wiki/rest/api/content/search') {
    const keys = [...url.searchParams.get('cql')!.matchAll(/"(zenuml-[a-z-]+)"/g)].map((m) => m[1]);
    const hits = [
      ...Object.keys(pages).filter((id) => keys.some((k) => pages[id].adf.includes(k))).map((id) => ({ id, type: 'page' })),
      ...blogPostIds.map((id) => ({ id, type: 'blogpost' })),
    ];
    // Consecutive responses overlap by one hit, as a live search index can.
    const at = Number(url.searchParams.get('cursor') ?? 0);
    return reply(200, {
      results: hits.slice(Math.max(0, at - 1), at + 2),
      _links: at + 2 < hits.length ? { next: `${url.pathname}?cursor=${at + 2}` } : {},
    });
  }
  const view = (c: Content) => ({
    ...c, version: { number: c.version, authorId: c.versionAuthorId, createdAt: c.versionCreatedAt }, body: { raw: { value: c.body } },
  });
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
  pages = {}; contents = {}; mirror = {}; reports = []; nextId = 9000; blogPostIds = [];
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

describe('who made the diagram', () => {
  it('is recorded on the copy, which Confluence files under the app', async () => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'A-->B', {
      version: 3, authorId: 'maker', createdAt: '2026-01-02T00:00:00.000Z',
      versionAuthorId: 'editor', versionCreatedAt: '2026-03-04T00:00:00.000Z',
    });
    await runConversionTick();
    expect(JSON.parse(fullCopies()[0].body).liteSource).toEqual({
      contentId: '101', version: 3, authorId: 'maker', createdAt: '2026-01-02T00:00:00.000Z',
      versionAuthorId: 'editor', versionCreatedAt: '2026-03-04T00:00:00.000Z',
    });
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

  /** The same JSON with the keys of every object written in the opposite order. */
  const reorder = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(reorder);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).toReversed().map(([k, v]) => [k, reorder(v)]));
  };
  const heading = { type: 'heading', attrs: { level: 1, localId: 'h' }, content: [{ type: 'text', text: 'Plan' }] };
  const published = JSON.parse(doc(heading, liteMacro('101', 'a')));
  const addPublished = (draft: unknown) => {
    addPage('1', JSON.stringify(published));
    addLite('101', 'A-->B');
    pages['1'].draft = { title: 'Page 1', adf: JSON.stringify(draft) };
  };
  const expectUntouched = () => {
    expect(pages['1']).toMatchObject({ version: 1, adf: JSON.stringify(published) });
    expect(fullCopies()).toHaveLength(0);
    expect(lastStats()).toMatchObject({ pagesSucceeded: 0, macrosConverted: 0 });
  };

  it.each([
    ['top-level', { content: published.content, version: published.version, type: published.type }],
    ['nested', { ...published, content: reorder(published.content) }],
  ])('converts a page whose draft differs only in %s key order', async (_what, draft) => {
    addPublished(draft);
    expect(pages['1'].draft!.adf).not.toBe(pages['1'].adf);
    await runConversionTick();
    expect(referencedIds('1')).toEqual([fullCopies()[0].id]);
    expect(lastStats()).toMatchObject({ pagesSucceeded: 1, pagesSkippedUnpublishedEdits: 0, macrosConverted: 1 });
  });

  const [title, macro] = published.content;
  it.each([
    ['array order', { ...published, content: [macro, title] }],
    ['text', { ...published, content: [{ ...title, content: [{ type: 'text', text: 'Plans' }] }, macro] }],
    ['attribute', { ...published, content: [{ ...title, attrs: { ...title.attrs, level: 2 } }, macro] }],
    ['extra key', { ...published, content: [{ ...title, marks: [] }, macro] }],
    ['missing key', { ...published, content: [{ ...title, attrs: { level: 1 } }, macro] }],
  ])('leaves a page alone when its draft differs in %s', async (_what, draft) => {
    addPublished(reorder(draft));
    await runConversionTick();
    expectUntouched();
    expect(lastStats()).toMatchObject({ pagesSkippedUnpublishedEdits: 1 });
  });

  it.each([
    ['draft', () => { pages['1'].draft!.adf = 'not json'; }],
    ['published body', () => { pages['1'].adf = 'not json'; }],
  ])('writes nothing when the %s cannot be parsed', async (_what, corrupt) => {
    addPublished(published);
    corrupt();
    const before = JSON.stringify([pages, contents]);
    await runConversionTick();
    expect(JSON.stringify([pages, contents])).toBe(before);
    expect(lastStats()).toMatchObject({ pagesFailed: 1, pagesSucceeded: 0, macrosConverted: 0 });
  });

  it('does not publish when the draft becomes unreadable while the copies are made, and a retry reuses the copy', async () => {
    addPublished(published);
    intercept = (method, _path, when) => {
      if (method === 'POST' && when === 'after') pages['1'].draft!.adf = 'not json';
    };
    await runConversionTick();
    expect(pages['1']).toMatchObject({ version: 1, adf: JSON.stringify(published) });
    expect(fullCopies()).toHaveLength(1);
    expect(lastStats()).toMatchObject({ pagesFailed: 1, pagesSucceeded: 0, macrosConverted: 0 });
    pages['1'].draft!.adf = pages['1'].adf;
    await runConversionTick();
    expect(fullCopies()).toHaveLength(1);
    expect(referencedIds('1')).toEqual([fullCopies()[0].id]);
  });

  /** What Confluence appends to a draft when somebody presses Enter after the last macro. */
  const emptyLine = { type: 'paragraph', attrs: { localId: '68dcfd9d1614' } };
  const plus = (...nodes: unknown[]) => ({ ...published, content: [...published.content, ...nodes] });

  it.each([
    ['a bare paragraph', { type: 'paragraph' }],
    ['a paragraph with an editor localId', emptyLine],
    ['a paragraph with an empty content list', { ...emptyLine, content: [] }],
  ])('converts a page whose draft only adds %s at the end', async (_what, extra) => {
    addPublished(plus(extra));
    await runConversionTick();
    expect(referencedIds('1')).toEqual([fullCopies()[0].id]);
    expect(lastStats()).toMatchObject({ pagesSucceeded: 1, pagesSkippedUnpublishedEdits: 0, macrosConverted: 1 });
  });

  const emptyPublishedLine = { type: 'paragraph', attrs: { localId: 'p' } };
  it.each([
    ['ends with typed text', plus({ type: 'paragraph', content: [{ type: 'text', text: 'note' }] })],
    ['ends with a space', plus({ type: 'paragraph', content: [{ type: 'text', text: ' ' }] })],
    ['ends with a line break', plus({ type: 'paragraph', content: [{ type: 'hardBreak' }] })],
    ['ends with a formatted empty line', plus({ type: 'paragraph', marks: [{ type: 'alignment', attrs: { align: 'center' } }] })],
    ['ends with an empty line with another attribute', plus({ type: 'paragraph', attrs: { localId: 'p', foo: 1 } })],
    ['ends with an empty heading', plus({ type: 'heading', attrs: { level: 1 } })],
    ['ends with a divider', plus({ type: 'rule' })],
    ['ends with two empty lines', plus(emptyLine, emptyLine)],
    ['adds an empty line at the start', { ...published, content: [emptyLine, ...published.content] }],
    ['adds an empty line and edits the text above', {
      ...published,
      content: [{ ...heading, content: [{ type: 'text', text: 'Plans' }] }, published.content[1], emptyLine],
    }],
    ['replaces the last block with an empty line', { ...published, content: [published.content[0], emptyLine] }],
  ])('leaves a page alone when its draft %s', async (_what, draft) => {
    addPublished(draft);
    await runConversionTick();
    expectUntouched();
    expect(lastStats()).toMatchObject({ pagesSkippedUnpublishedEdits: 1 });
  });

  it('leaves a page alone when the draft removed the published empty last line', async () => {
    addPage('1', doc(liteMacro('101', 'a'), emptyPublishedLine));
    addLite('101', 'A-->B');
    pages['1'].draft = { title: 'Page 1', adf: doc(liteMacro('101', 'a')) };
    await runConversionTick();
    expect(pages['1'].version).toBe(1);
    expect(lastStats()).toMatchObject({ pagesSkippedUnpublishedEdits: 1, macrosConverted: 0 });
  });

  it('leaves a page alone when its draft adds an empty line and renames the page', async () => {
    addPublished(plus(emptyLine));
    pages['1'].draft!.title = 'New title';
    await runConversionTick();
    expectUntouched();
    expect(lastStats()).toMatchObject({ pagesSkippedUnpublishedEdits: 1 });
  });

  it('publishes when only the key order of the draft changes while the copies are made', async () => {
    addPublished(published);
    intercept = (method, _path, when) => {
      if (method === 'POST' && when === 'after') pages['1'].draft!.adf = JSON.stringify(reorder(published));
    };
    await runConversionTick();
    expect(referencedIds('1')).toEqual([fullCopies()[0].id]);
    expect(lastStats()).toMatchObject({ pagesSucceeded: 1, macrosConverted: 1 });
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

describe('a job for a whole space', () => {
  /** Runs ticks the way the backend hands the job out until it is finished. */
  async function runJob(): Promise<{ status: string; stats: Record<string, number>; ticks: number }> {
    const stats: Record<string, number> = {};
    for (let ticks = 1; ticks <= 20; ticks += 1) {
      await runConversionTick();
      const report = reports.at(-1);
      for (const [k, v] of Object.entries(report.stats)) if (typeof v === 'number') stats[k] = (stats[k] ?? 0) + v;
      if (report.status !== 'requeue') return { status: report.status, stats, ticks };
      job = {
        ...job,
        pageIds: job.pageIds ?? report.pageIds ?? null,
        pageOffset: ((job.pageOffset as number) ?? 0) + report.pagesProcessed,
      };
    }
    throw new Error('the job never finished');
  }
  const spaceJob = (over = {}) => ({ id: 'job-1', spaceKey: 'DEMO', pageIds: null, dryRun: false, requestSource: 'test', pageBatchLimit: 2, ...over });
  const fillSpace = () => {
    for (const id of ['1', '2', '3', '4', '5']) {
      addPage(id, doc(liteMacro(`10${id}`, id)));
      addLite(`10${id}`, `A-->B${id}`, { pageId: id });
    }
  };

  it('counts each page once in a dry run, and the real run matches', async () => {
    fillSpace();
    job = spaceJob({ dryRun: true });
    const planned = await runJob();
    expect(planned.stats).toMatchObject({ pagesTotal: 5, pagesSucceeded: 5, macrosConverted: 5 });
    expect(fullCopies()).toHaveLength(0);
    job = spaceJob();
    expect(await runJob()).toEqual(planned);
    expect(fullCopies()).toHaveLength(5);
  });

  it('reaches the pages behind a full batch it could not convert', async () => {
    fillSpace();
    for (const id of ['1', '2']) pages[id].draft = { title: 'Edited', adf: pages[id].adf };
    job = spaceJob();
    const { status, stats } = await runJob();
    expect(status).toBe('done');
    expect(stats).toMatchObject({ pagesTotal: 5, pagesSkippedUnpublishedEdits: 2, pagesSucceeded: 3, macrosConverted: 3 });
  });

  it('reports what happened to each page, with its version before and after', async () => {
    fillSpace();
    addPage('6', doc({ type: 'paragraph' }, liteMacro('999', 'gone')));
    pages['1'].version = 7;
    pages['2'].draft = { title: 'Edited', adf: pages['2'].adf };
    pages['3'].status = 'archived';
    intercept = (method, path, when) => (method === 'PUT' && path.includes('/pages/4') && when === 'after' ? 500 : undefined);
    job = spaceJob();
    await runJob();
    expect(reports.map((r) => r.pageResults)).toEqual([
      [['1', 'pagesSucceeded', 7, 8], ['2', 'pagesSkippedUnpublishedEdits', 1, null]],
      // Page 4 was published but the answer got lost: the version before is still on record.
      [['3', 'pagesSkippedNotCurrent', null, null], ['4', 'pagesFailed', 1, null]],
      [['5', 'pagesSucceeded', 1, 2], ['6', 'pagesNothingToConvert', 1, null]],
    ]);
  });

  it('reports a dry run page without a version after', async () => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'A-->B');
    job = spaceJob({ dryRun: true });
    await runJob();
    expect(reports.at(-1).pageResults).toEqual([['1', 'pagesSucceeded', 1, null]]);
  });

  it('counts what stays on Lite, including pages with nothing to convert', async () => {
    addPage('1', doc(liteMacro('101', 'a')));
    addLite('101', 'A-->B');
    addPage('2', doc(liteMacro('101', 'b', 'zenuml-embed-macro-lite')));
    addPage('3', doc(liteMacro('101', 'c', 'zenuml-asyncapi-macro-lite')));
    // A macro inserted before the move to Forge keeps this older shape.
    addPage('4', doc({ type: 'extension', attrs: { extensionType: 'com.atlassian.confluence.macro.core', extensionKey: 'zenuml-sequence-macro-lite' } }));
    blogPostIds = ['77'];
    job = spaceJob();
    const { status, stats } = await runJob();
    expect(status).toBe('done');
    expect(stats).toMatchObject({
      pagesTotal: 4, pagesSucceeded: 1, pagesNothingToConvert: 3, pagesFailed: 0, contentSkippedNotPage: 1,
      macrosConverted: 1, macrosSkippedEmbed: 1, macrosSkippedAsyncApi: 1, macrosSkippedConnectFormat: 1,
    });
  });

  it.each([
    ['between two ticks', 'PUT', '2'],
    ['while its copy is made', 'POST', '3'],
  ])('leaves a listed page alone when it moves to another space %s', async (_what, method, copies) => {
    fillSpace();
    job = spaceJob();
    // Page 3 is in the second batch.
    let seen = 0;
    intercept = (m, _path, when) => {
      if (m === method && when === 'after') { seen += 1; if (seen === Number(copies)) pages['3'].spaceId = '10'; }
    };
    const { status, stats } = await runJob();
    expect(status).toBe('done');
    expect(pages['3']).toMatchObject({ version: 1, spaceId: '10', adf: doc(liteMacro('103', '3')) });
    expect(stats).toMatchObject({ pagesTotal: 5, pagesSkippedMovedAway: 1, pagesSucceeded: 4, pagesFailed: 0, macrosConverted: 4 });
  });

  it.each(['/content/search', '/api/v2/spaces'])('fails the job when %s does not answer', async (endpoint) => {
    fillSpace();
    intercept = (_method, path) => (path.includes(endpoint) ? 500 : undefined);
    job = spaceJob();
    expect((await runJob()).status).toBe('failed');
  });
});
