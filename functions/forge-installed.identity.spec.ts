// @vitest-environment node

// Runs the handler with a really signed Forge Invocation Token and the real D1
// schema; only the network (Atlassian's key set) is replaced.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

vi.mock('./utils/sentry', () => ({ captureError: vi.fn() }));

import { onRequest } from './forge-installed';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

const APP_ID = '8ad26115-211f-4216-971b-0540f606303d';
const OTHER_APP_ID = '99999999-1111-4111-8111-999999999999';
const SITE_A = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const SITE_B = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
const INSTALLATION_A = '11111111-aaaa-4aaa-8aaa-111111111111';
const INSTALLATION_B = '22222222-bbbb-4bbb-8bbb-222222222222';

let sqlite: any;
let privateKey: CryptoKey;
let jwks: { keys: unknown[] };

const db = () => ({
  prepare: (sql: string) => {
    let values: any[] = [];
    const statement = {
      bind: (...args: any[]) => { values = args; return statement; },
      first: async () => sqlite.prepare(sql).get(...values) ?? null,
      run: async () => sqlite.prepare(sql).run(...values),
    };
    return statement;
  },
});

/** The token carries ARIs; the notification body carries bare IDs. */
function tokenForSiteA() {
  const apiBaseUrl = `https://api.atlassian.com/ex/confluence/${SITE_A}`;
  const installationId = `ari:cloud:ecosystem::installation/${INSTALLATION_A}`;
  return new SignJWT({
    app: {
      id: `ari:cloud:ecosystem::app/${APP_ID}`,
      installationId,
      apiBaseUrl,
      installation: { id: installationId, contexts: [{ name: 'confluence', cloudId: SITE_A, apiBaseUrl }] },
      environment: { id: `ari:cloud:ecosystem::environment/${APP_ID}/env-1`, type: 'PRODUCTION' },
    },
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setIssuer('forge/invocation-token')
    .setAudience(`ari:cloud:ecosystem::app/${APP_ID}`)
    .setIssuedAt()
    .setNotBefore('0s')
    .setExpirationTime('2m')
    .sign(privateKey);
}

function notification(overrides: Record<string, unknown> = {}) {
  return {
    eventType: 'avi:forge:installed:app',
    id: INSTALLATION_A,
    context: `ari:cloud:confluence::site/${SITE_A}`,
    installerAccountId: 'installer-a',
    app: { id: APP_ID, name: 'ZenUML Lite', ownerAccountId: 'owner', version: '1.0.0' },
    environment: { id: 'env-1' },
    permissions: { scopes: [], external: { fetch: { backend: [], client: [] } }, frames: [], scripts: [] },
    ...overrides,
  };
}

async function send(body: unknown) {
  const waitUntil = vi.fn();
  const request = new Request('https://backend.example/forge-installed', {
    method: 'POST',
    headers: { Authorization: `Bearer ${await tokenForSiteA()}` },
    body: JSON.stringify(body),
  });
  const env = { ALLOWED_FORGE_APP_IDS: `${APP_ID},${OTHER_APP_ID}`, DB: db(), MIXPANEL_TOKEN: 'tok' };
  const response = await (onRequest({ request, env, waitUntil } as any) as Promise<Response>);
  return { response, waitUntil };
}

const installations = () => sqlite
  .prepare('SELECT installationId, cloudId, context, appId, installerAccountId FROM ForgeInstallation ORDER BY installationId')
  .all().map((row: object) => ({ ...row }));

const apps = () => sqlite.prepare('SELECT appId FROM ForgeApp').all().map((row: any) => row.appId);

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey as CryptoKey;
  jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'test', alg: 'RS256', use: 'sig' }] };
  vi.stubGlobal('fetch', vi.fn(async (input: any) => (
    String(input?.url ?? input).endsWith('/.well-known/jwks.json')
      ? Response.json(jwks)
      : new Response('{}', { status: 200 })
  )));
});

afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  sqlite = new DatabaseSync(':memory:');
  for (const file of ['0006_add_forge_installation', '0007_drop_unique_constraints', '0009_add_forge_cloudid', '0010_add_atlassian_instance']) {
    sqlite.exec(readFileSync(`functions/migrations/${file}.sql`, 'utf8'));
  }
});

afterEach(() => vi.restoreAllMocks());

describe('forge-installed identity', () => {
  it('records a notification that matches its token', async () => {
    const { response, waitUntil } = await send(notification());

    expect(response.status).toBe(200);
    expect(installations()).toEqual([{
      installationId: INSTALLATION_A,
      cloudId: SITE_A,
      context: `ari:cloud:confluence::site/${SITE_A}`,
      appId: APP_ID,
      installerAccountId: 'installer-a',
    }]);
    expect(waitUntil).toHaveBeenCalled();
  });

  it('accepts the same IDs written as ARIs', async () => {
    const { response } = await send(notification({
      id: `ari:cloud:ecosystem::installation/${INSTALLATION_A}`,
      app: { ...notification().app, id: `ari:cloud:ecosystem::app/${APP_ID}` },
    }));

    expect(response.status).toBe(200);
    expect(installations()).toHaveLength(1);
  });

  it.each([
    ['site', { context: `ari:cloud:confluence::site/${SITE_B}` }],
    ['missing site', { context: undefined }],
    ['installation', { id: INSTALLATION_B }],
    ['app', { app: { ...notification().app, id: OTHER_APP_ID } }],
  ])('records nothing when the notification does not match its token: %s', async (_name, overrides) => {
    const { response, waitUntil } = await send(notification(overrides));

    expect(response.status).toBe(403);
    expect(installations()).toEqual([]);
    expect(apps()).toEqual([]);
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it('leaves an existing record unchanged when the notification does not match its token', async () => {
    sqlite.prepare('INSERT INTO ForgeApp (appId, name, ownerAccountId, version) VALUES (?, ?, ?, ?)')
      .run(APP_ID, 'ZenUML Lite', 'owner', '1.0.0');
    sqlite.prepare(`INSERT INTO ForgeInstallation
      (installationId, context, installerAccountId, eventType, appId, environmentId, permissions, cloudId)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(INSTALLATION_B, `ari:cloud:confluence::site/${SITE_B}`, 'installer-b', 'avi:forge:installed:app', APP_ID, 'env-1', '{}', SITE_B);
    const before = installations();

    await send(notification({ id: INSTALLATION_B, context: `ari:cloud:confluence::site/${SITE_B}` }));

    expect(installations()).toEqual(before);
  });
});
