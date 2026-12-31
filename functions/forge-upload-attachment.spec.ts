import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';

import { onRequest } from './forge-upload-attachment';

// A minimal but magic-byte-valid PNG (the 8-byte signature is enough for the
// handler's PNG check; the body isn't rendered anywhere).
const PNG_BASE64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');

const FORGE_CONTEXT = {
  accountId: 'publisher',
  cloudId: 'cloud-1',
  apiBaseUrl: 'https://api.atlassian.com/ex/confluence/cloud-1',
  forgeAppId: 'app-1',
};
const FORGE_DATA = { forgeContext: FORGE_CONTEXT };

function makeRequest(payload: any, headers: Record<string, string> = {}) {
  return new Request('https://example.com/forge-upload-attachment', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forge-oauth-system': 'sys-token',
      'x-forge-oauth-user': 'user-token',
      ...headers,
    },
    body: JSON.stringify(payload),
  });
}

function fetchResponse(status: number, body = '') {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  } as unknown as Response;
}

const basePayload = {
  pageId: '12345',
  attachmentName: 'zenuml-456.png',
  hash: 'deadbeef|sequence|itxt:v1',
  versionNumber: 1,
  pngBase64: PNG_BASE64,
};

async function readJson(res: Response) {
  return JSON.parse(await res.text());
}

describe('forge-upload-attachment', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  // The lookup of the page that holds the diagram: this page unless a test says
  // otherwise. Kept out of fetchMock, which counts the calls of the write.
  let homeLookup: (url: string) => Response | undefined;

  beforeEach(() => {
    fetchMock = vi.fn();
    homeLookup = () => Response.json({ pageId: '12345' });
    vi.stubGlobal('fetch', async (url: string, init: any) =>
      (String(url).includes('/api/v2/custom-content/') ? homeLookup(String(url)) : undefined) ?? fetchMock(url, init));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Route requests by URL/method so tests don't depend on call ordering.
  function routeFetch(handlers: {
    read?: Response;
    upload?: Response;
    put?: Response;
  }) {
    fetchMock.mockImplementation((url: string, init: any) => {
      const method = init?.method ?? 'GET';
      // Analytics (#392) rides the same global fetch — always ack it, or a test
      // routing a 4xx to the upload leg would also fail the Mixpanel POST and
      // swallow the very event it is asserting on.
      if (String(url).includes('api.mixpanel.com')) return Promise.resolve(fetchResponse(200, '{}'));
      if (method === 'GET') return Promise.resolve(handlers.read ?? fetchResponse(200, '{}'));
      if (method === 'PUT') return Promise.resolve(handlers.put ?? fetchResponse(200, '{}'));
      // POST upload
      return Promise.resolve(handlers.upload ?? fetchResponse(200, JSON.stringify({ results: [{ id: 'att-new-1' }] })));
    });
  }

  describe('page backup rule', () => {
    const json = { ...basePayload, attachmentName: 'zenuml-456.json', contentType: 'application/json', hash: 'snapshot-v1-cc2' };
    const answers = (over: Record<string, unknown> = {}) => {
      const all: Record<string, unknown> = {
        '/api/v2/pages/12345': { status: 'current', spaceId: '7' },
        '/api/v2/pages/200': { spaceId: '7' },
        '/api/v2/pages/12345/operations': { operations: [{ operation: 'update', targetType: 'page' }] },
        '/api/v2/pages/200/restriction-state': { state: 'OPEN' },
        '/api/v2/pages/200/ancestors?limit=250': { results: [{ id: '1', type: 'page' }], _links: {} },
        '/api/v2/pages/1/restriction-state': { state: 'OPEN' },
        ...over,
      };
      fetchMock.mockImplementation(async (url: string, init: any = {}) => {
        if (init.method === 'POST') return Response.json({ results: [{ id: 'att-1' }] });
        if (init.method === 'PUT') return Response.json({});
        const answer = all[String(url).replace(FORGE_CONTEXT.apiBaseUrl, '')];
        return answer === undefined ? new Response('{}', { status: 404 }) : Response.json(answer);
      });
    };
    const run = async (payload: any) => readJson(await onRequest({ request: makeRequest(payload), data: FORGE_DATA } as any));
    const writes = () => fetchMock.mock.calls.filter(([, init]) => ['POST', 'PUT'].includes(init?.method));
    beforeEach(() => { homeLookup = () => Response.json({ pageId: '200' }); });

    it('writes a diagram of another page while editing this page', async () => {
      answers();
      expect(await run({ ...json, editing: true })).toMatchObject({ ok: true });
      const checks = fetchMock.mock.calls.filter(([url]) => /operations|restriction-state|ancestors/.test(url));
      expect(checks).toHaveLength(4);
      expect(checks.every(([, init]) => init.headers.Authorization === 'Bearer user-token')).toBe(true);
    });

    it('checks the current version author against the invocation identity for a reader', async () => {
      answers({ '/api/v2/pages/12345': { spaceId: '7', version: { authorId: 'other' } } });
      expect(await run({ ...json, accountId: 'other' })).toMatchObject({ ok: false, status: 403 });
      expect(writes()).toEqual([]);
      answers({ '/api/v2/pages/12345': { spaceId: '7', version: { authorId: 'publisher' } } });
      expect(await run(json)).toMatchObject({ ok: true });
    });

    it('requires edit permission and an open source for the publisher', async () => {
      const published = { '/api/v2/pages/12345': { spaceId: '7', version: { authorId: 'publisher' } } };
      answers({ ...published, '/api/v2/pages/12345/operations': { operations: [] } });
      expect(await run(json)).toMatchObject({ ok: false, status: 403 });
      answers({ ...published, '/api/v2/pages/200/restriction-state': { state: 'VIEW_RESTRICTED' } });
      expect(await run(json)).toMatchObject({ ok: false, status: 403 });
      expect(writes()).toEqual([]);
    });

    it.each([
      ['the user cannot edit this page', { '/api/v2/pages/12345/operations': { operations: [{ operation: 'read', targetType: 'page' }] } }],
      ['the other page limits who can view it', { '/api/v2/pages/200/restriction-state': { state: 'VIEW_RESTRICTED' } }],
      ['a page above it limits who can view it', { '/api/v2/pages/1/restriction-state': { state: 'VIEW_RESTRICTED' } }],
      ['the diagram page is in another space', { '/api/v2/pages/200': { spaceId: '8' } }],
    ])('writes nothing when %s', async (_name, over) => {
      answers({ '/api/v2/pages/12345': { spaceId: '7', version: { authorId: 'publisher' } }, ...over });
      expect(await run(json)).toMatchObject({ ok: false, status: 403 });
      // An image refusal is a 409: an older app version stops the page's other image backups on a 403.
      expect(await run(basePayload)).toMatchObject({ ok: false, status: 409 });
      expect(writes()).toEqual([]);
    });

    it.each([
      ['the edit permission cannot be read', { '/api/v2/pages/12345/operations': undefined }],
      ['the limits cannot be read', { '/api/v2/pages/200/restriction-state': undefined }],
      ['this page has no space in the answer', { '/api/v2/pages/12345': { version: { authorId: 'publisher' } } }],
      ['the diagram page has no space in the answer', { '/api/v2/pages/200': {} }],
    ])('writes nothing, without calling it a refusal, when %s', async (_name, over) => {
      answers({ '/api/v2/pages/12345': { spaceId: '7', version: { authorId: 'publisher' } }, ...over });
      expect(await run(json)).toMatchObject({ ok: false, status: 502 });
      expect(await run(basePayload)).toMatchObject({ ok: false, status: 502 });
      expect(writes()).toEqual([]);
    });

    it.each([
      ['429', () => new Response('{}', { status: 429 }), 429],
      ['503', () => new Response('{}', { status: 503 }), 502],
      ['404', () => new Response('{}', { status: 404 }), 502],
    ])('writes nothing and passes on no refusal when the diagram record answers %s', async (_name, answer, status) => {
      answers();
      homeLookup = answer;
      expect(await run(json)).toMatchObject({ ok: false, status });
      expect(await run(basePayload)).toMatchObject({ ok: false, status });
      expect(writes()).toEqual([]);
    });

    it('answers 429 when a limit lookup is rate limited', async () => {
      answers();
      const answered = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url: string, init: any) => (url.endsWith('/pages/200/restriction-state')
        ? new Response('{}', { status: 429 }) : answered(url, init)));
      expect(await run({ ...json, editing: true })).toMatchObject({ ok: false, status: 429 });
      expect(writes()).toEqual([]);
    });

    it.each([
      ['429 on the space of the diagram page', '/pages/200', 429, 429],
      ['503 on the space of the diagram page', '/pages/200', 503, 502],
      ['429 on the edit permission', '/pages/12345/operations', 429, 429],
      ['503 on the limits above the diagram page', '/ancestors?limit=250', 503, 502],
    ])('writes on the next request after a %s', async (_name, path, answer, status) => {
      answers();
      const answered = fetchMock.getMockImplementation()!;
      let failing = true;
      fetchMock.mockImplementation(async (url: string, init: any) => (failing && url.endsWith(path)
        ? new Response('{}', { status: answer }) : answered(url, init)));
      expect(await run({ ...json, editing: true })).toMatchObject({ ok: false, status });
      expect(writes()).toEqual([]);
      failing = false;
      expect(await run({ ...json, editing: true })).toMatchObject({ ok: true });
    });

    describe('a diagram of a blog post, shown on a page', () => {
      const post = (over: Record<string, unknown> = {}) => {
        homeLookup = () => Response.json({ blogPostId: '300' });
        answers({
          '/api/v2/blogposts/300': { spaceId: '7' },
          '/api/v2/blogposts/300/restriction-state': { state: 'OPEN' },
          ...over,
        });
      };

      it('is written when both are in one space and the post is open to view', async () => {
        post();
        expect(await run({ ...json, editing: true })).toMatchObject({ ok: true });
        expect(fetchMock.mock.calls.some(([url]) => url.includes('/ancestors'))).toBe(false);
      });

      it.each([
        ['the post is in another space', { '/api/v2/blogposts/300': { spaceId: '8' } }, 403],
        ['the post limits who can view it', { '/api/v2/blogposts/300/restriction-state': { state: 'VIEW_RESTRICTED' } }, 403],
        ['the post has no space in the answer', { '/api/v2/blogposts/300': {} }, 502],
      ])('is not written when %s', async (_name, over, status) => {
        post(over);
        expect(await run({ ...json, editing: true })).toMatchObject({ ok: false, status });
        expect(writes()).toEqual([]);
      });
    });

    // The read check asks /pages/ only, so the app has never written onto a blog post.
    it('writes nothing onto a blog post: the read check does not find it', async () => {
      // 999 is a blog post: Confluence answers it under /blogposts/ and 404 under /pages/.
      answers({ '/api/v2/blogposts/999': { spaceId: '7' } });
      homeLookup = () => Response.json({ blogPostId: '999' });
      expect(await run({ ...json, pageId: '999' })).toMatchObject({ ok: false, status: 403 });
      expect(writes()).toEqual([]);
    });

    it('asks nothing about other pages for a diagram on this page', async () => {
      answers();
      homeLookup = () => Response.json({ pageId: '12345' });
      expect(await run(json)).toMatchObject({ ok: true });
      expect(fetchMock.mock.calls.some(([url]) => /operations|restriction-state|ancestors/.test(url))).toBe(false);
    });

    it('accepts the copy on this page that replaced a deleted diagram, and only that', async () => {
      answers();
      const copy = (id: string) => (url: string) => (url.includes('/custom-content/777')
        ? Response.json({ pageId: '12345', body: { raw: { value: JSON.stringify({ id }) } } })
        : new Response('{}', { status: 404 }));
      homeLookup = copy('456');
      expect(await run({ ...json, contentId: '777' })).toMatchObject({ ok: true });
      homeLookup = copy('999');
      expect(await run({ ...json, contentId: '777' })).toMatchObject({ ok: false, status: 502 });
    });

    it('records no image state on the page after a refusal', async () => {
      answers({ '/api/v2/pages/200/restriction-state': { state: 'VIEW_RESTRICTED' } });
      expect(await run({ ...basePayload, async: true, pngAttemptId: 'attempt-12345678' })).toEqual({ ok: true, queued: true });
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/properties'))).toBe(false);
      expect(writes()).toEqual([]);
    });
  });

  it('does not let a delayed Mermaid save replace a newer source', async () => {
    homeLookup = () => Response.json({
      pageId: '12345', body: { raw: { value: JSON.stringify({ diagramType: 'mermaid', mermaidCode: 'newer' }) } },
    });
    fetchMock.mockImplementation(async () => Response.json({ status: 'current' }));
    const response = await onRequest({
      request: makeRequest({ ...basePayload, attachmentName: 'zenuml-202.png',
        attachmentId: 'att303', versionNumber: 2, hash: 'deadbeef|mermaid|itxt:v1' }),
      data: FORGE_DATA,
    } as any);
    expect(fetchMock.mock.calls.some(([, init]) => init.method === 'POST')).toBe(false);
    expect(await readJson(response)).toMatchObject({ ok: false, status: 409 });
  });

  it('uploads a NEW attachment as the app and returns the parsed id', async () => {
    routeFetch({
      read: fetchResponse(200, '{}'),
      upload: fetchResponse(200, JSON.stringify({ results: [{ id: 'att-new-1' }] })),
      put: fetchResponse(200, '{}'),
    });

    const res = await onRequest({ request: makeRequest(basePayload), data: FORGE_DATA } as any);
    const json = await readJson(res);

    expect(json).toEqual({ ok: true, attachmentId: 'att-new-1', versionNumber: 1 });

    // read-check (GET as user), upload POST (as app), properties PUT (as app)
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [readUrl, readInit] = fetchMock.mock.calls[0];
    expect(readUrl).toBe('https://api.atlassian.com/ex/confluence/cloud-1/api/v2/pages/12345');
    expect(readInit.headers.Authorization).toBe('Bearer user-token');

    const [uploadUrl, uploadInit] = fetchMock.mock.calls[1];
    expect(uploadUrl).toBe('https://api.atlassian.com/ex/confluence/cloud-1/rest/api/content/12345/child/attachment');
    expect(uploadInit.method).toBe('POST');
    expect(uploadInit.headers.Authorization).toBe('Bearer sys-token'); // APP token, not the user's
    expect(uploadInit.headers['X-Atlassian-Token']).toBe('no-check');
  });

  it('targets the /data endpoint for a NEW VERSION and keeps the known id', async () => {
    routeFetch({ upload: fetchResponse(200, 'success') }); // /data may return non-JSON

    const res = await onRequest({
      request: makeRequest({ ...basePayload, attachmentId: 'att-existing-9', versionNumber: 4 }),
      data: FORGE_DATA,
    } as any);
    const json = await readJson(res);

    expect(json).toEqual({ ok: true, attachmentId: 'att-existing-9', versionNumber: 4 });
    const uploadUrl = fetchMock.mock.calls[1][0];
    expect(uploadUrl).toBe(
      'https://api.atlassian.com/ex/confluence/cloud-1/rest/api/content/12345/child/attachment/att-existing-9/data',
    );
  });

  describe('same-name create recovery (#75)', () => {
    const duplicate = 'Cannot add a new attachment with same file name as an existing attachment';
    function recoveryFetch(options: { matching?: boolean; missing?: boolean; lookupStatus?: number; retryStatus?: number; wrapped?: boolean; upsertStatus?: number } = {}) {
      fetchMock.mockImplementation(async (url: string, init: any = {}) => {
        // The retired v1 list route: 410 whether or not the attachment exists.
        if ((init.method ?? 'GET') === 'GET' && String(url).includes('/rest/api/content/')) {
          return fetchResponse(410, JSON.stringify({ statusCode: 410, message: 'GoneException: This deprecated endpoint has been removed.' }));
        }
        if (String(url).includes('api.mixpanel.com')) return fetchResponse(200, '{}');
        if (String(url).endsWith('/api/v2/pages/12345')) return fetchResponse(200, '{"status":"current"}');
        // v1 collection PUT = Confluence's create-or-update (multipart body).
        if (init.method === 'PUT' && String(url).endsWith('/child/attachment')) {
          return options.upsertStatus && options.upsertStatus >= 400
            ? fetchResponse(options.upsertStatus, 'upsert failed')
            : fetchResponse(200, JSON.stringify({ results: [{ id: 'att-upsert-3', version: { number: 8 } }], size: 1 }));
        }
        if (init.method === 'PUT') return fetchResponse(200, '{}');
        if (init.method === 'POST') {
          if (String(url).endsWith('/data')) return fetchResponse(options.retryStatus ?? 200, 'success');
          return fetchResponse(options.wrapped ? 200 : 400, JSON.stringify({ statusCode: 400, message: duplicate }));
        }
        return fetchResponse(options.lookupStatus ?? 200, JSON.stringify({ results: options.missing ? [] : [{
          id: 'att-existing-9', title: basePayload.attachmentName, version: { number: 4 },
          comment: options.matching ? basePayload.hash : 'old',
        }] }));
      });
    }

    it.each([false, true])('retries one data POST and stamps the resolved version (wrapped=%s)', async (wrapped) => {
      recoveryFetch({ wrapped });
      const json = await readJson(await onRequest({ request: makeRequest(basePayload), data: FORGE_DATA } as any));
      expect(json).toEqual({ ok: true, attachmentId: 'att-existing-9', versionNumber: 5, lookupStatus: 200 });
      const lookups = fetchMock.mock.calls.filter(([url]) => String(url).includes('filename='));
      expect(lookups).toHaveLength(1);
      expect(lookups[0][0]).toBe('https://api.atlassian.com/ex/confluence/cloud-1/api/v2/pages/12345/attachments?filename=zenuml-456.png');
      expect(lookups[0][1].headers.Authorization).toBe('Bearer sys-token');
      const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
      expect(posts).toHaveLength(2);
      expect(posts[1][0]).toContain('/att-existing-9/data');
      const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
      expect(JSON.parse(put![1].body)).toMatchObject({ id: 'att-existing-9', version: { number: 5 }, metadata: { comment: basePayload.hash } });
    });

    it('skips the data retry and metadata PUT when a competing upload already stored this hash', async () => {
      recoveryFetch({ matching: true });
      const json = await readJson(await onRequest({ request: makeRequest(basePayload), data: FORGE_DATA } as any));
      expect(json).toEqual({ ok: true, attachmentId: 'att-existing-9', versionNumber: 4, lookupStatus: 200 });
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    });

    // Production (2026-11-27..12-04): 30 same-name 400s came back through this
    // endpoint, none recovered: the lookup did not return the name Confluence
    // had just refused. The v1 collection PUT is Confluence's create-or-update;
    // through the api.atlassian.com gateway it adds a version to the existing
    // same-name attachment (lite-stg, 2026-12-04).
    it.each<{ missing?: boolean; lookupStatus?: number }>([{ missing: true }, { lookupStatus: 403 }])('updates through the create-or-update PUT when lookup cannot resolve the name (%j)', async (options) => {
      recoveryFetch(options);
      const json = await readJson(await onRequest({ request: makeRequest(basePayload), data: FORGE_DATA } as any));
      expect(json).toEqual({ ok: true, attachmentId: 'att-upsert-3', versionNumber: 8, lookupStatus: options.lookupStatus ?? 200 });
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
      const puts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT');
      expect(puts[0][0]).toMatch(/\/child\/attachment$/);
      expect(puts[0][1].headers.Authorization).toBe('Bearer sys-token');
      expect(JSON.parse(puts[1][1].body)).toMatchObject({ id: 'att-upsert-3', version: { number: 8 }, metadata: { comment: basePayload.hash } });
    });

    // Same rule as the browser lookup (#1701): a rate-limited lookup writes nothing.
    it.each([false, true])('sends no further write when the lookup is rate-limited (async=%s)', async (async) => {
      recoveryFetch({ lookupStatus: 429 });
      const work: Promise<unknown>[] = [];
      const json = await readJson(await onRequest({
        request: makeRequest({ ...basePayload, async }), data: FORGE_DATA,
        waitUntil: (promise: Promise<unknown>) => { work.push(promise); },
      } as any));
      await Promise.all(work);
      expect(json).toMatchObject(async ? { ok: true, queued: true } : { ok: false, status: 429, lookupStatus: 429 });
      const writes = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST' || init?.method === 'PUT');
      expect(writes).toHaveLength(1); // the create that met the existing name
    });

    it.each([
      [{ matching: true }, 'attachment_upload_async_succeeded', 200],
      [{ lookupStatus: 403 }, 'attachment_upload_async_succeeded', 403],
      [{ lookupStatus: 429 }, 'attachment_upload_async_failed', 429],
    ])('records the lookup status on the async outcome (%j)', async (options, event, status) => {
      recoveryFetch(options);
      const work: Promise<unknown>[] = [];
      await onRequest({
        request: makeRequest({ ...basePayload, async: true }), env: { MIXPANEL_TOKEN: 'tok-1' },
        data: { forgeContext: { ...FORGE_CONTEXT, accountId: 'acct-9' } },
        waitUntil: (promise: Promise<unknown>) => { work.push(promise); },
      } as any);
      await Promise.all(work);
      const sent = fetchMock.mock.calls.filter(([url]) => String(url).includes('api.mixpanel.com/import'));
      expect(sent).toHaveLength(1);
      expect(JSON.parse(sent[0][1].body)[0]).toMatchObject({ event, properties: { lookup_http_status: status } });
    });

    it('preserves the original 400 when the create-or-update PUT also fails', async () => {
      recoveryFetch({ missing: true, upsertStatus: 404 });
      const json = await readJson(await onRequest({ request: makeRequest(basePayload), data: FORGE_DATA } as any));
      expect(json).toMatchObject({ ok: false, status: 400, body: expect.stringContaining(duplicate) });
    });

    it('does not retry a failed recovery POST again', async () => {
      recoveryFetch({ retryStatus: 400 });
      const json = await readJson(await onRequest({ request: makeRequest(basePayload), data: FORGE_DATA } as any));
      expect(json).toMatchObject({ ok: false, status: 400 });
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2);
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    });

    it.each([
      { payload: basePayload, body: 'another bad request' },
      { payload: { ...basePayload, attachmentId: 'att-existing-9' }, body: duplicate },
    ])('does not recover an unrelated 400 or an existing-attachment update (%j)', async ({ payload, body }) => {
      routeFetch({ upload: fetchResponse(400, body) });
      const json = await readJson(await onRequest({ request: makeRequest(payload), data: FORGE_DATA } as any));
      expect(json).toMatchObject({ ok: false, status: 400, body });
      expect(fetchMock.mock.calls).toHaveLength(2);
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    });

    it('uses the same recovery for queued save-time uploads', async () => {
      recoveryFetch();
      let work: Promise<any> | undefined;
      const json = await readJson(await onRequest({
        request: makeRequest({ ...basePayload, async: true }), data: FORGE_DATA,
        waitUntil: (promise: Promise<any>) => { work = promise; },
      } as any));
      expect(json).toEqual({ ok: true, queued: true });
      await work;
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2);
      expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/att-existing-9/data'))).toBe(true);
    });
  });

  it('rejects when the calling user cannot read the target page (confused-deputy guard)', async () => {
    routeFetch({ read: fetchResponse(403, 'no access') });

    const res = await onRequest({ request: makeRequest(basePayload), data: FORGE_DATA } as any);
    const json = await readJson(res);

    expect(json.ok).toBe(false);
    expect(json.status).toBe(403);
    // Must NOT have attempted the app-token write.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [429, 429], [500, 502], [503, 502], [401, 403], [403, 403], [404, 403],
  ])('a read check answering %s writes nothing and reports %s', async (answer, status) => {
    routeFetch({ read: fetchResponse(answer, '{}') });
    const res = await onRequest({ request: makeRequest(basePayload), data: FORGE_DATA } as any);
    expect(await readJson(res)).toMatchObject({ ok: false, status });
    expect(fetchMock.mock.calls.some(([, init]) => ['POST', 'PUT'].includes(init?.method))).toBe(false);
  });

  it('surfaces a Confluence upload rejection as { ok:false, status }', async () => {
    routeFetch({ upload: fetchResponse(403, 'app forbidden') });

    const res = await onRequest({ request: makeRequest(basePayload), data: FORGE_DATA } as any);
    const json = await readJson(res);

    expect(json).toMatchObject({ ok: false, status: 403 });
    // read + upload happened, but no PUT after a failed upload.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects an attachmentName outside the zenuml-<id>.png namespace', async () => {
    const res = await onRequest({
      request: makeRequest({ ...basePayload, attachmentName: '../../evil.png' }),
      data: FORGE_DATA,
    } as any);
    const json = await readJson(res);

    expect(json).toMatchObject({ ok: false, status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a non-numeric pageId', async () => {
    const res = await onRequest({
      request: makeRequest({ ...basePayload, pageId: 'page-or-not' }),
      data: FORGE_DATA,
    } as any);
    expect((await readJson(res)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a payload whose bytes are not a PNG', async () => {
    const notPng = Buffer.from('hello world').toString('base64');
    const res = await onRequest({
      request: makeRequest({ ...basePayload, pngBase64: notPng }),
      data: FORGE_DATA,
    } as any);
    expect((await readJson(res)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects when the app system token header is absent', async () => {
    const req = makeRequest(basePayload, { 'x-forge-oauth-system': '' });
    const res = await onRequest({ request: req, data: FORGE_DATA } as any);
    expect((await readJson(res)).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 403 no_user_credential when the system token is present but the user token is missing', async () => {
    const res = await onRequest({ request: makeRequest(basePayload, { 'x-forge-oauth-user': '' }), data: FORGE_DATA } as any);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'no_user_credential' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects when there is no verified forge context (apiBaseUrl)', async () => {
    const res = await onRequest({ request: makeRequest(basePayload), data: {} } as any);
    expect((await readJson(res)).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Async (save-time) mode — perf/publish-async-backup.
  describe('async mode', () => {
    it('schedules the write via waitUntil and acks { ok:true, queued:true } immediately', async () => {
      routeFetch({
        read: fetchResponse(200, '{}'),
        upload: fetchResponse(200, JSON.stringify({ results: [{ id: 'att-async-1' }] })),
        put: fetchResponse(200, '{}'),
      });
      const scheduled: Promise<unknown>[] = [];
      const waitUntil = vi.fn((p: Promise<unknown>) => scheduled.push(p));

      const res = await onRequest({
        request: makeRequest({ ...basePayload, async: true }),
        data: FORGE_DATA,
        waitUntil,
      } as any);

      // Acked before the write ran.
      expect(await readJson(res)).toEqual({ ok: true, queued: true });
      expect(waitUntil).toHaveBeenCalledTimes(1);

      // The scheduled work still performs the full read + upload + PUT.
      await Promise.all(scheduled);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('still ACKs but does the read+upload+PUT inline when no waitUntil is available', async () => {
      routeFetch({
        read: fetchResponse(200, '{}'),
        upload: fetchResponse(200, JSON.stringify({ results: [{ id: 'att-async-2' }] })),
        put: fetchResponse(200, '{}'),
      });

      const res = await onRequest({
        request: makeRequest({ ...basePayload, async: true }),
        data: FORGE_DATA,
      } as any);

      expect(await readJson(res)).toEqual({ ok: true, queued: true });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    // #392 — the async write is invisible to the browser tracker (its iframe is
    // gone by then), so this handler is the only place its outcome can be
    // recorded. Before this, failures were a console.warn and nothing else.
    describe('outcome reporting', () => {
      const ENV = { MIXPANEL_TOKEN: 'tok-1' };

      async function runAsync(handlers: Parameters<typeof routeFetch>[0], env: any = ENV) {
        routeFetch(handlers);
        const scheduled: Promise<unknown>[] = [];
        await onRequest({
          request: makeRequest({ ...basePayload, async: true }),
          data: { forgeContext: { ...FORGE_CONTEXT, accountId: 'acct-9' } },
          env,
          waitUntil: (p: Promise<unknown>) => scheduled.push(p),
        } as any);
        await Promise.all(scheduled);
        // The Mixpanel import POST is the last call; identify() precedes it.
        return fetchMock.mock.calls.filter((c: any[]) =>
          String(c[0]).includes('api.mixpanel.com/import'),
        );
      }

      function trackedEvent(calls: any[]) {
        return JSON.parse(calls[0][1].body)[0];
      }

      it('reports attachment_upload_async_succeeded when the write lands', async () => {
        const calls = await runAsync({
          read: fetchResponse(200, '{}'),
          upload: fetchResponse(200, JSON.stringify({ results: [{ id: 'att-async-3' }] })),
          put: fetchResponse(200, '{}'),
        });

        const event = trackedEvent(calls);
        expect(event.event).toBe('attachment_upload_async_succeeded');
        expect(event.properties).toMatchObject({
          surface: 'backend',
          from_save: true,
          page_id: '12345',
          attachment_name: 'zenuml-456.png',
          attachment_id: 'att-async-3',
          distinct_id: 'acct-9',
        });
      });

      // #955: D1 stores the full host; Mixpanel client_domain is the bare
      // subdomain for *.atlassian.net and the full host for a custom domain.
      it.each([
        ['example-tenant.atlassian.net', 'example-tenant'],
        ['wiki.example.com', 'wiki.example.com'],
      ])('reports client_domain for D1 host %s as %s', async (host, expected) => {
        const DB = { prepare: () => ({ bind: () => ({ first: async () => ({ clientDomain: host }) }) }) };
        const calls = await runAsync({
          read: fetchResponse(200, '{}'),
          upload: fetchResponse(200, JSON.stringify({ results: [{ id: 'att-1' }] })),
          put: fetchResponse(200, '{}'),
        }, { ...ENV, DB });
        expect(trackedEvent(calls).properties.client_domain).toBe(expected);
      });

      it('reports the failing stage when the app-side upload is rejected', async () => {
        const calls = await runAsync({
          read: fetchResponse(200, '{}'),
          upload: fetchResponse(403, 'Forbidden'),
        });

        const event = trackedEvent(calls);
        expect(event.event).toBe('attachment_upload_async_failed');
        expect(event.properties).toMatchObject({
          event_label: 'http_403',
          http_status: 403,
          failure_stage: 'upload',
        });
        expect(event.properties).not.toHaveProperty('denied_operation');
      });

      it.each([
        ['User not permitted to create attachments for content: ContentId{id=12345}', 'create'],
        ['You do not have permission to update this Attachment', 'update'],
        ['Not permitted', 'unknown'],
      ])('labels a Confluence PermissionException for the app app_not_permitted (%s)', async (message, operation) => {
        const calls = await runAsync({
          read: fetchResponse(200, '{"status":"current"}'),
          upload: fetchResponse(403, JSON.stringify({
            statusCode: 403,
            message: `com.atlassian.confluence.api.service.exceptions.api.PermissionException: ${message}`,
          })),
        });

        const event = trackedEvent(calls);
        expect(event.event).toBe('attachment_upload_async_failed');
        expect(event.properties).toMatchObject({
          event_label: 'app_not_permitted',
          denied_operation: operation,
          http_status: 403,
          failure_stage: 'upload',
        });
      });

      it('distinguishes a read-check denial from an upload rejection', async () => {
        const calls = await runAsync({ read: fetchResponse(404, 'no such page') });

        expect(trackedEvent(calls).properties).toMatchObject({
          failure_stage: 'read_check',
          http_status: 403,
        });
      });

      it('does not write PNG state with the app token after the user read-check fails', async () => {
        routeFetch({ read: fetchResponse(403, 'no access') });
        const scheduled: Promise<unknown>[] = [];
        await onRequest({
          request: makeRequest({ ...basePayload, attachmentName: 'zenuml-456.png', pngAttemptId: 'attempt-12345678', async: true }),
          data: FORGE_DATA,
          waitUntil: (p: Promise<unknown>) => scheduled.push(p),
        } as any);
        await Promise.all(scheduled);
        expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/properties'))).toBe(false);
      });

      async function runWithPngState(uploadStatus: number, stateWriteStatus = 200, stateReadStatus = 200,
        { stored = {}, uploadBody = 'permission denied' }: { stored?: Record<string, unknown>; uploadBody?: string } = {}) {
        const attemptId = 'attempt-12345678';
        const start = Date.now() - 1000;
        const property = {
          id: 'property-77', version: { number: 1 },
          value: { schemaVersion: 1, pageId: '12345', customContentId: '456',
            state: 'generating', attemptId, startedAt: start, updatedAt: start,
            contentHash: basePayload.hash, ...stored } as Record<string, unknown>,
        };
        fetchMock.mockImplementation((url: string, init: any) => {
          const target = String(url);
          if (target.includes('api.mixpanel.com')) return Promise.resolve(fetchResponse(200, '{}'));
          if (target.endsWith('/api/v2/pages/12345')) return Promise.resolve(fetchResponse(200, '{"status":"current"}'));
          if (target.includes('/api/v2/pages/12345/properties')) {
            if (init?.method === 'PUT') {
              if (stateWriteStatus !== 200) return Promise.resolve(new Response('', { status: stateWriteStatus }));
              property.value = JSON.parse(init.body).value;
              property.version.number++;
              return Promise.resolve(new Response('{}'));
            }
            if (stateReadStatus !== 200) return Promise.resolve(new Response('', { status: stateReadStatus }));
            return Promise.resolve(new Response(JSON.stringify({ results: [property] })));
          }
          if (target.includes('/child/attachment/') && init?.method === 'PUT') return Promise.resolve(fetchResponse(200, '{}'));
          if (target.endsWith('/child/attachment') && init?.method === 'POST') return Promise.resolve(fetchResponse(
            uploadStatus,
            uploadStatus === 200 ? '{"results":[{"id":"att-ready"}]}' : uploadBody,
          ));
          throw new Error(`unexpected ${init?.method} ${target}`);
        });
        const scheduled: Promise<unknown>[] = [];
        const ack = await onRequest({
          request: makeRequest({ ...basePayload, attachmentName: 'zenuml-456.png', pngAttemptId: attemptId, async: true }),
          data: { forgeContext: { ...FORGE_CONTEXT, accountId: 'acct-9' } }, env: ENV,
          waitUntil: (p: Promise<unknown>) => scheduled.push(p),
        } as any);
        await Promise.all(scheduled);
        const events = fetchMock.mock.calls
          .filter(([url]) => String(url).includes('api.mixpanel.com/import'))
          .map(([, init]) => JSON.parse(init.body)[0]);
        return { property, events, ack: await readJson(ack) };
      }

      it('December 2026: keeps 10% of png_export_state_changed, stamped sample_rate 0.1', async () => {
        vi.useFakeTimers({ now: Date.parse('2026-12-10T03:00:00Z'), toFake: ['Date'] });
        const random = vi.spyOn(Math, 'random').mockReturnValue(0.05);
        try {
          const { events } = await runWithPngState(200);
          const changed = events.find(e => e.event === 'png_export_state_changed');
          expect(changed?.properties).toMatchObject({ sample_rate: 0.1, png_export_state: 'ready' });
        } finally { random.mockRestore(); vi.useRealTimers() }
      });

      it('December 2026: drops the other 90% of png_export_state_changed, never the outcome events', async () => {
        vi.useFakeTimers({ now: Date.parse('2026-12-10T03:00:00Z'), toFake: ['Date'] });
        const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
        try {
          const { property, events } = await runWithPngState(200);
          expect(property.value.state).toBe('ready');
          expect(events.some(e => e.event === 'png_export_state_changed')).toBe(false);
          expect(events.some(e => e.event === 'attachment_upload_async_succeeded')).toBe(true);
        } finally { random.mockRestore(); vi.useRealTimers() }
      });

      it('writes ready for the matching async attempt after a successful upload', async () => {
        const random = vi.spyOn(Math, 'random').mockReturnValue(0); // kept by the December sample
        onTestFinished(() => random.mockRestore());
        const { property, events, ack } = await runWithPngState(200);
        expect(ack).toEqual({ ok: true, queued: true });
        expect(property.value).toMatchObject({ state: 'ready', attemptId: 'attempt-12345678', attachmentId: 'att-ready' });
        const propertyPut = fetchMock.mock.calls.find(([url, init]) => String(url).includes('/properties/property-77') && init.method === 'PUT');
        expect(propertyPut?.[0]).toBe('https://api.atlassian.com/ex/confluence/cloud-1/api/v2/pages/12345/properties/property-77');
        expect(propertyPut?.[1].headers.Authorization).toBe('Bearer sys-token');
        expect(events.some(e => e.event === 'png_export_state_changed' && e.properties.cloud_id === 'cloud-1')).toBe(true);
        expect(events.some(e => e.event === 'attachment_upload_async_succeeded')).toBe(true);
      });

      it('reports how long after an earlier refusal the PNG was written', async () => {
        const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
        onTestFinished(() => random.mockRestore());
        const deniedAt = Date.now() - 3_600_000;
        const { property, events } = await runWithPngState(200, 200, 200, { stored: { lastDeniedAt: deniedAt, lastDeniedKind: 'update' } });
        const succeeded = events.find(e => e.event === 'attachment_upload_async_succeeded');
        expect(succeeded?.properties).toMatchObject({ recovered_from_state: 'upload_denied', denied_operation: 'update' });
        expect(succeeded?.properties.recovered_after_ms).toBeGreaterThanOrEqual(3_600_000);
        expect(succeeded?.properties.recovered_after_ms).toBeLessThan(3_660_000);
        expect(property.value).not.toHaveProperty('lastDeniedAt');
      });

      it('sends no recovery marker when the PNG state remembers no refusal', async () => {
        const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
        onTestFinished(() => random.mockRestore());
        const { events } = await runWithPngState(200);
        expect(events.find(e => e.event === 'attachment_upload_async_succeeded')?.properties).not.toHaveProperty('recovered_from_state');
      });

      it('records which write a PermissionException refused in the PNG state', async () => {
        const { property } = await runWithPngState(403, 200, 200, {
          uploadBody: JSON.stringify({ statusCode: 403, message: 'com.atlassian.confluence.api.service.exceptions.api.PermissionException: User not permitted to create attachments for content: ContentId{id=12345}' }),
        });
        expect(property.value).toMatchObject({ state: 'upload_denied', lastDeniedKind: 'create' });
        expect(property.value.lastDeniedAt).toEqual(expect.any(Number));
      });

      it('writes upload_denied after an authorized async upload rejection', async () => {
        const { property, events, ack } = await runWithPngState(403);
        expect(ack).toEqual({ ok: true, queued: true });
        expect(property.value).toMatchObject({ state: 'upload_denied', attemptId: 'attempt-12345678' });
        expect(events.some(e => e.event === 'attachment_upload_async_failed')).toBe(true);
      });

      it('keeps the successful upload result when PNG page-property PUT fails', async () => {
        const { property, events, ack } = await runWithPngState(200, 500);
        expect(ack).toEqual({ ok: true, queued: true });
        expect(property.value.state).toBe('generating');
        const failed = events.find(e => e.event === 'png_export_state_persistence_failed');
        expect(failed?.properties).toMatchObject({ png_export_property_operation: 'update', failure_reason: 'put_http_500', http_status: 500 });
        expect(events.some(e => e.event === 'attachment_upload_async_succeeded')).toBe(true);
      });

      it('reports a page whose properties endpoint 404s for the app as a skip, not a failure', async () => {
        const { property, events } = await runWithPngState(403, 200, 404);
        expect(property.value.state).toBe('generating');
        expect(events.some(e => e.event === 'png_export_state_persistence_failed')).toBe(false);
        const skipped = events.find(e => e.event === 'png_export_state_persistence_skipped');
        expect(skipped?.properties).toMatchObject({
          png_export_property_operation: 'read', failure_reason: 'read_http_404', http_status: 404,
          png_export_skip_reason: 'page_unavailable', surface: 'backend',
        });
      });

      it('distinguishes a properties-PUT failure', async () => {
        const calls = await runAsync({
          read: fetchResponse(200, '{}'),
          upload: fetchResponse(200, JSON.stringify({ results: [{ id: 'att-async-4' }] })),
          put: fetchResponse(500, 'boom'),
        });

        expect(trackedEvent(calls).properties).toMatchObject({
          failure_stage: 'properties_put',
          http_status: 500,
        });
      });

      it('reports a thrown handler error rather than losing it', async () => {
        // A network-level throw is exactly the blind spot this closes — it
        // never produces an { ok:false } result to inspect.
        fetchMock.mockImplementation((url: string) =>
          String(url).includes('api.mixpanel.com')
            ? Promise.resolve(fetchResponse(200, '{}'))
            : Promise.reject(new Error('socket hang up')),
        );
        const scheduled: Promise<unknown>[] = [];
        await onRequest({
          request: makeRequest({ ...basePayload, async: true }),
          data: FORGE_DATA,
          env: ENV,
          waitUntil: (p: Promise<unknown>) => scheduled.push(p),
        } as any);
        await Promise.all(scheduled);

        const calls = fetchMock.mock.calls.filter((c: any[]) =>
          String(c[0]).includes('api.mixpanel.com/import'),
        );
        expect(trackedEvent(calls).properties).toMatchObject({
          failure_stage: 'handler_error',
          failure_reason: 'socket hang up',
        });
      });

      // Follow-ups from the lite-stg spot check on #392: every async event was
      // a _failed/http_404 whose reason was the envelope, truncated at 200
      // chars — i.e. an all-benign bucket reported as a 100% failure rate,
      // undiagnosable.
      it('reports a 404 on an unpublished page as a skip, not a failure', async () => {
        const calls = await runAsync({
          read: fetchResponse(200, JSON.stringify({ id: '12345', status: 'draft' })),
          upload: fetchResponse(
            404,
            JSON.stringify({
              statusCode: 404,
              data: { authorized: true, valid: true, errors: [], successful: true },
              message:
                'com.atlassian.confluence.api.service.exceptions.api.NotFoundException: No content found with id : ContentId{id=12345}',
            }),
          ),
        });

        const event = trackedEvent(calls);
        expect(event.event).toBe('attachment_upload_async_skipped');
        expect(event.properties).toMatchObject({
          event_label: 'page_not_published',
          content_status: 'draft',
        });
      });

      it('keeps a 404 on a PUBLISHED page as a failure (app cannot see it)', async () => {
        const calls = await runAsync({
          read: fetchResponse(200, JSON.stringify({ id: '12345', status: 'current' })),
          upload: fetchResponse(404, JSON.stringify({ statusCode: 404, message: 'NotFoundException: nope' })),
        });

        const event = trackedEvent(calls);
        expect(event.event).toBe('attachment_upload_async_failed');
        expect(event.properties).toMatchObject({
          event_label: 'app_no_access',
          content_status: 'current',
        });
      });

      it('does not assume benign when the page status is unknown', async () => {
        const calls = await runAsync({
          read: fetchResponse(200, 'not json'),
          upload: fetchResponse(404, JSON.stringify({ statusCode: 404, message: 'NotFoundException: nope' })),
        });

        const event = trackedEvent(calls);
        expect(event.event).toBe('attachment_upload_async_failed');
        expect(event.properties).toMatchObject({ event_label: 'http_404', content_status: 'unknown' });
      });

      it('keeps a 403 a failure even on an unpublished page', async () => {
        // The caller is the page editor at save time, so an app-auth denial is
        // a real anomaly — only 404 is reclassified (#387's rule).
        const calls = await runAsync({
          read: fetchResponse(200, JSON.stringify({ status: 'draft' })),
          upload: fetchResponse(403, JSON.stringify({ statusCode: 403, message: 'PermissionException: denied' })),
        });

        expect(trackedEvent(calls).event).toBe('attachment_upload_async_failed');
      });

      it('records the Confluence message, not the envelope, in failure_reason', async () => {
        const calls = await runAsync({
          read: fetchResponse(200, JSON.stringify({ status: 'current' })),
          upload: fetchResponse(
            400,
            JSON.stringify({
              statusCode: 400,
              data: { authorized: true, valid: true, errors: [], successful: true },
              message:
                'com.atlassian.confluence.api.service.exceptions.api.BadRequestException: Cannot add a new attachment with same file name as an existing attachment',
            }),
          ),
        });

        const reason = String(trackedEvent(calls).properties.failure_reason);
        expect(reason).toContain('same file name as an existing attachment');
        expect(reason).not.toContain('"authorized"');
      });

      it('completes the write even when no Mixpanel token is configured', async () => {
        const calls = await runAsync(
          {
            read: fetchResponse(200, '{}'),
            upload: fetchResponse(200, JSON.stringify({ results: [{ id: 'att-async-5' }] })),
            put: fetchResponse(200, '{}'),
          },
          {},
        );

        expect(calls).toHaveLength(0);
        // read + upload + PUT still happened; only the reporting is skipped.
        expect(fetchMock).toHaveBeenCalledTimes(3);
      });
    });

    it('rejects invalid input BEFORE acking (validation is not bypassed by async)', async () => {
      const res = await onRequest({
        request: makeRequest({ ...basePayload, async: true, attachmentName: '../../evil.png' }),
        data: FORGE_DATA,
        waitUntil: vi.fn(),
      } as any);

      expect(await readJson(res)).toMatchObject({ ok: false, status: 400 });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  // JSON snapshot payloads (docs/superpowers/plans/2026-07-18-diagram-source-snapshot-attachments.md):
  // the frontend's PUT/POST-to-requestConfluence upload of `zenuml-<ccId>.json`
  // 404s through the Forge client proxy no matter the verb, and the v2 API has
  // no attachment-upload endpoint at all — so the snapshot rides this SAME
  // app-authenticated endpoint as the PNG, distinguished by contentType.
  describe('JSON snapshot payloads (application/json contentType)', () => {
    const JSON_BASE64 = Buffer.from(JSON.stringify({ version: 1, ccId: 'abc-uuid', dsl: 'A.method()' })).toString('base64');
    const jsonPayload = {
      pageId: '12345',
      attachmentName: 'zenuml-456.json',
      hash: 'snapshot-v1-cc3',
      versionNumber: 1,
      dataBase64: JSON_BASE64,
      contentType: 'application/json',
    };

    it('accepts a JSON snapshot name + contentType and writes the blob as application/json', async () => {
      routeFetch({
        read: fetchResponse(200, '{}'),
        upload: fetchResponse(200, JSON.stringify({ results: [{ id: 'att-json-1' }] })),
        put: fetchResponse(200, '{}'),
      });

      const res = await onRequest({ request: makeRequest(jsonPayload), data: FORGE_DATA } as any);
      const json = await readJson(res);

      expect(json).toEqual({ ok: true, attachmentId: 'att-json-1', versionNumber: 1 });
      const uploadInit = fetchMock.mock.calls[1][1];
      const file = (uploadInit.body as FormData).get('file') as File;
      expect(file.type).toBe('application/json');
      expect(file.name).toBe('zenuml-456.json');
    });

    it('still accepts a legacy call with no contentType field (defaults to image/png)', async () => {
      routeFetch({});
      const res = await onRequest({ request: makeRequest(basePayload), data: FORGE_DATA } as any);
      expect((await readJson(res)).ok).toBe(true);
      const uploadInit = fetchMock.mock.calls[1][1];
      const file = (uploadInit.body as FormData).get('file') as File;
      expect(file.type).toBe('image/png');
    });

    it('accepts the generic dataBase64 field for a PNG payload', async () => {
      routeFetch({});
      const res = await onRequest({
        request: makeRequest({ ...basePayload, pngBase64: undefined, dataBase64: PNG_BASE64 }),
        data: FORGE_DATA,
      } as any);
      expect((await readJson(res)).ok).toBe(true);
    });

    it('rejects a contentType outside the allowlist', async () => {
      const res = await onRequest({
        request: makeRequest({ ...jsonPayload, contentType: 'text/plain' }),
        data: FORGE_DATA,
      } as any);
      expect((await readJson(res)).status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects a .json attachmentName paired with contentType image/png (mismatch)', async () => {
      const res = await onRequest({
        request: makeRequest({ ...jsonPayload, contentType: 'image/png' }),
        data: FORGE_DATA,
      } as any);
      expect((await readJson(res)).status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects a .png attachmentName paired with contentType application/json (mismatch)', async () => {
      const res = await onRequest({
        request: makeRequest({ ...basePayload, contentType: 'application/json' }),
        data: FORGE_DATA,
      } as any);
      expect((await readJson(res)).status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects when both dataBase64 and pngBase64 are provided', async () => {
      const res = await onRequest({
        request: makeRequest({ ...basePayload, dataBase64: PNG_BASE64 }),
        data: FORGE_DATA,
      } as any);
      expect((await readJson(res)).status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects when neither dataBase64 nor pngBase64 is provided', async () => {
      const res = await onRequest({
        request: makeRequest({ ...basePayload, pngBase64: undefined }),
        data: FORGE_DATA,
      } as any);
      expect((await readJson(res)).status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('does not enforce PNG magic bytes on an application/json payload', async () => {
      routeFetch({});
      const arbitraryJsonBytes = Buffer.from('{"version":1,"dsl":"whatever"}').toString('base64');
      const res = await onRequest({
        request: makeRequest({ ...jsonPayload, dataBase64: arbitraryJsonBytes }),
        data: FORGE_DATA,
      } as any);
      expect((await readJson(res)).ok).toBe(true);
    });
  });
});
