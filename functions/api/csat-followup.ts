import type { ForgeRequestData } from '../utils/authenticate';
import { productTypeForAppId } from '../metrics-cache/snapshot/common';
import { json } from '../OkResponse';
import { sha256Hex } from '../../src/lib/sha256Hex';
import {
  CSAT_COMMENT_MAX_LENGTH, CSAT_REFERENCE_PATTERN, isCsatEmail, shouldAskCsatFollowup,
} from '../../shared/csatFollowup';

interface Env {
  DB?: D1Database;
}

type Context = Parameters<PagesFunction<Env, string, ForgeRequestData>>[0];
type Identity = { cloudId: string; accountId: string; installationId: string; forgeAppId: string };
type Operation = (db: D1Database, identity: Identity, input: Record<string, unknown>) => Promise<Response>;

const RETURN_CUTOFF = "datetime('now', '-30 days')";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function response(payload: object, status = 200) {
  return json(payload, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function handle({ request, env, data }: Context, operation: Operation) {
  const { cloudId, accountId, installationId, forgeAppId } = data.forgeContext ?? {};
  if (!cloudId || !accountId?.trim() || !installationId || !forgeAppId) {
    return response({ error: 'unauthorized' }, 401);
  }
  if (!env.DB) return response({ error: 'server_configuration' }, 503);

  const input: unknown = request.method === 'GET' ? {} : await request.json().catch(() => null);
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return response({ error: 'invalid_input' }, 400);
  }

  try {
    return await operation(env.DB, { cloudId, accountId, installationId, forgeAppId }, input as Record<string, unknown>);
  } catch {
    // D1 errors may contain customer text. Return a stable retryable error.
    return response({ error: 'storage_unavailable', retryable: true }, 503);
  }
}

/** Persist the pending return before the initial prompt renders. */
export const onRequestPost = (context: Context) => handle(context, async (db, identity, input) => {
  const { submissionId, score, comment } = input;
  const product = productTypeForAppId(identity.forgeAppId);
  if (!product || typeof submissionId !== 'string' || !UUID.test(submissionId)
    || typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 5
    || typeof comment !== 'string' || comment.length > CSAT_COMMENT_MAX_LENGTH
    || !shouldAskCsatFollowup(score, comment)) {
    return response({ error: 'invalid_submission' }, 400);
  }

  const key = JSON.stringify([identity.installationId, identity.cloudId, identity.accountId, submissionId]);
  const reference = 'CSF-' + (await sha256Hex(key)).slice(0, 12).toUpperCase();
  const saved = await db.prepare(`
    INSERT INTO CsatFollowup (reference, cloudId, accountId, product, score, comment, status)
    VALUES (?, ?, ?, ?, ?, ?, 'pending_return')
    ON CONFLICT(reference) DO UPDATE SET reference = excluded.reference
    WHERE cloudId = excluded.cloudId AND accountId = excluded.accountId
      AND product = excluded.product AND score = excluded.score AND comment = excluded.comment
    RETURNING reference
  `).bind(reference, identity.cloudId, identity.accountId, product, score, comment.trim()).first();
  return saved ? response({ reference }, 201) : response({ error: 'submission_conflict' }, 409);
});

/** The ordinary page load reads only the two indexed date ranges for the viewer. */
export const onRequestGet = (context: Context) => handle(context, async (db, identity) => {
  const args = [identity.cloudId, identity.accountId];
  const state = await db.prepare(`
    SELECT EXISTS (
      SELECT 1 FROM CsatFollowup WHERE cloudId = ? AND accountId = ?
        AND status = 'pending_return' AND createdAt > ${RETURN_CUTOFF}
    ) AS pending, EXISTS (
      SELECT 1 FROM CsatFollowup WHERE cloudId = ? AND accountId = ?
        AND status IN ('pending_return', 'return_shown') AND createdAt <= ${RETURN_CUTOFF}
    ) AS stale
  `).bind(...args, ...args).first<{ pending: number; stale: number }>();
  if (state?.stale) {
    await db.prepare(`
      UPDATE CsatFollowup SET status = 'expired', updatedAt = CURRENT_TIMESTAMP
      WHERE cloudId = ? AND accountId = ? AND status IN ('pending_return', 'return_shown')
        AND createdAt <= ${RETURN_CUTOFF}
    `).bind(...args).run();
  }
  return response({ pending: state?.pending === 1 });
});

/** The UPDATE owns the return impression across browser tabs and app variants. */
export const onRequestPut = (context: Context) => handle(context, async (db, identity) => {
  const claim = await db.prepare(`
      UPDATE CsatFollowup SET status = 'return_shown', updatedAt = CURRENT_TIMESTAMP
      WHERE reference = (
        SELECT reference FROM CsatFollowup
        WHERE cloudId = ? AND accountId = ? AND status = 'pending_return'
          AND createdAt > ${RETURN_CUTOFF}
        ORDER BY createdAt DESC LIMIT 1
      )
      RETURNING reference, product
  `).bind(identity.cloudId, identity.accountId).first<{ reference: string; product: string }>();
  return response({ followup: claim });
});

export const onRequestPatch = (context: Context) => handle(context, async (db, identity, input) => {
  const { reference, stage, action } = input;
  const email = typeof input.email === 'string' ? input.email.trim() : '';
  if (typeof reference !== 'string' || !CSAT_REFERENCE_PATTERN.test(reference)
    || (stage !== 'initial' && stage !== 'return')) return response({ error: 'invalid_answer' }, 400);

  let status: 'email_given' | 'declined' | 'expired';
  if (action === 'email' && isCsatEmail(email)) status = 'email_given';
  else if (action === 'decline') status = 'declined';
  else if (action === 'expire' && stage === 'return') status = 'expired';
  else return response({ error: 'invalid_answer' }, 400);

  const previous = stage === 'initial' ? 'pending_return' : 'return_shown';
  const contact = status === 'email_given' ? email : null;
  const updated = await db.prepare(`
    UPDATE CsatFollowup
    SET status = ?, email = ?, updatedAt = CASE WHEN status = ? THEN updatedAt ELSE CURRENT_TIMESTAMP END
    WHERE reference = ? AND cloudId = ? AND accountId = ?
      AND ((status IN (?, 'return_shown') AND createdAt > ${RETURN_CUTOFF}) OR (status = ? AND email IS ?))
    RETURNING reference
  `).bind(status, contact, status, reference, identity.cloudId, identity.accountId, previous, status, contact).first();
  return updated ? response({ ok: true }) : response({ error: 'answer_conflict' }, 409);
});
