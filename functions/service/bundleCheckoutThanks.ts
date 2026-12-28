// GET /bundle-checkout/thanks — where Stripe returns the buyer after paying for
// the Enterprise Bundle (BUNDLE_CHECKOUT_SUCCESS_URL).
//
// Trust: anyone can open this address, and it does not ask Stripe whether the
// session was paid. So the page never says that a payment was verified and
// names no buyer, site or space. The licence is written only by the signed
// webhook (functions/api/stripe-webhook.ts), never from here.
//
// `ref` and `space` (added by bundleCheckoutSession.ts) only make the link back
// to Confluence. They come from the address, so the link is built here from
// checked parts: always https, always <site>.atlassian.net, always a space.
// Anything else, or a purchase through the Payment Link, leaves plain text.
//
// `session_id` is Stripe's {CHECKOUT_SESSION_ID}. It is echoed as a support
// reference, and only when it has the shape of a Checkout Session id.

import { parseClientReference, realSpaceKey } from '../api/stripe-webhook';
import { headers, methodGuard, shell } from './bundleCheckout';

const SESSION_ID_RE = /^cs_(?:test|live)_[A-Za-z0-9]{1,200}$/;
// `~` starts a personal space; older ones are an email address.
const SPACE_KEY_RE = /^~?[A-Za-z0-9][A-Za-z0-9_.@+-]{0,253}$/;

const STYLE = `
.next{border:.5px solid #CDCED6;border-radius:8px;margin:24px 0 0;padding:0;list-style:none}
.next li{padding:12px 16px;border-bottom:.5px solid var(--hair)}
.next li:last-child{border-bottom:0}
.next strong{display:block;font-weight:500}
.next small{display:block;margin-top:2px;color:var(--lo);font-size:12px;line-height:16px}
.fine a,.next a{color:var(--pri)}
.ref{display:block;color:var(--hi);overflow-wrap:anywhere}
`;

/**
 * The Confluence address of the space in `ref` and `space`, or null. Site and
 * space are read as the webhook reads them, so the link and the licence agree.
 */
function spaceUrl(params: URLSearchParams): string | null {
  const parsed = parseClientReference(params.get('ref'));
  const space = params.get('space');
  if (!parsed || !space) return null;
  const spaceKey = realSpaceKey(parsed.spaceKey, space);
  // realSpaceKey answers the ref's own key when the two do not match.
  if (spaceKey !== space.replace(/^_/, '~') || !SPACE_KEY_RE.test(spaceKey)) return null;
  return `https://${parsed.domain}.atlassian.net/wiki/spaces/${encodeURIComponent(spaceKey)}`;
}

function thanksHtml(sessionId: string | null, backUrl: string | null): string {
  const back = 'Go back to Confluence and reload the page';
  const reference = sessionId ? ` and this reference:<span class="ref">${sessionId}</span>` : '.';
  return shell('Thanks for your purchase · ZenUML', `<main>
<h1>Thanks for your purchase</h1>
<p class="lead">The space unlocks automatically once Stripe confirms the payment.</p>
<ol class="next">
<li><strong>${backUrl ? `<a href="${backUrl}">${back}</a>` : back}</strong><small>The diagram limit is gone from the space you paid for. Allow a few minutes.</small></li>
<li><strong>Check Plan and usage</strong><small>The space shows “Covered by a paid license”.</small></li>
<li><strong>Watch your email for diagramly.ai</strong><small>Instructions for the 5 seats arrive within 1 business day.</small></li>
</ol>
<p class="fine">Space still locked after an hour? Do not pay again. Email <a href="mailto:support@zenuml.com">support@zenuml.com</a> with the space key${reference}</p>
</main>`, STYLE);
}

export function handleBundleCheckoutThanks(request: Request): Response {
  const refused = methodGuard(request);
  if (refused) return refused;
  const params = new URL(request.url).searchParams;
  const sessionId = params.get('session_id');
  const reference = sessionId && SESSION_ID_RE.test(sessionId) ? sessionId : null;
  return new Response(thanksHtml(reference, spaceUrl(params)), { status: 200, headers: headers() });
}
