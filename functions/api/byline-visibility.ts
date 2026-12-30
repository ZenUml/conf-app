import { productTypeForAppId } from '../metrics-cache/snapshot/common';
import { json } from '../OkResponse';
import { readBylineHidden } from '../service/bylineLinks';
import type { ForgeRequestData } from '../utils/authenticate';
import { requireForgeUserToken } from '../utils/forgeUserToken';
/// <reference types="@cloudflare/workers-types" />

// GET -> { hidden }: whether both Lite links under page titles are hidden on
// this site. Read only: we change it (functions/service/bylineLinks.ts), the
// customer does not. Site and app come from the verified invocation token
// (functions/_middleware.ts), never from the request.

const NO_STORE = { 'Cache-Control': 'no-store' };
const fail = (status: number, error: string) => json({ error }, { status, headers: NO_STORE });

export const onRequestGet: PagesFunction<unknown, string, ForgeRequestData> = async ({ request, data }) => {
  const context = data.forgeContext;
  if (productTypeForAppId(context?.forgeAppId ?? '') !== 'lite') return fail(403, 'lite_only');
  const appToken = request.headers.get('x-forge-oauth-system');
  if (!context?.apiBaseUrl || !appToken) return fail(401, 'missing_forge_context');
  // An anonymous viewer has no user token, and the app token must not answer for them.
  if (requireForgeUserToken(request) instanceof Response || !context.accountId) return fail(403, 'no_user_credential');
  const hidden = await readBylineHidden(context.apiBaseUrl, appToken);
  return hidden === null ? fail(502, 'setting_unreadable') : json({ hidden }, { headers: NO_STORE });
};
