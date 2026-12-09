import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./utils/sentry', () => ({ captureError: vi.fn(), captureUninstalledMessage: vi.fn() }));
vi.mock('./utils/authenticate', () => ({ validateContextToken: vi.fn().mockResolvedValue(undefined) }));

import { onRequest } from './uninstalled';
import { captureError } from './utils/sentry';

const fetchMock = vi.fn();

function fakeEnv() {
  const run = vi.fn().mockResolvedValue({});
  const bind = vi.fn((..._args: unknown[]) => ({ run }));
  const DB = { prepare: vi.fn(() => ({ bind })) };
  const EVENT_BUCKET = { put: vi.fn().mockResolvedValue({}) };
  return { env: { DB, EVENT_BUCKET }, bind, run };
}

async function call(body: Record<string, unknown>) {
  const { env, bind } = fakeEnv();
  const pending: Promise<unknown>[] = [];
  const waitUntil = vi.fn((p: Promise<unknown>) => { pending.push(p); });
  const request = new Request('https://example.test/uninstalled', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  const ctx = { request, env, waitUntil } as unknown as Parameters<typeof onRequest>[0];
  const response = await onRequest(ctx);
  await Promise.allSettled(pending);
  return { response, env, bind, waitUntil };
}

const BODY = {
  key: 'com.zenuml.confluence-addon-lite',
  clientKey: 'cloud-1',
  baseUrl: 'https://example.atlassian.net/wiki',
  eventType: 'uninstalled',
};

describe('uninstalled endpoint', () => {
  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue(new Response('ok'));
    vi.stubGlobal('fetch', fetchMock);
    vi.mocked(captureError).mockClear();
  });

  it('records the D1 fact once and answers 200', async () => {
    const { response, bind } = await call(BODY);
    expect(response.status).toBe(200);
    expect(bind).toHaveBeenCalledTimes(1);
    expect(bind.mock.calls[0][1]).toBe('uninstalled');
  });

  it('still records the D1 fact when the Zaraz call rejects', async () => {
    fetchMock.mockRejectedValue(new Error('zaraz down'));
    const { response, bind } = await call(BODY);
    expect(response.status).toBe(200);
    expect(bind).toHaveBeenCalledTimes(1);
  });

  it('sends valid JSON to Zaraz when a value contains a double quote', async () => {
    await call({ ...BODY, key: 'evil"key' });
    const [, init] = fetchMock.mock.calls[0];
    const parsed = JSON.parse(init.body as string);
    expect(parsed.events[0].client.appKey).toBe('evil"key');
  });

  it('keeps the legacy lifecycle R2 write next to the canonical archive', async () => {
    const { env } = await call(BODY);
    const keys = env.EVENT_BUCKET.put.mock.calls.map((c: unknown[]) => c[0] as string);
    expect(keys.some((k: string) => k.startsWith('example.atlassian.net/lifecycle/'))).toBe(true);
    expect(keys.some((k: string) => k.startsWith('analytics/raw/forge/'))).toBe(true);
  });

  // Codex review of #1501: before #1501 an unparseable baseUrl threw at URL
  // parsing, before any write. #1501 scheduled the canonical fact first.
  it('writes nothing when baseUrl is not a URL', async () => {
    const { response, bind, env } = await call({ ...BODY, baseUrl: 'not a url' });
    expect(response.status).toBe(200);
    expect(bind).not.toHaveBeenCalled();
    expect(env.EVENT_BUCKET.put).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a Zaraz HTTP error and still records the D1 fact', async () => {
    fetchMock.mockResolvedValue(new Response('unavailable', { status: 503 }));
    const { bind } = await call(BODY);
    expect(bind).toHaveBeenCalledTimes(1);
    expect(captureError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('503') }));
  });
});
