import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/requestUtils', () => ({ getAuthorizationHeader: vi.fn(() => 'valid-fit') }));
vi.mock('../utils/authenticate', () => ({ validateContextToken: vi.fn() }));
vi.mock('../utils/sentry', () => ({ captureError: vi.fn() }));

import { validateContextToken } from '../utils/authenticate';
import { onRequest } from './space-status';

// Item 236: the Lite macro viewer learns "this site's free Lite subscription
// was cancelled" from the space-status call it already makes on every render.
const LITE_APP_ID = '8ad26115-211f-4216-971b-0540f606303d';
const OTHER_APP_ID = '01ede8b1-4e88-451a-b9ef-89eeef93afaf';
const RECORD = JSON.stringify({ predictedUninstall: '2026-12-13' });

function fit(forgeAppId: string, cloudId: string | undefined = 'cloud-a') {
  return { cloudId, forgeAppId, payload: { principal: 'user-a', context: { cloudId } } };
}

function context(query: string, flags: Record<string, string> | null, flagsFail = false) {
  const flagKv = flags === null ? undefined : {
    get: vi.fn(async (key: string) => {
      if (flagsFail) throw new Error('KV unavailable');
      return flags[key] ?? null;
    }),
  };
  return {
    request: new Request(`https://api.example.test/api/space-status?${query}`, { headers: { Authorization: 'Bearer valid-fit' } }),
    env: {
      ALLOWED_FORGE_APP_IDS: 'ids',
      SPACE_LICENSE_KV: { get: vi.fn(async () => null) },
      DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) },
      KV_FEATURE_FLAGS: flagKv,
    },
  } as any;
}

async function read(ctx: any) {
  const response = await onRequest(ctx);
  return { response, body: await response.json() as Record<string, unknown> };
}

describe('space-status liteLicenceInactive', () => {
  beforeEach(() => {
    vi.mocked(validateContextToken).mockResolvedValue(fit(LITE_APP_ID) as any);
  });

  it('adds the record for a Lite site by cloud ID and disallows caching the response', async () => {
    const ctx = context('spaceKey=ENG', { 'lite-licence-inactive:cloud-a': RECORD });
    const { response, body } = await read(ctx);
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ isPaid: false, decisionKnown: true, liteLicenceInactive: { predictedUninstall: '2026-12-13' } });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(ctx.env.KV_FEATURE_FLAGS.get).toHaveBeenCalledWith('lite-licence-inactive:cloud-a');
  });

  it('omits the field when the site has no record', async () => {
    const { body } = await read(context('spaceKey=ENG', {}));
    expect(body).not.toHaveProperty('liteLicenceInactive');
  });

  it('omits the field for a malformed record', async () => {
    const { body } = await read(context('spaceKey=ENG', { 'lite-licence-inactive:cloud-a': '{"predictedUninstall":"13 Dec"}' }));
    expect(body).not.toHaveProperty('liteLicenceInactive');
  });

  it('does not read the key for other apps (Diagramly shares this backend)', async () => {
    vi.mocked(validateContextToken).mockResolvedValue(fit(OTHER_APP_ID) as any);
    const ctx = context('spaceKey=ENG', { 'lite-licence-inactive:cloud-a': RECORD });
    const { body } = await read(ctx);
    expect(body).not.toHaveProperty('liteLicenceInactive');
    expect(ctx.env.KV_FEATURE_FLAGS.get).not.toHaveBeenCalledWith('lite-licence-inactive:cloud-a');
  });

  it('fails soft when the flag KV throws or is unbound', async () => {
    const failing = await read(context('spaceKey=ENG', {}, true));
    expect(failing.response.status).toBe(200);
    expect(failing.body).toMatchObject({ isPaid: false, decisionKnown: true });
    expect(failing.body).not.toHaveProperty('liteLicenceInactive');
    const unbound = await read(context('spaceKey=ENG', null));
    expect(unbound.response.status).toBe(200);
    expect(unbound.body).not.toHaveProperty('liteLicenceInactive');
  });

  it('adds the record when spaceKey is missing (page without a space key)', async () => {
    const { response, body } = await read(context('', { 'lite-licence-inactive:cloud-a': RECORD }));
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(body).toEqual({ isPaid: false, decisionKnown: false, liteLicenceInactive: { predictedUninstall: '2026-12-13' } });
  });

  it.each(['', 'spaceKey=ENG', 'spaceKey=ENG&spaceKey=OPS'])('honors a wildcard exemption even with an inactive record (%s)', async query => {
    const { body } = await read(context(query, { 'lite-licence-inactive:cloud-a': RECORD, PAYWALL_EXEMPTIONS: '{"*":true}' }));
    expect(body).not.toHaveProperty('liteLicenceInactive');
  });

  it('adds the record at the top level of a batch response', async () => {
    const { body } = await read(context('spaceKey=ENG&spaceKey=OPS', { 'lite-licence-inactive:cloud-a': RECORD }));
    expect(body.liteLicenceInactive).toEqual({ predictedUninstall: '2026-12-13' });
    expect(Object.keys(body.statuses as object)).toEqual(['ENG', 'OPS']);
  });
});
