import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetch, requestConfluence } = vi.hoisted(() => ({
  fetch: vi.fn(),
  requestConfluence: vi.fn(),
}));

vi.mock('@forge/api', () => ({
  default: { fetch, asApp: () => ({ requestConfluence }) },
  route: (parts, id) => `${parts[0]}${id}${parts[1]}`,
}));

const event = {
  cloudId: 'site-1',
  content: { id: 'page-1', type: 'page', title: 'Test page', version: { number: 3 } },
};
const endpoint = 'https://example.com/forge-page-capture';
const storage = { value: '<p>test</p>', representation: 'storage' };
let handler;

beforeEach(async () => {
  vi.resetAllMocks();
  vi.resetModules();
  vi.stubEnv('BACKEND_API_BASE_URL', 'https://example.com');
  vi.stubEnv('PAGE_CAPTURE_SECRET', 'test-token');
  vi.stubEnv('PAGE_CAPTURE_ENABLED', undefined);
  requestConfluence.mockResolvedValue(Response.json({ body: { storage } }));
  ({ handler } = await import('./page-capture.js'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('page capture trigger', () => {
  it.each([
    ['site not listed', () => Response.json({ allowed: false })],
    ['HTTP 202 with approval', () => Response.json({ allowed: true }, { status: 202 })],
    ['HTTP check failure', () => Response.json({ allowed: true }, { status: 503 })],
    ['invalid response', () => new Response('not JSON')],
    ['non-boolean approval', () => Response.json({ allowed: 'true' })],
    ['network failure', () => { throw new Error('network error'); }],
    ['timeout', () => { throw new DOMException('timed out', 'TimeoutError'); }],
  ])('does not read or post the page after %s', async (_, check) => {
    fetch.mockImplementationOnce(async () => check());

    await handler(event);

    expect(requestConfluence).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(`${endpoint}?cloudId=site-1`, {
      method: 'GET',
      headers: { 'X-Page-Capture-Token': 'test-token' },
      signal: expect.any(AbortSignal),
    });
  });

  it('ignores approval received after the check deadline', async () => {
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    fetch.mockImplementationOnce(async () => {
      deadline.abort();
      return Response.json({ allowed: true });
    });

    await handler(event);

    expect(fetch).toHaveBeenCalledOnce();
    expect(requestConfluence).not.toHaveBeenCalled();
  });

  it('reads and forwards the existing payload only after explicit approval', async () => {
    fetch.mockResolvedValueOnce(Response.json({ allowed: true }));
    fetch.mockResolvedValueOnce(Response.json({ stored: true }));

    await handler(event);

    expect(requestConfluence).toHaveBeenCalledOnce();
    expect(requestConfluence).toHaveBeenCalledWith('/wiki/api/v2/pages/page-1?body-format=storage');
    expect(fetch).toHaveBeenCalledTimes(2);
    const [checkOrder, postOrder] = fetch.mock.invocationCallOrder;
    expect(checkOrder).toBeLessThan(requestConfluence.mock.invocationCallOrder[0]);
    expect(postOrder).toBeGreaterThan(requestConfluence.mock.invocationCallOrder[0]);
    const [url, init] = fetch.mock.calls[1];
    expect(url).toBe(endpoint);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      cloudId: 'site-1', contentId: 'page-1', contentTitle: 'Test page', contentType: 'page',
      versionNumber: 3, versionWhen: null, versionBy: null, spaceKey: null, spaceName: null,
      capturedAt: expect.any(String), body: storage,
    });
  });
});
