import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet, onRequestPost, onRequestPut, onRequestPatch } from './csat-followup';
import { LITE_APP_ID } from '../metrics-cache/snapshot/common';
import { postTeamReply } from '../../scripts/csat-support-reply.mjs';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const viewer = { cloudId: 'site-1', accountId: 'viewer-1', forgeAppId: LITE_APP_ID, installationId: 'install-1' };
const submission = { submissionId: 'a4ffdc91-2b17-436c-9463-d2ff96589bf4', score: 2, comment: '  Slow  ' };
const userMessage = { submissionId: 'b4ffdc91-2b17-436c-9463-d2ff96589bf4', body: 'It works now' };
let db: InstanceType<typeof DatabaseSync>;
type BindValue = string | number | null;

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(readFileSync('functions/migrations/0046_csat_conversation.sql', 'utf8'));
  db.exec(readFileSync('functions/migrations/0047_csat_reply_reservation.sql', 'utf8'));
});
afterEach(() => db.close());

function call(method: 'GET' | 'POST' | 'PUT' | 'PATCH', body = {}, fit: Partial<typeof viewer> = viewer, query = '') {
  const handler = { GET: onRequestGet, POST: onRequestPost, PUT: onRequestPut, PATCH: onRequestPatch }[method];
  const init = method === 'GET' ? { method } : { method, body: JSON.stringify(body) };
  return handler({
    request: new Request('https://backend.invalid/api/csat-followup' + query, init),
    env: {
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

  it('leaves the reminder budget intact when a reservation never renders', async () => {
    const reference = await start();
    await teamReply(reference);
    const { followup, reservationId } = await (await call('PUT')).json<{
      followup: { replyId: number };
      reservationId: string;
    }>();
    expect(db.prepare('SELECT showCount FROM CsatConversation').get()).toEqual({ showCount: 0 });
    expect(await (await call('PUT')).json()).toEqual({ followup: null });
    db.exec("UPDATE CsatConversation SET reservationExpiresAt = datetime('now', '-1 second')");
    const replacement = await (await call('PUT')).json<{ reservationId: string }>();
    const impression = { reference, replyId: followup.replyId, action: 'impression' };
    expect((await call('PATCH', { ...impression, reservationId })).status).toBe(409);
    expect((await call('PATCH', { ...impression, reservationId: replacement.reservationId })).status).toBe(200);
    expect((await call('PATCH', { ...impression, reservationId: replacement.reservationId })).status).toBe(409);
    expect(db.prepare('SELECT showCount FROM CsatConversation').get()).toEqual({ showCount: 1 });
  });

  it('returns only the newest 50 messages, ordered oldest to newest within that window', async () => {
    const reference = await start();
    const insert = db.prepare("INSERT INTO CsatMessage (conversationId, submissionId, author, body) VALUES (1, ?, 'team', ?)");
    for (let i = 2; i <= 55; i++) insert.run('test-' + i, 'Message ' + i);
    const { messages } = await (await call('GET', {}, viewer, `?reference=${reference}`)).json<{ messages: { id: number }[] }>();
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

  it('claims three impressions per team reply and preserves the thread for a new reply', async () => {
    const reference = await start();
    await teamReply(reference);
    const other = { ...viewer, accountId: 'different-viewer' };
    expect(await (await call('GET', {}, other)).json()).toEqual({ pending: false });
    expect((await call('GET', {}, other, `?reference=${reference}`)).status).toBe(404);
    for (let i = 0; i < 3; i++) {
      expect(await (await call('GET')).json()).toEqual({ pending: true });
      const claim = await (await call('PUT')).json<{ followup: { replyId: number }; reservationId: string }>();
      expect(claim).toMatchObject({ followup: { reference, preview: 'We fixed this' } });
      const impression = { reference, replyId: claim.followup.replyId, action: 'impression', reservationId: claim.reservationId };
      expect((await call('PATCH', impression, other)).status).toBe(409);
      expect((await call('PATCH', impression)).status).toBe(200);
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
