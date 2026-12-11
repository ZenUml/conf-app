import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it } from 'vitest';
import { onRequestGet, onRequestPost, onRequestPut, onRequestPatch } from './csat-followup';
import { LITE_APP_ID } from '../metrics-cache/snapshot/common';
import type { ForgeRequestContext } from '../utils/authenticate';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

const identity = {
  cloudId: 'test-cloud',
  accountId: 'test-account',
  forgeAppId: LITE_APP_ID,
  installationId: 'test-installation',
};
const submission = { submissionId: 'a4ffdc91-2b17-436c-9463-d2ff96589bf4', score: 2, comment: '  Slow  ' };

let db: InstanceType<typeof DatabaseSync>;
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(readFileSync('functions/migrations/0045_csat_followup.sql', 'utf8'));
});

function call(method: 'GET' | 'POST' | 'PUT' | 'PATCH', body: object, fit: ForgeRequestContext = identity) {
  const handler = { GET: onRequestGet, POST: onRequestPost, PUT: onRequestPut, PATCH: onRequestPatch }[method];
  const init = method === 'GET' ? { method } : { method, body: JSON.stringify(body) };
  return handler({
    request: new Request('https://test.invalid/api/csat-followup', init),
    env: {
      DB: {
        prepare(sql: string) {
          const statement = db.prepare(sql);
          return {
            bind(...values: Array<string | number | null>) {
              return {
                first: async () => statement.get(...values) ?? null,
                run: async () => statement.run(...values),
              };
            },
          };
        },
      },
    },
    data: { forgeContext: fit },
  } as unknown as Parameters<typeof handler>[0]);
}

async function start() {
  return (await call('POST', submission)).json<{ reference: string }>();
}

describe('CSAT follow-up', () => {
  it('requires signed-in Forge identity and stores a single response against the verified tenant and account', async () => {
    expect((await call('POST', submission, {})).status).toBe(401);
    const first = await call('POST', { ...submission, cloudId: 'forged', accountId: 'forged' });
    expect(first.status).toBe(201);
    const { reference } = await first.json<{ reference: string }>();
    expect(reference).toMatch(/^CSF-[A-Z0-9]{12}$/);
    expect(await start()).toEqual({ reference });
    expect(db.prepare('SELECT cloudId, accountId, product, score, comment, status FROM CsatFollowup').all()).toEqual([{
      cloudId: 'test-cloud', accountId: 'test-account', product: 'lite', score: 2, comment: 'Slow', status: 'pending_return',
    }]);
  });

  it.each([{ score: 3, comment: '  ' }, { score: 0, comment: 'text' }, { score: 6, comment: 'text' }])(
    'rejects a nonqualifying or invalid submission %o', async (input) => {
      expect((await call('POST', { ...submission, ...input })).status).toBe(400);
    },
  );

  it('claims the return row once and never discloses its comment or email', async () => {
    const { reference } = await start();
    for (const fit of [{ ...identity, cloudId: 'other-cloud' }, { ...identity, accountId: 'other-account' }]) {
      expect(await (await call('GET', {}, fit)).json()).toEqual({ pending: false });
      expect(await (await call('PUT', {}, fit)).json()).toEqual({ followup: null });
      expect((await call('PATCH', { reference, stage: 'initial', action: 'decline' }, fit)).status).toBe(409);
    }
    expect(await (await call('GET', {})).json()).toEqual({ pending: true });
    const claims = await Promise.all([call('PUT', {}), call('PUT', {})]);
    expect(await Promise.all(claims.map((result) => result.json()))).toEqual([
      { followup: { reference, product: 'lite' } }, { followup: null },
    ]);
    expect(await (await call('PUT', {})).json()).toEqual({ followup: null });
    expect(await (await call('GET', {})).json()).toEqual({ pending: false });
  });

  it('expires a pending return after 30 days', async () => {
    await start();
    db.prepare("UPDATE CsatFollowup SET createdAt = datetime('now', '-31 days')").run();
    expect(await (await call('GET', {})).json()).toEqual({ pending: false });
    expect(await (await call('PUT', {})).json()).toEqual({ followup: null });
    expect(db.prepare('SELECT status FROM CsatFollowup').get()).toEqual({ status: 'expired' });
  });

  it.each(['initial', 'return'])('validates and idempotently saves an email at the %s stage', async (stage) => {
    const { reference } = await start();
    if (stage === 'return') await call('PUT', {});
    const answer = { reference, stage, action: 'email' };
    expect((await call('PATCH', { ...answer, email: 'invalid' })).status).toBe(400);
    expect(db.prepare('SELECT email FROM CsatFollowup').get()).toEqual({ email: null });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await call('PATCH', { ...answer, email: 'name@example.com' })).status).toBe(200);
    }
    expect(db.prepare('SELECT status, email FROM CsatFollowup').get()).toEqual({
      status: 'email_given', email: 'name@example.com',
    });
    expect(await (await call('PUT', {})).json()).toEqual({ followup: null });
  });

  it.each([
    ['initial', 'decline', 'declined'],
    ['return', 'decline', 'declined'],
    ['return', 'expire', 'expired'],
  ])('consumes the response at %s stage on %s', async (stage, action, status) => {
    const { reference } = await start();
    if (stage === 'return') await call('PUT', {});
    expect((await call('PATCH', { reference, stage, action })).status).toBe(200);
    expect(await (await call('PUT', {})).json()).toEqual({ followup: null });
    expect(db.prepare('SELECT status FROM CsatFollowup').get()).toEqual({ status });
  });

  it('honors an answer in the original tab even if the return prompt opened in another tab', async () => {
    const { reference } = await start();
    await call('PUT', {});
    expect((await call('PATCH', { reference, stage: 'initial', action: 'decline' })).status).toBe(200);
    expect((await call('PATCH', { reference, stage: 'return', action: 'expire' })).status).toBe(409);
    expect(db.prepare('SELECT status FROM CsatFollowup').get()).toEqual({ status: 'declined' });
  });

  it('returns a retryable response when the database write fails', async () => {
    db.close();
    expect((await call('POST', submission)).status).toBe(503);
  });

  it('uses the account and date index for the return lookup', () => {
    const plan = db.prepare(`
      EXPLAIN QUERY PLAN SELECT reference FROM CsatFollowup
      WHERE cloudId = ? AND accountId = ? AND status = 'pending_return'
        AND createdAt > datetime('now', '-30 days')
      ORDER BY createdAt DESC LIMIT 1
    `).get(identity.cloudId, identity.accountId);
    expect(plan?.detail).toMatch(/SEARCH.*csat_followup_account/);
  });
});
