import forgeGlobal from '@/model/globals/forgeGlobal';
import { callRemote } from '@/utils/requestUtil';
import { withDeadline } from '@/lib/withTimeout';
import { CSAT_REFERENCE_PATTERN } from '../../../shared/csatFollowup';

const ENDPOINT = '/api/csat-followup';
const LOOKUP_TIMEOUT_MS = 1500;

export interface CsatFollowupCandidate {
  reference: string;
  product: string;
  replyId: number;
  preview: string;
}

export interface CsatConversation {
  score: number;
  replyId: number;
  status: 'open' | 'replied' | 'resolved';
  messages: Array<{ id: number; author: 'user' | 'team'; body: string; createdAt: string }>;
}

export interface CsatFollowupTransport {
  start(input: { submissionId: string; score: number; comment: string }): Promise<string>;
  saveEmail(reference: string, email: string): Promise<void>;
  read(reference: string): Promise<CsatConversation>;
  reply(reference: string, replyId: number, submissionId: string, body: string): Promise<void>;
  resolve(reference: string, replyId: number): Promise<void>;
}

function parseBody(body: unknown) {
  return typeof body === 'string' ? JSON.parse(body) : body;
}

async function patch(payload: object) {
  const body = parseBody(await callRemote(ENDPOINT, 'PATCH', payload));
  if (body?.ok !== true) throw new Error('Invalid CSAT conversation response');
}

export const csatFollowupTransport: CsatFollowupTransport = {
  async start(input) {
    const body = parseBody(await callRemote(ENDPOINT, 'POST', input));
    if (typeof body?.reference !== 'string' || !CSAT_REFERENCE_PATTERN.test(body.reference)) {
      throw new Error('Invalid CSAT conversation reference');
    }
    return body.reference;
  },
  saveEmail: (reference, email) => patch({ reference, action: 'email', email }),
  async read(reference) {
    const body = parseBody(await callRemote(`${ENDPOINT}?reference=${encodeURIComponent(reference)}`, 'GET'));
    if (!Array.isArray(body?.messages)) throw new Error('Invalid CSAT conversation');
    return body;
  },
  reply: (reference, replyId, submissionId, body) => patch({ reference, action: 'reply', replyId, submissionId, body }),
  resolve: (reference, replyId) => patch({ reference, action: 'resolve', replyId }),
};

export async function claimCsatReply<T>(prepare: () => Promise<T>) {
  const { accountId, cloudId } = forgeGlobal.forgeContext ?? {};
  if (!accountId || !cloudId) return null;
  const deadline = Date.now() + LOOKUP_TIMEOUT_MS;
  const claim = async () => {
    const lookup = parseBody(await callRemote(ENDPOINT, 'GET'));
    if (lookup?.pending !== true || Date.now() >= deadline) return null;
    // Finish all asynchronous mount preparation before checking reply status again.
    const prepared = await prepare();
    if (Date.now() >= deadline) return null;
    const { followup, reservationId } = parseBody(await callRemote(ENDPOINT, 'PUT', {})) ?? {};
    if (typeof followup?.reference === 'string' && CSAT_REFERENCE_PATTERN.test(followup.reference)
      && typeof followup.product === 'string' && typeof followup.preview === 'string'
      && Number.isSafeInteger(followup.replyId) && typeof reservationId === 'string') {
      return { followup: followup as CsatFollowupCandidate, reservationId, prepared };
    }
    return null;
  };
  try {
    return await withDeadline(claim(), LOOKUP_TIMEOUT_MS, null);
  } catch {
    // A failed lookup leaves the slot available to the other banners.
    return null;
  }
}

export function confirmCsatImpression({ reference, replyId }: CsatFollowupCandidate, reservationId: string) {
  // A failed acknowledgment leaves the reservation to expire.
  return patch({ action: 'impression', reference, replyId, reservationId }).catch(() => {});
}
