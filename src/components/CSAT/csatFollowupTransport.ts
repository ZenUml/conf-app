import forgeGlobal from '@/model/globals/forgeGlobal';
import { callRemote } from '@/utils/requestUtil';
import { withDeadline } from '@/lib/withTimeout';
import { CSAT_REFERENCE_PATTERN } from '../../../shared/csatFollowup';

const ENDPOINT = '/api/csat-followup';
const LOOKUP_TIMEOUT_MS = 1500;

export interface CsatFollowupCandidate {
  reference: string;
  product: string;
}

export type CsatFollowupAnswer =
  | { action: 'email'; email: string }
  | { action: 'decline' | 'expire' };

export interface CsatFollowupTransport {
  start(input: { submissionId: string; score: number; comment: string }): Promise<string>;
  answer(reference: string, stage: 'initial' | 'return', answer: CsatFollowupAnswer): Promise<void>;
}

function parseBody(body: unknown) {
  return typeof body === 'string' ? JSON.parse(body) : body;
}

export const csatFollowupTransport: CsatFollowupTransport = {
  async start(input) {
    const body = parseBody(await callRemote(ENDPOINT, 'POST', input));
    if (typeof body?.reference !== 'string' || !CSAT_REFERENCE_PATTERN.test(body.reference)) {
      throw new Error('Invalid CSAT response');
    }
    return body.reference;
  },
  async answer(reference, stage, answer) {
    const body = parseBody(await callRemote(ENDPOINT, 'PATCH', { reference, stage, ...answer }));
    if (body?.ok !== true) throw new Error('Invalid CSAT answer response');
  },
};

export async function claimCsatReturn(): Promise<CsatFollowupCandidate | null> {
  if (!forgeGlobal.forgeContext?.accountId || !forgeGlobal.forgeContext.cloudId) return null;
  try {
    const lookup = await withDeadline(callRemote(ENDPOINT, 'GET'), LOOKUP_TIMEOUT_MS, null);
    if (parseBody(lookup)?.pending !== true) return null;
    const raw = await callRemote(ENDPOINT, 'PUT', {});
    const candidate = parseBody(raw)?.followup;
    if (typeof candidate?.reference === 'string' && CSAT_REFERENCE_PATTERN.test(candidate.reference)
      && typeof candidate.product === 'string') return candidate;
  } catch {
    // A failed lookup leaves the slot available to the other banners.
  }
  return null;
}
