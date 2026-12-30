import { describe, it, expect, vi, beforeEach } from 'vitest';
import { onRequest, buildPageSnapshotKey, type PageCapturePayload } from './forge-page-capture';

const VALID_SECRET = 'test-secret-abc123';

function makePayload(overrides: Partial<PageCapturePayload> = {}): PageCapturePayload {
  return {
    cloudId: 'cloud-abc',
    contentId: '12345',
    contentTitle: 'My Page',
    contentType: 'page',
    versionNumber: 3,
    versionWhen: '2026-05-09T00:00:00.000Z',
    versionBy: 'user-1',
    spaceKey: 'TEAM',
    spaceName: 'Team Space',
    capturedAt: '2026-05-09T01:00:00.000Z',
    body: { value: '<p>hello</p>', representation: 'storage' },
    ...overrides,
  };
}

function makeRequest(payload: unknown, token: string | null = VALID_SECRET): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token !== null) {
    headers['X-Page-Capture-Token'] = token;
  }
  return new Request('https://example.com/forge-page-capture', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

function makeEnv(bucketData: Record<string, unknown> = {}, secretOverride?: string) {
  const first = vi.fn(async () => ({ clientDomain: 'example-tenant.atlassian.net' }));
  const bind = vi.fn(() => ({ first }));
  return {
    PAGE_CAPTURE_SECRET: secretOverride ?? VALID_SECRET,
    PAGE_CAPTURE_ALLOWED_DOMAINS: 'other, example-tenant ',
    DB: { prepare: vi.fn(() => ({ bind })) },
    EVENT_BUCKET: {
      head: vi.fn(async (key: string) => (key in bucketData ? { key } : null)),
      put: vi.fn(async () => undefined),
    },
  };
}

describe('buildPageSnapshotKey', () => {
  it('builds the correct R2 key', () => {
    expect(buildPageSnapshotKey('cloud-1', '99999', 7)).toBe(
      'page-snapshots/cloud-1/99999/v7.json',
    );
  });
});

describe('forge-page-capture onRequest', () => {
  it('returns 405 for methods other than GET and POST', async () => {
    const req = new Request('https://example.com/forge-page-capture', { method: 'PUT' });
    const res = await onRequest({ request: req, env: makeEnv() } as any);
    expect(res.status).toBe(405);
  });

  const makeCheck = () => new Request('https://example.com/forge-page-capture?cloudId=cloud-abc', {
    headers: { 'X-Page-Capture-Token': VALID_SECRET },
  });

  it('answers the eligibility check for a listed site without accessing the bucket', async () => {
    const { EVENT_BUCKET, ...env } = makeEnv();
    const res = await onRequest({ request: makeCheck(), env } as any);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    await expect(res.json()).resolves.toEqual({ allowed: true });
    expect(env.DB.prepare.mock.results[0].value.bind).toHaveBeenCalledWith('cloud-abc');
  });

  it.each([undefined, '', ' , ', 'different-site'])('denies check and storage when the list is %j', async (allowlist) => {
    const env = { ...makeEnv(), PAGE_CAPTURE_ALLOWED_DOMAINS: allowlist };
    const check = await onRequest({ request: makeCheck(), env } as any);
    const store = await onRequest({ request: makeRequest(makePayload()), env } as any);
    await expect(store.json()).resolves.toEqual({ stored: false, reason: 'domain_not_allowed' });
    expect(env.EVENT_BUCKET.head).not.toHaveBeenCalled();
    expect(env.EVENT_BUCKET.put).not.toHaveBeenCalled();
    await expect(check.json()).resolves.toEqual({ allowed: false });
  });

  it.each([undefined, '', ' \t\n', ' , '])('rejects authenticated POST without reading the body when the list is %j', async (allowlist) => {
    const env = { ...makeEnv(), PAGE_CAPTURE_ALLOWED_DOMAINS: allowlist };
    if (allowlist === undefined) delete env.PAGE_CAPTURE_ALLOWED_DOMAINS;
    const request = makeRequest(makePayload());
    const parseBody = vi.spyOn(request, 'json');

    const result = await onRequest({ request, env } as any);

    expect(result.status).toBe(200);
    await expect(result.json()).resolves.toEqual({ stored: false, reason: 'domain_not_allowed' });
    expect(request.bodyUsed).toBe(false);
    expect(parseBody).not.toHaveBeenCalled();
    expect(env.DB.prepare).not.toHaveBeenCalled();
    expect(env.EVENT_BUCKET.head).not.toHaveBeenCalled();
    expect(env.EVENT_BUCKET.put).not.toHaveBeenCalled();
  });

  it('denies check and storage when the site lookup fails', async () => {
    const env = makeEnv();
    env.DB.prepare.mockImplementation(() => { throw new Error('lookup unavailable'); });
    const check = await onRequest({ request: makeCheck(), env } as any);
    const store = await onRequest({ request: makeRequest(makePayload()), env } as any);
    await expect(check.json()).resolves.toEqual({ allowed: false });
    await expect(store.json()).resolves.toEqual({ stored: false, reason: 'domain_not_allowed' });
    expect(env.EVENT_BUCKET.put).not.toHaveBeenCalled();
  });

  it('returns 401 when token is missing', async () => {
    const req = makeRequest(makePayload(), null);
    const res = await onRequest({ request: req, env: makeEnv() } as any);
    expect(res.status).toBe(401);
  });

  it('returns 401 when token is wrong', async () => {
    const req = makeRequest(makePayload(), 'wrong-token');
    const res = await onRequest({ request: req, env: makeEnv() } as any);
    expect(res.status).toBe(401);
  });

  it('returns 500 when PAGE_CAPTURE_SECRET is not configured', async () => {
    const req = makeRequest(makePayload());
    const env = { EVENT_BUCKET: makeEnv().EVENT_BUCKET };
    const res = await onRequest({ request: req, env } as any);
    expect(res.status).toBe(500);
  });

  it('returns 500 when EVENT_BUCKET is not configured', async () => {
    const req = makeRequest(makePayload());
    const env = { PAGE_CAPTURE_SECRET: VALID_SECRET };
    const res = await onRequest({ request: req, env } as any);
    expect(res.status).toBe(500);
  });

  it('returns 400 when cloudId is missing', async () => {
    const req = makeRequest(makePayload({ cloudId: '' }));
    const res = await onRequest({ request: req, env: makeEnv() } as any);
    expect(res.status).toBe(400);
  });

  it('returns 400 when contentId is missing', async () => {
    const req = makeRequest(makePayload({ contentId: '' }));
    const res = await onRequest({ request: req, env: makeEnv() } as any);
    expect(res.status).toBe(400);
  });

  it('writes to R2 and returns stored:true for a new version', async () => {
    const env = makeEnv({});
    const req = makeRequest(makePayload());
    const res = await onRequest({ request: req, env } as any);
    expect(res.status).toBe(200);

    const body = await res.json() as { stored: boolean; key: string };
    expect(body.stored).toBe(true);
    expect(body.key).toBe('page-snapshots/cloud-abc/12345/v3.json');
    expect(env.EVENT_BUCKET.put).toHaveBeenCalledOnce();
    expect(env.EVENT_BUCKET.put).toHaveBeenCalledWith(
      'page-snapshots/cloud-abc/12345/v3.json',
      expect.any(String),
      expect.objectContaining({ httpMetadata: { contentType: 'application/json' } }),
    );
  });

  it('skips write and returns stored:false when version already exists', async () => {
    const existingKey = 'page-snapshots/cloud-abc/12345/v3.json';
    const env = makeEnv({ [existingKey]: { key: existingKey } });
    const req = makeRequest(makePayload());
    const res = await onRequest({ request: req, env } as any);
    expect(res.status).toBe(200);

    const body = await res.json() as { stored: boolean; reason: string };
    expect(body.stored).toBe(false);
    expect(body.reason).toBe('already_exists');
    expect(env.EVENT_BUCKET.put).not.toHaveBeenCalled();
  });
});
