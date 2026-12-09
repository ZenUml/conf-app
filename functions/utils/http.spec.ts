import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchOut, fetchTenantInfo, timedFetch, UpstreamTimeoutError } from './http';

/** A fake upstream that never answers, but honours the abort signal like real fetch. */
function hangingFetch() {
  return vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  }));
}

describe('fetchOut', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('rejects with UpstreamTimeoutError after timeoutMs when the upstream never answers', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    const pending = fetchOut('https://api.mixpanel.com/import', { name: 'mixpanel', timeoutMs: 1000 });
    const assertion = expect(pending).rejects.toMatchObject({
      name: 'UpstreamTimeoutError',
      upstream: 'mixpanel',
      host: 'api.mixpanel.com',
      timeoutMs: 1000,
    });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    await expect(pending).rejects.toBeInstanceOf(UpstreamTimeoutError);
  });

  it('does not time out before timeoutMs', async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal('fetch', fetchMock);
    let settled = false;
    fetchOut('https://x.test/', { name: 'x', timeoutMs: 1000 }).catch(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
  });

  it('still aborts on the caller signal, with the caller error, not a timeout', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    const caller = new AbortController();
    const pending = fetchOut('https://x.test/', { name: 'x', timeoutMs: 60_000, signal: caller.signal });
    caller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(pending).rejects.not.toBeInstanceOf(UpstreamTimeoutError);
  });

  it('passes method, headers and body through and returns the response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await fetchOut('https://x.test/a', { name: 'x', method: 'POST', headers: { A: '1' }, body: 'b' });
    expect(res.status).toBe(201);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://x.test/a');
    expect(init).toMatchObject({ method: 'POST', headers: { A: '1' }, body: 'b' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init).not.toHaveProperty('name');
    expect(init).not.toHaveProperty('timeoutMs');
  });

  it('passes network errors through unchanged', async () => {
    const boom = new TypeError('network down');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(boom));
    await expect(fetchOut('https://x.test/', { name: 'x' })).rejects.toBe(boom);
  });
});

describe('timedFetch', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is a fetch-shaped function bound to one upstream budget', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok'));
    vi.stubGlobal('fetch', fetchMock);
    await timedFetch('confluence', 5)('https://x.test/', { method: 'GET' });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'GET' });
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });
});

describe('fetchTenantInfo', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('GETs the site tenant_info endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"cloudId":"c"}'));
    vi.stubGlobal('fetch', fetchMock);
    const res = await fetchTenantInfo('example.atlassian.net');
    expect(await res.json()).toEqual({ cloudId: 'c' });
    expect(fetchMock.mock.calls[0][0]).toBe('https://example.atlassian.net/_edge/tenant_info');
  });
});

// Codex review of #1503: the budget used to stop at the headers, so a body
// that started and then stalled could hold the request forever.
describe('fetchOut body budget', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function stalledBodyFetch() {
    return vi.fn(async (_url: unknown, init: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode('{"partial":'));
          init.signal?.addEventListener('abort', () => c.error(init.signal?.reason ?? new Error('aborted')));
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    });
  }

  it('rejects the body read with UpstreamTimeoutError when the body stalls past timeoutMs', async () => {
    vi.stubGlobal('fetch', stalledBodyFetch());
    const res = await fetchOut('https://api.example.com/x', { name: 'example', timeoutMs: 1000 });
    expect(res.status).toBe(200);
    const read = res.text();
    const assertion = expect(read).rejects.toBeInstanceOf(UpstreamTimeoutError);
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
  });

  it('keeps the caller abort working while the body is read', async () => {
    vi.stubGlobal('fetch', stalledBodyFetch());
    const caller = new AbortController();
    const res = await fetchOut('https://api.example.com/x', { name: 'example', timeoutMs: 60_000, signal: caller.signal });
    const read = res.text();
    const callerError = new Error('caller gave up');
    caller.abort(callerError);
    await expect(read).rejects.toBe(callerError);
  });

  it('keeps status and headers, and a fully read body does not time out later', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('done', { status: 201, headers: { 'x-a': '1' } })));
    const res = await fetchOut('https://api.example.com/x', { name: 'example', timeoutMs: 1000 });
    expect(res.status).toBe(201);
    expect(res.headers.get('x-a')).toBe('1');
    expect(await res.text()).toBe('done');
    expect(vi.getTimerCount()).toBe(0);
  });
});
