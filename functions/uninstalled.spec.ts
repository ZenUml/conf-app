import { beforeEach, describe, expect, it, vi } from 'vitest';

import { onRequest } from './uninstalled';

const fetchMock = vi.fn();

async function call(init: RequestInit) {
  const DB = { prepare: vi.fn(() => ({ bind: vi.fn(() => ({ run: vi.fn().mockResolvedValue({}) })) })) };
  const EVENT_BUCKET = { put: vi.fn().mockResolvedValue({}) };
  const pending: Promise<unknown>[] = [];
  const waitUntil = vi.fn((p: Promise<unknown>) => { pending.push(p); });
  const request = new Request('https://example.test/uninstalled', { method: 'POST', ...init });
  const ctx = { request, env: { DB, EVENT_BUCKET }, waitUntil } as unknown as Parameters<typeof onRequest>[0];
  const response = await onRequest(ctx);
  await Promise.allSettled(pending);
  return { response, DB, EVENT_BUCKET };
}

const BODY = JSON.stringify({
  key: 'com.zenuml.confluence-addon-lite',
  clientKey: 'cloud-1',
  baseUrl: 'https://example.atlassian.net/wiki',
  eventType: 'uninstalled',
});

describe('uninstalled endpoint', () => {
  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue(new Response('ok'));
    vi.stubGlobal('fetch', fetchMock);
  });

  it.each([
    ['a lifecycle body', { body: BODY }],
    ['a lifecycle body with an Authorization header', { body: BODY, headers: { Authorization: 'JWT abc' } }],
    ['a body that is not JSON', { body: 'not json' }],
  ])('answers 200 and records nothing for %s', async (_label, init) => {
    const { response, DB, EVENT_BUCKET } = await call(init);
    expect(response.status).toBe(200);
    expect(DB.prepare).not.toHaveBeenCalled();
    expect(EVENT_BUCKET.put).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
