import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet, onRequestPost, onRequestPut, onRequestPatch } from './csat-followup';
import { LITE_APP_ID } from '../metrics-cache/snapshot/common';
import { postTeamReply } from '../../scripts/csat-support-reply.mjs';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const DIAGRAMLY_APP_ID = '01ede8b1-4e88-451a-b9ef-89eeef93afaf';
const viewer = { cloudId: 'site-1', accountId: 'viewer-1', forgeAppId: LITE_APP_ID, installationId: 'install-1' };
const submission = { submissionId: 'a4ffdc91-2b17-436c-9463-d2ff96589bf4', score: 2, comment: '  Slow  ' };
const userMessage = { submissionId: 'b4ffdc91-2b17-436c-9463-d2ff96589bf4', body: 'It works now' };
let db: InstanceType<typeof DatabaseSync>;
const switches = new Map<string, string>();
type BindValue = string | number | null;

beforeEach(() => {
  switches.clear();
  switches.set('csat-conversation:lite', 'on');
  switches.set('csat-conversation:diagramly', 'on');
  db = new DatabaseSync(':memory:');
  db.exec(readFileSync('functions/migrations/0046_csat_conversation.sql', 'utf8'));
});
afterEach(() => db.close());

function call(method: 'GET' | 'POST' | 'PUT' | 'PATCH', body = {}, fit: Partial<typeof viewer> = viewer, query = '') {
  const handler = { GET: onRequestGet, POST: onRequestPost, PUT: onRequestPut, PATCH: onRequestPatch }[method];
  const init = method === 'GET' ? { method } : { method, body: JSON.stringify(body) };
  return handler({
    request: new Request('https://backend.invalid/api/csat-followup' + query, init),
    env: {
      KV_FEATURE_FLAGS: { get: async (key: string) => switches.get(key) ?? null },
      DB: {
        prepare(sql: string) {
          const statement = db.prepare(sql);
          return {
            bind(...values: BindValue[]) {
              return {
                first: async () => statement.get(...values) ?? null,
                all: async () => ({ results: statement.all(...values) }),
                run: async () => ({ meta: { changes: statement.run(...values).changes } }),
              };
            },
          };
        },
        async batch(statements: Array<{ run: () => Promise<object> }>) {
          db.exec('BEGIN');
          try {
            const results = await Promise.all(statements.map(statement => statement.run()));
            db.exec('COMMIT');
            return results;
          } catch (error) {
            db.exec('ROLLBACK');
            throw error;
          }
        },
      },
    },
    data: { forgeContext: fit },
  } as unknown as Parameters<typeof handler>[0]);
}

async function start() {
  const response = await call('POST', { ...submission, cloudId: 'untrusted', accountId: 'untrusted' });
  expect(response.status).toBe(201);
  return (await response.json<{ reference: string }>()).reference;
}

function supportFetch(token = 'test-write-token') {
  return vi.fn(async (_url: string, request: RequestInit) => {
    if (new Headers(request.headers).get('Authorization') !== `Bearer ${token}`) return new Response(null, { status: 403 });
    const { sql, params } = JSON.parse(String(request.body));
    return Response.json({ success: true, result: [{ success: true, results: db.prepare(sql).all(...params) }] });
  });
}

function teamReply(reference: string, body = 'We fixed this', token = 'test-write-token', fetch = supportFetch(), attemptId?: string) {
  return postTeamReply({ reference, body, target: 'staging', accountId: 'a'.repeat(32), token, fetch, attemptId });
}

describe('CSAT conversations', () => {
  it.each([
    LITE_APP_ID,
    DIAGRAMLY_APP_ID,
    'd9e4002b-120b-426b-834b-402a4a5adce7', // Full
    '49017727-af19-4ab6-8d5a-7d28108936b6', // AsyncAPI
  ])('saves the comment but offers no conversation by default for app %s', async forgeAppId => {
    switches.clear();
    const identity = { ...viewer, forgeAppId };
    expect(await (await call('POST', submission, identity)).json()).toEqual({ disabled: true, saved: true });
    expect(await (await call('GET', {}, identity)).json()).toEqual({ pending: false });
    expect(await (await call('PUT', {}, identity)).json()).toEqual({ followup: null });
    expect(db.prepare('SELECT author, body FROM CsatMessage').all()).toEqual([{ author: 'user', body: 'Slow' }]);
  });

  it('keeps one record when a retry carries an edited comment and score', async () => {
    switches.clear();
    await call('POST', submission);
    await call('POST', { ...submission, score: 4, comment: 'Slow to export' });
    expect(db.prepare('SELECT score, status FROM CsatConversation').all()).toEqual([{ score: 4, status: 'open' }]);
    expect(db.prepare('SELECT body FROM CsatMessage').all()).toEqual([{ body: 'Slow to export' }]);
  });

  it('offers a team reply only to the app that owns the conversation on a co-installed site', async () => {
    const reference = await start();
    await teamReply(reference);
    const diagramly = { ...viewer, forgeAppId: DIAGRAMLY_APP_ID, installationId: 'diagramly-install' };
    expect(await (await call('GET', {}, diagramly)).json()).toEqual({ pending: false });
    expect(await (await call('PUT', {}, diagramly)).json()).toEqual({ followup: null });
    expect((await call('GET', {}, diagramly, `?reference=${reference}`)).status).toBe(404);
    expect(await (await call('GET')).json()).toMatchObject({ pending: true, followup: { reference, product: 'lite' } });
    expect(await (await call('PUT')).json()).toMatchObject({ followup: { reference, product: 'lite' } });
    expect(db.prepare('SELECT showCount FROM CsatConversation').get()).toEqual({ showCount: 1 });
  });

  it('refuses conversation actions and hides the reply for a disabled product until it is re-enabled', async () => {
    const reference = await start();
    await teamReply(reference);
    switches.set('csat-conversation:lite', 'off');
    const newSubmission = { ...submission, submissionId: userMessage.submissionId };
    const refused = await call('POST', newSubmission);
    expect(refused.status).toBe(201);
    expect(await refused.json()).toEqual({ disabled: true, saved: true });
    expect(await (await call('GET')).json()).toEqual({ pending: false });
    expect(await (await call('PUT')).json()).toEqual({ followup: null });
    expect((await call('GET', {}, viewer, `?reference=${reference}`)).status).toBe(403);
    expect((await call('PATCH', { reference, action: 'email', email: 'name@example.com' })).status).toBe(403);
    const otherProduct = { ...viewer, forgeAppId: DIAGRAMLY_APP_ID };
    expect(await (await call('PUT', {}, otherProduct)).json()).toEqual({ followup: null });
    expect((await call('GET', {}, otherProduct, `?reference=${reference}`)).status).toBe(404);
    expect(db.prepare('SELECT showCount, email, status FROM CsatConversation').get())
      .toEqual({ showCount: 0, email: null, status: 'replied' });
    expect(db.prepare('SELECT count(*) AS count FROM CsatMessage').get()).toEqual({ count: 3 });
    expect((await call('POST', newSubmission, otherProduct)).status).toBe(201);
    switches.set('csat-conversation:lite', 'on');
    expect(await (await call('PUT')).json()).toMatchObject({ followup: { reference, preview: 'We fixed this' } });
  });

  it('persists only qualifying responses and retries create one owned conversation and first message', async () => {
    expect((await call('POST', submission, {})).status).toBe(401);
    expect((await call('POST', { ...submission, score: 3, comment: ' ' })).status).toBe(400);
    const reference = await start();
    expect(reference).toMatch(/^CSF-[A-Z0-9]{12}$/);
    expect(await start()).toBe(reference);
    expect(db.prepare('SELECT reference, cloudId, accountId, product, score, email, status FROM CsatConversation').all()).toEqual([
      { reference, cloudId: 'site-1', accountId: 'viewer-1', product: 'lite', score: 2, email: null, status: 'open' },
    ]);
    expect(db.prepare('SELECT author, body FROM CsatMessage').all()).toEqual([{ author: 'user', body: 'Slow' }]);
    expect(await (await call('GET')).json()).toEqual({ pending: false });
  });

  it('deduplicates a retry of one operator attempt and accepts identical text on a new send', async () => {
    const reference = await start();
    const body = 'Please reload and try again.';
    const fetch = supportFetch();
    const first = 'a5530dba-30ec-43eb-b346-3066312234fe';
    const second = 'b5530dba-30ec-43eb-b346-3066312234fe';
    await teamReply(reference, body, undefined, fetch, first);
    const { followup } = await (await call('PUT')).json<{ followup: { replyId: number } }>();
    await call('PATCH', { reference, action: 'reply', replyId: followup.replyId, ...userMessage });

    await teamReply(reference, body, undefined, fetch, first);
    expect(db.prepare('SELECT status FROM CsatConversation').get()).toEqual({ status: 'open' });
    await teamReply(reference, body, undefined, fetch, second);
    expect(db.prepare('SELECT status FROM CsatConversation').get()).toEqual({ status: 'replied' });
    expect(db.prepare("SELECT body FROM CsatMessage WHERE author = 'team' ORDER BY id").all()).toEqual([{ body }, { body }]);
  });

  it('old clients: spends one showing per `PUT {}` even if no client acknowledges it', async () => {
    const reference = await start();
    await teamReply(reference);
    const requests = await Promise.all(Array.from({ length: 4 }, () => call('PUT')));
    const claims = await Promise.all(requests.map(request => request.json<{ followup: unknown }>()));
    expect(claims.filter(claim => claim.followup)).toHaveLength(3);
    expect(db.prepare('SELECT showCount FROM CsatConversation').get()).toEqual({ showCount: 3 });
  });

  it('returns the newest reply on lookup without counting it', async () => {
    const reference = await start();
    await teamReply(reference, 'x'.repeat(200));
    for (let i = 0; i < 5; i++) {
      expect(await (await call('GET')).json()).toEqual({
        pending: true, followup: { reference, product: 'lite', replyId: 2, preview: 'x'.repeat(121) },
      });
    }
    expect(db.prepare('SELECT showCount FROM CsatConversation').get()).toEqual({ showCount: 0 });
  });

  it('counts a showing only for its owner and the current reply, up to three', async () => {
    const reference = await start();
    await teamReply(reference);
    const count = async (body: object, fit: Partial<typeof viewer> = viewer) => (await call('PUT', body, fit)).json();
    const shown = { reference, replyId: 2 };
    expect(await count(shown, { ...viewer, accountId: 'other' })).toEqual({ counted: false });
    expect(await count(shown, { ...viewer, cloudId: 'other' })).toEqual({ counted: false });
    expect(await count(shown, { ...viewer, forgeAppId: DIAGRAMLY_APP_ID })).toEqual({ counted: false });
    expect(await count({ ...shown, replyId: 1 })).toEqual({ counted: false });
    switches.set('csat-conversation:lite', 'off');
    expect(await count(shown)).toEqual({ followup: null });
    switches.set('csat-conversation:lite', 'on');
    expect(db.prepare('SELECT showCount FROM CsatConversation').get()).toEqual({ showCount: 0 });

    for (const counted of [true, true, true, false]) expect(await count(shown)).toEqual({ counted });
    expect(db.prepare('SELECT showCount FROM CsatConversation').get()).toEqual({ showCount: 3 });

    await teamReply(reference, 'A newer reply');
    expect(await count(shown)).toEqual({ counted: false });
    expect(await count({ reference, replyId: 3 })).toEqual({ counted: true });
    await call('PATCH', { reference, action: 'resolve', replyId: 3 });
    expect(await count({ reference, replyId: 3 })).toEqual({ counted: false });
    expect(db.prepare('SELECT showCount FROM CsatConversation').get()).toEqual({ showCount: 1 });
  });

  it.each([
    { reference: 'CSF-0123456789AB' }, { replyId: 2 }, { reference: 'bad', replyId: 2 },
    { reference: 'CSF-0123456789AB', replyId: 0 }, { reference: 'CSF-0123456789AB', replyId: '2' },
  ])('refuses an incomplete showing instead of treating it as an old client: %j', async body => {
    await teamReply(await start());
    expect((await call('PUT', body)).status).toBe(400);
    expect(db.prepare('SELECT showCount FROM CsatConversation').get()).toEqual({ showCount: 0 });
  });

  it('returns only the newest 50 messages, ordered oldest to newest within that window', async () => {
    const reference = await start();
    const insert = db.prepare("INSERT INTO CsatMessage (conversationId, submissionId, author, body) VALUES (1, ?, 'team', ?)");
    for (let i = 2; i <= 55; i++) insert.run('test-' + i, 'Message ' + i);
    const { messages, openingMessageId } = await (await call('GET', {}, viewer, `?reference=${reference}`)).json<{ messages: { id: number }[]; openingMessageId: number }>();
    expect(openingMessageId).toBe(1);
    expect(messages.map(message => message.id)).toEqual(Array.from({ length: 50 }, (_, i) => i + 6));
  });

  it('validates optional email and keeps the conversation open', async () => {
    const reference = await start();
    const action = { reference, action: 'email' };
    expect((await call('PATCH', { ...action, email: 'bad' })).status).toBe(400);
    expect((await call('PATCH', { ...action, email: 'name@example.com' }, { ...viewer, cloudId: 'other' })).status).toBe(404);
    expect(db.prepare('SELECT email FROM CsatConversation').get()).toEqual({ email: null });
    expect((await call('PATCH', { ...action, email: 'name@example.com' })).status).toBe(200);
    expect(db.prepare('SELECT email, status FROM CsatConversation').get()).toEqual({ email: 'name@example.com', status: 'open' });
  });

  it('old clients: `GET` then `PUT {}` claims three showings per team reply and again for a new reply', async () => {
    const reference = await start();
    await teamReply(reference);
    const other = { ...viewer, accountId: 'different-viewer' };
    expect(await (await call('GET', {}, other)).json()).toEqual({ pending: false });
    expect(await (await call('PUT', {}, other)).json()).toEqual({ followup: null });
    expect((await call('GET', {}, other, `?reference=${reference}`)).status).toBe(404);
    for (let i = 0; i < 3; i++) {
      expect(await (await call('GET')).json()).toMatchObject({ pending: true });
      expect(await (await call('PUT')).json()).toMatchObject({ followup: { reference, preview: 'We fixed this' } });
    }
    expect(await (await call('GET')).json()).toEqual({ pending: false });
    expect(await (await call('PUT')).json()).toEqual({ followup: null });
    await teamReply(reference, 'The fix is live');
    expect(await (await call('PUT')).json()).toMatchObject({ followup: { reference, preview: 'The fix is live' } });
    expect(await (await call('GET', {}, viewer, `?reference=${reference}`)).json()).toMatchObject({
      score: 2,
      messages: [{ author: 'user', body: 'Slow' }, { author: 'team', body: 'We fixed this' }, { author: 'team', body: 'The fix is live' }],
    });
  });

  it('clears the reminder on reply and resolve, and never reopens a resolved conversation', async () => {
    const reference = await start();
    await teamReply(reference);
    const { followup } = await (await call('PUT')).json<{ followup: { replyId: number } }>();
    const reply = { reference, action: 'reply', replyId: followup.replyId, ...userMessage };
    expect((await call('PATCH', reply)).status).toBe(200);
    expect((await call('PATCH', reply)).status).toBe(200);
    expect(db.prepare('SELECT status FROM CsatConversation').get()).toEqual({ status: 'open' });
    expect(await (await call('GET')).json()).toEqual({ pending: false });
    expect(db.prepare('SELECT body FROM CsatMessage WHERE body = ?').all(userMessage.body)).toHaveLength(1);
    await teamReply(reference, 'Anything else?');
    const next = await (await call('PUT')).json<{ followup: { replyId: number } }>();
    expect((await call('PATCH', { action: 'resolve', reference, replyId: followup.replyId })).status).toBe(409);
    expect((await call('PATCH', { action: 'resolve', reference, replyId: next.followup.replyId })).status).toBe(200);
    expect(await (await call('GET')).json()).toEqual({ pending: false });
    expect(await (await call('PUT')).json()).toEqual({ followup: null });
    await expect(teamReply(reference, 'Cannot reopen')).rejects.toThrow(/resolved/);
    expect(db.prepare('SELECT status FROM CsatConversation').get()).toEqual({ status: 'resolved' });
  });

  it('requires admin write authorization for team replies and never sends email', async () => {
    const reference = await start();
    const fetch = supportFetch();
    await expect(teamReply(reference, 'Hello', '', fetch)).rejects.toThrow(/token/);
    expect(fetch).not.toHaveBeenCalled();
    await expect(teamReply(reference, 'Hello', 'tenant-token', fetch)).rejects.toThrow(/403/);
    expect((await call('PATCH', { reference, action: 'team-reply', body: 'Hello' })).status).toBe(400);
    expect(db.prepare("SELECT body FROM CsatMessage WHERE author = 'team'").all()).toEqual([]);
    await call('PATCH', { reference, action: 'email', email: 'name@example.com' });
    expect(await teamReply(reference, 'A private reply')).toMatchObject({ email: 'name@example.com' });
    expect(db.prepare("SELECT body FROM CsatMessage WHERE author = 'team'").all()).toEqual([{ body: 'A private reply' }]);
  });
});
