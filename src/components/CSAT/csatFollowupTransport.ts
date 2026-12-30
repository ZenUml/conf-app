import forgeGlobal from '@/model/globals/forgeGlobal';
import { callRemote } from '@/utils/requestUtil';
import { CSAT_REFERENCE_PATTERN } from '../../../shared/csatFollowup';

const ENDPOINT = '/api/csat-followup';
export const CSAT_REQUEST_DEADLINE_MS = 1500;
/** The longest Send waits for the save before it asks the user to retry. */
export const CSAT_SAVE_DEADLINE_MS = 8000;
/** The longest the page-banner iframe stays open for a late reply: the renderer prefetch's limit in the same iframe. */
export const CSAT_REPLY_MAX_WAIT_MS = 8000;

export interface CsatFollowupCandidate {
  reference: string;
  product: string;
  replyId: number;
  preview: string;
}

export interface CsatConversation {
  score: number;
  openingMessageId: number | null;
  replyId: number;
  status: 'open' | 'replied' | 'resolved';
  messages: Array<{ id: number; author: 'user' | 'team'; body: string; createdAt: string }>;
}

export interface CsatFollowupTransport {
  /** Resolves once saved, with the conversation reference when there is one. */
  start(input: { submissionId: string; score: number; comment: string }): Promise<string | undefined>;
  saveEmail(reference: string, email: string): Promise<void>;
  read(reference: string): Promise<CsatConversation>;
  reply(reference: string, replyId: number, submissionId: string, body: string): Promise<void>;
  resolve(reference: string, replyId: number): Promise<void>;
  /** The user can see the notice: count one showing. */
  markShown(reference: string, replyId: number): Promise<void>;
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
    // Saved without a conversation: the product's conversation switch is off.
    if (body?.disabled === true && body.saved === true) return undefined;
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
  async markShown(reference, replyId) {
    forgetWaitingCsatReply();
    await callRemote(ENDPOINT, 'PUT', { reference, replyId });
  },
};

// Set when a reply arrived too late to take the banner slot. It holds no content:
// it only makes the next page load wait for the reply before choosing a banner.
function waitingReplyKey() {
  const { accountId, cloudId } = forgeGlobal.forgeContext ?? {};
  return `zenuml.csatReplyWaiting:${import.meta.env.PRODUCT_TYPE}:${cloudId}:${accountId}`;
}

export function isCsatReplyWaiting(): boolean {
  try {
    return localStorage.getItem(waitingReplyKey()) !== null;
  } catch {
    return false;
  }
}

export function rememberWaitingCsatReply() {
  try {
    localStorage.setItem(waitingReplyKey(), '1');
  } catch {
    // Without storage the next page load decides at the normal deadline.
  }
}

function forgetWaitingCsatReply() {
  try {
    localStorage.removeItem(waitingReplyKey());
  } catch {
    // Storage that cannot be written holds no marker.
  }
}

/** Look up a team reply to show. Reads only; the notice counts itself with `markShown`. */
export async function findCsatReply(): Promise<CsatFollowupCandidate | null> {
  const { accountId, cloudId } = forgeGlobal.forgeContext ?? {};
  if (!accountId || !cloudId) return null;
  try {
    const lookup = parseBody(await callRemote(ENDPOINT, 'GET'));
    if (lookup?.pending === false) forgetWaitingCsatReply();
    // A backend older than this client answers `pending` without the notice.
    const followup = lookup?.followup;
    if (typeof followup?.reference === 'string' && CSAT_REFERENCE_PATTERN.test(followup.reference)
      && typeof followup.product === 'string' && typeof followup.preview === 'string'
      && Number.isSafeInteger(followup.replyId)) {
      return followup;
    }
  } catch {
    // A failed lookup leaves the slot available to the other banners.
  }
  return null;
}
