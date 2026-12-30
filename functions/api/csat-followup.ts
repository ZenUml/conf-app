import type { ForgeRequestData } from '../utils/authenticate';
import { productTypeForAppId, type ProductType } from '../metrics-cache/snapshot/common';
import { json } from '../OkResponse';
import { isUuid } from '../utils/ids';
import { sha256Hex } from '../../src/lib/sha256Hex';
import { CSAT_COMMENT_MAX_LENGTH, CSAT_REFERENCE_PATTERN, isCsatEmail, shouldStartCsatConversation } from '../../shared/csatFollowup';

interface Env { DB?: D1Database; KV_FEATURE_FLAGS?: KVNamespace }
type Context = Parameters<PagesFunction<Env, string, ForgeRequestData>>[0];
type Identity = { cloudId: string; accountId: string; installationId: string; product: ProductType };
type Operation = (db: D1Database, identity: Identity, input: Record<string, unknown>, enabled: boolean) => Promise<Response>;
const CUTOFF = "datetime('now', '-90 days')";
const OWNED = `cloudId = ? AND accountId = ? AND product = ? AND updatedAt >= ${CUTOFF}`;
const AVAILABLE_REPLY = "status = 'replied' AND showCount < 3";
const NOTICE = `reference, product, replyId,
  (SELECT substr(body, 1, 121) FROM CsatMessage WHERE id = CsatConversation.replyId) AS preview`;
const MESSAGE_HISTORY_LIMIT = 50;

function response(payload: object, status = 200) {
  return json(payload, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function handle({ request, env, data }: Context, operation: Operation) {
  const { cloudId, accountId, installationId, forgeAppId } = data.forgeContext ?? {};
  if (!cloudId || !accountId?.trim() || !installationId || !forgeAppId) return response({ error: 'unauthorized' }, 401);
  const product = productTypeForAppId(forgeAppId);
  if (!product) return response({ error: 'unauthorized' }, 401);
  // The switch gates the conversation and the reply notice. A rating's comment
  // is saved either way, so POST always goes through.
  const enabled = await env.KV_FEATURE_FLAGS?.get(`csat-conversation:${product}`, { cacheTtl: 30 }) === 'on';
  if (!enabled && request.method !== 'POST') {
    if (request.method === 'PUT') return response({ followup: null });
    if (request.method === 'GET' && !new URL(request.url).searchParams.has('reference')) {
      return response({ pending: false });
    }
    return response({ error: 'conversation_disabled' }, 403);
  }
  if (!env.DB) return response({ error: 'server_configuration' }, 503);
  const input: unknown = request.method === 'GET'
    ? Object.fromEntries(new URL(request.url).searchParams)
    : await request.json().catch(() => null);
  if (!input || typeof input !== 'object' || Array.isArray(input)) return response({ error: 'invalid_input' }, 400);
  try {
    return await operation(env.DB, { cloudId, accountId, installationId, product }, input as Record<string, unknown>, enabled);
  } catch {
    // Database errors can contain private message text.
    return response({ error: 'storage_unavailable', retryable: true }, 503);
  }
}

export const onRequestPost = (context: Context) => handle(context, async (db, identity, input, enabled) => {
  const { submissionId, score, comment } = input;
  if (!isUuid(submissionId, { strictVersion: true })
    || typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 5
    || typeof comment !== 'string' || comment.length > CSAT_COMMENT_MAX_LENGTH
    || !shouldStartCsatConversation(score, comment)) return response({ error: 'invalid_submission' }, 400);

  const { cloudId, accountId, installationId, product } = identity;
  const key = JSON.stringify([installationId, cloudId, accountId, submissionId]);
  const reference = 'CSF-' + (await sha256Hex(key)).slice(0, 12).toUpperCase();
  // The client keeps one submissionId across retries, so a retry updates the
  // record of an earlier attempt instead of adding one.
  await db.batch([
    db.prepare(`
      INSERT INTO CsatConversation (reference, cloudId, accountId, product, score)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT (reference) DO UPDATE SET score = excluded.score
    `).bind(reference, cloudId, accountId, product, score),
    db.prepare(`
      INSERT INTO CsatMessage (conversationId, submissionId, author, body)
      SELECT id, ?, 'user', ? FROM CsatConversation
      WHERE reference = ? AND ${OWNED}
      ON CONFLICT (conversationId, submissionId) DO UPDATE SET body = excluded.body WHERE author = 'user'
    `).bind(submissionId, comment.trim(), reference, cloudId, accountId, product),
  ]);
  // No reference while the switch is off: the client then offers no conversation.
  return response(enabled ? { reference } : { disabled: true, saved: true }, 201);
});

export const onRequestGet = (context: Context) => handle(context, async (db, identity, input) => {
  const { reference } = input;
  const owner = [identity.cloudId, identity.accountId, identity.product];
  if (reference === undefined) {
    // Read only: a lookup whose answer is late or lost must not use up a showing.
    const followup = await db.prepare(`
      SELECT ${NOTICE} FROM CsatConversation WHERE ${OWNED} AND ${AVAILABLE_REPLY}
      ORDER BY updatedAt DESC, id DESC LIMIT 1
    `).bind(...owner).first();
    return response(followup ? { pending: true, followup } : { pending: false });
  }
  if (typeof reference !== 'string' || !CSAT_REFERENCE_PATTERN.test(reference)) {
    return response({ error: 'invalid_reference' }, 400);
  }
  const row = await db.prepare(`
    SELECT id, product, score, replyId, status,
      (SELECT id FROM CsatMessage WHERE conversationId = CsatConversation.id ORDER BY id LIMIT 1) AS openingMessageId
    FROM CsatConversation WHERE reference = ? AND ${OWNED}
  `).bind(reference, ...owner).first<{
    id: number; product: string; score: number; replyId: number | null; status: string; openingMessageId: number | null;
  }>();
  if (!row) return response({ error: 'conversation_not_found' }, 404);
  const { id, ...metadata } = row;
  const { results: messages } = await db.prepare(`
    SELECT id, author, body, createdAt FROM CsatMessage WHERE conversationId = ? ORDER BY id DESC LIMIT ?
  `).bind(id, MESSAGE_HISTORY_LIMIT).all();
  return response({ ...metadata, messages: messages.reverse() });
});

/** Count one showing, sent by the notice once the user can see it. */
export const onRequestPut = (context: Context) => handle(context, async (db, identity, input) => {
  const { reference, replyId } = input;
  const owner = [identity.cloudId, identity.accountId, identity.product];
  if (reference === undefined && replyId === undefined) {
    // Clients before the read-only lookup send `PUT {}` before they show the
    // notice and take its content from this answer. Delete this branch, and the
    // `pending` field of the lookup, when no installed version of Lite, Full,
    // Diagramly or AsyncAPI sends `PUT {}` any more.
    const followup = await db.prepare(`
      UPDATE CsatConversation SET showCount = showCount + 1
      WHERE id = (
        SELECT id FROM CsatConversation WHERE ${OWNED} AND ${AVAILABLE_REPLY}
        ORDER BY updatedAt DESC, id DESC LIMIT 1
      )
      RETURNING ${NOTICE}
    `).bind(...owner).first();
    return response({ followup });
  }
  if (typeof reference !== 'string' || !CSAT_REFERENCE_PATTERN.test(reference)
    || typeof replyId !== 'number' || !Number.isSafeInteger(replyId) || replyId < 1) {
    return response({ error: 'invalid_showing' }, 400);
  }
  // The reply ID keeps a notice that is still open from using up a newer reply.
  const row = await db.prepare(`
    UPDATE CsatConversation SET showCount = showCount + 1
    WHERE reference = ? AND ${OWNED} AND replyId = ? AND ${AVAILABLE_REPLY} RETURNING id
  `).bind(reference, ...owner, replyId).first();
  return response({ counted: Boolean(row) });
});

export const onRequestPatch = (context: Context) => handle(context, async (db, identity, input) => {
  const { reference, action, replyId } = input;
  if (typeof reference !== 'string' || !CSAT_REFERENCE_PATTERN.test(reference)) return response({ error: 'invalid_reference' }, 400);
  const owner = [identity.cloudId, identity.accountId, identity.product];
  if (action === 'email') {
    const email = typeof input.email === 'string' ? input.email.trim() : '';
    if (!isCsatEmail(email)) return response({ error: 'invalid_email' }, 400);
    const row = await db.prepare(`
      UPDATE CsatConversation SET email = ? WHERE reference = ? AND ${OWNED} AND status <> 'resolved' RETURNING id
    `).bind(email, reference, ...owner).first();
    return row ? response({ ok: true }) : response({ error: 'conversation_not_found' }, 404);
  }
  if (typeof replyId !== 'number' || !Number.isSafeInteger(replyId) || replyId < 1) {
    return response({ error: 'invalid_action' }, 400);
  }
  if (action === 'resolve') {
    const row = await db.prepare(`
      UPDATE CsatConversation SET status = 'resolved', updatedAt = CURRENT_TIMESTAMP
      WHERE reference = ? AND ${OWNED} AND replyId = ? AND status IN ('replied', 'resolved') RETURNING id
    `).bind(reference, ...owner, replyId).first();
    return row ? response({ ok: true }) : response({ error: 'reply_changed' }, 409);
  }
  if (action !== 'reply') return response({ error: 'invalid_action' }, 400);
  const { submissionId } = input;
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  if (!isUuid(submissionId, { strictVersion: true }) || !body || body.length > CSAT_COMMENT_MAX_LENGTH) {
    return response({ error: 'invalid_message' }, 400);
  }
  const row = await db.prepare(`
    INSERT INTO CsatMessage (conversationId, submissionId, author, body)
    SELECT id, ?, 'user', ? FROM CsatConversation WHERE reference = ? AND ${OWNED}
      AND replyId = ? AND status = 'replied'
    ON CONFLICT (conversationId, submissionId) DO NOTHING RETURNING id
  `).bind(submissionId, body, reference, ...owner, replyId).first();
  if (row) return response({ ok: true });
  const existing = await db.prepare(`
    SELECT m.id FROM CsatConversation c JOIN CsatMessage m ON m.conversationId = c.id
    WHERE c.reference = ? AND ${OWNED} AND m.submissionId = ? AND m.author = 'user' AND m.body = ?
  `).bind(reference, ...owner, submissionId, body).first();
  return existing ? response({ ok: true }) : response({ error: 'reply_changed' }, 409);
});
