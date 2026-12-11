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

function returnMarkerKey(): string | null {
  const { accountId, cloudId } = forgeGlobal.forgeContext ?? {};
  return accountId && cloudId ? `csatReturn:${JSON.stringify([cloudId, accountId])}` : null;
}

function readReturnMarker(key: string): string | null {
  try {
    const reference = sessionStorage.getItem(key);
    return reference && CSAT_REFERENCE_PATTERN.test(reference) ? reference : null;
  } catch {
    return null;
  }
}

function writeReturnMarker(key: string, reference: string | null) {
  try {
    if (reference) sessionStorage.setItem(key, reference);
    else sessionStorage.removeItem(key);
  } catch {
    // D1 still prevents a second impression when the iframe cannot use storage.
  }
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
    const key = returnMarkerKey();
    if (stage === 'return' && key && readReturnMarker(key) === reference) writeReturnMarker(key, null);
  },
};

export async function claimCsatReturn(): Promise<CsatFollowupCandidate | null> {
  const key = returnMarkerKey();
  if (!key) return null;
  const unanswered = readReturnMarker(key);
  if (unanswered) {
    // Forge can tear down the bridge before the unload PATCH reaches D1.
    // This tab's next banner can finish expiring the consumed impression.
    const expire = csatFollowupTransport.answer(unanswered, 'return', { action: 'expire' });
    await withDeadline(expire, LOOKUP_TIMEOUT_MS, null).catch(() => null);
  }
  try {
    const lookup = await withDeadline(callRemote(ENDPOINT, 'GET'), LOOKUP_TIMEOUT_MS, null);
    if (parseBody(lookup)?.pending !== true) return null;
    const raw = await callRemote(ENDPOINT, 'PUT', {});
    const candidate = parseBody(raw)?.followup;
    if (typeof candidate?.reference === 'string' && CSAT_REFERENCE_PATTERN.test(candidate.reference)
      && typeof candidate.product === 'string') {
      writeReturnMarker(key, candidate.reference);
      return candidate;
    }
  } catch {
    // A failed lookup leaves the slot available to the other banners.
  }
  return null;
}
