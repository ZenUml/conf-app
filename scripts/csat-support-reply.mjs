import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const databases = {
  staging: '5894387c-08be-43d7-b8dc-0b7b8eb7c264',
  production: '2e34f32e-5ddd-40dc-9e3d-019f9b1d431f',
};

/** Cloudflare, not the Forge app, authorizes writes made by support. */
export async function postTeamReply({ reference, body, target, accountId, token, attemptId = randomUUID(), fetch = globalThis.fetch }) {
  const database = databases[target];
  if (!database || !/^[a-f0-9]{32}$/i.test(accountId)) throw new Error('Choose staging or production and set CLOUDFLARE_ACCOUNT_ID.');
  if (!token) throw new Error('Set a Cloudflare D1 Write token in CLOUDFLARE_API_TOKEN.');
  const text = body.trim();
  if (!/^CSF-[A-Z0-9]{12}$/.test(reference) || !text || text.length > 4000) {
    throw new Error('Provide a CSF reference and a reply of 1–4000 characters.');
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attemptId)) {
    throw new Error('Provide a valid send-attempt UUID.');
  }
  const submissionId = 'team:' + attemptId.toLowerCase();
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${database}/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sql: `
        INSERT INTO CsatMessage (conversationId, submissionId, author, body)
        SELECT id, ?, 'team', ? FROM CsatConversation
        WHERE reference = ? AND updatedAt >= datetime('now', '-90 days')
          AND (status <> 'resolved' OR EXISTS (
            SELECT 1 FROM CsatMessage WHERE conversationId = CsatConversation.id AND submissionId = ?
          ))
        ON CONFLICT (conversationId, submissionId) DO UPDATE SET submissionId = excluded.submissionId
          WHERE CsatMessage.body = excluded.body
        RETURNING (SELECT email FROM CsatConversation WHERE id = conversationId) AS email
      `,
      params: [submissionId, text, reference, submissionId],
    }),
  });
  if (!response.ok) throw new Error(`D1 rejected the write (HTTP ${response.status}).`);
  const result = await response.json();
  if (!result.success || !result.result?.[0]?.success) throw new Error('D1 rejected the query.');
  const row = result.result[0].results[0];
  if (!row) throw new Error('The conversation is missing, resolved, or older than 90 days, or the attempt ID belongs to a different message.');
  return { reference, email: row.email, body: text };
}

async function main() {
  const [target, reference, file, attemptId = randomUUID()] = process.argv.slice(2);
  if (!file) throw new Error('Usage: node scripts/csat-support-reply.mjs <staging|production> <CSF-reference> <reply.txt> [send-attempt-id]');
  const body = await readFile(file, 'utf8');
  console.error(`Send attempt: ${attemptId}. Pass this ID as the final argument to retry this send.`);
  const result = await postTeamReply({
    target, reference, body, attemptId,
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN,
  });
  console.log(`Reply recorded for ${result.reference}.`);
  if (result.email) {
    console.log(`\nEmail draft\nTo: ${result.email}\nSubject: A reply to your feedback (${result.reference})\n\n${result.body}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
