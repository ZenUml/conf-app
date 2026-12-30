import { BYLINE_OFF_PROPERTY_KEY } from '../../src/lib/bylineOff';
import { productTypeForAppId } from '../metrics-cache/snapshot/common';
import { json } from '../OkResponse';
import type { ForgeRequestContext, ForgeRequestData } from '../utils/authenticate';
import { requireForgeUserToken } from '../utils/forgeUserToken';
/// <reference types="@cloudflare/workers-types" />

// The Lite site setting "Show diagram links under page titles".
//
//   GET  -> { hidden, canManage }   canManage is null when the admin check failed
//   POST { hidden: boolean } -> { hidden }   Confluence admins only
//
// The state is one Confluence app property, so hiding does not depend on this
// backend; only changing the setting does. Site, app and person come from the
// verified invocation token (functions/_middleware.ts) and never from the body.
// The person's own token answers "is this a Confluence admin"; the app token
// touches the property only after that.

const TIMEOUT_MS = 5000;
const NO_STORE = { 'Cache-Control': 'no-store' };
const fail = (status: number, error: string) => json({ error }, { status, headers: NO_STORE });

interface Caller {
  apiBaseUrl: string;
  accountId: string;
  userToken: string;
  appToken: string;
}

function resolveCaller(request: Request, context: ForgeRequestContext | undefined): Caller | Response {
  if (productTypeForAppId(context?.forgeAppId ?? '') !== 'lite') return fail(403, 'lite_only');
  const appToken = request.headers.get('x-forge-oauth-system');
  if (!context?.apiBaseUrl || !appToken) return fail(401, 'missing_forge_context');
  const userToken = requireForgeUserToken(request);
  if (userToken instanceof Response || !context.accountId) return fail(403, 'no_user_credential');
  return { apiBaseUrl: context.apiBaseUrl, accountId: context.accountId, userToken, appToken };
}

function confluence(caller: Caller, token: string, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${caller.apiBaseUrl}${path}`, {
    ...init,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** `null` = could not be told. Callers must treat it as "not an admin". */
async function isConfluenceAdmin(caller: Caller): Promise<boolean | null> {
  try {
    const res = await confluence(caller, caller.userToken, '/rest/api/user/current?expand=operations');
    if (!res.ok) return null;
    const me = (await res.json()) as { accountId?: string; operations?: Array<{ operation?: string; targetType?: string }> };
    if (me.accountId !== caller.accountId || !Array.isArray(me.operations)) return null;
    return me.operations.some((o) => o?.operation === 'administer' && o?.targetType === 'application');
  } catch {
    return null;
  }
}

const PROPERTY_PATH = `/api/v2/app/properties/${BYLINE_OFF_PROPERTY_KEY}`;

/** `null` = could not be read. Only Confluence's own "no such property" answer means shown. */
async function readHidden(caller: Caller): Promise<boolean | null> {
  try {
    const res = await confluence(caller, caller.appToken, PROPERTY_PATH);
    if (res.ok) return true;
    return res.status === 404 && (await res.text()).includes('property_not_found') ? false : null;
  } catch {
    return null;
  }
}

async function writeHidden(caller: Caller, hidden: boolean): Promise<boolean> {
  try {
    const res = hidden
      // The value must be a JSON object; displayConditions only test that the key exists.
      ? await confluence(caller, caller.appToken, PROPERTY_PATH, { method: 'PUT', body: JSON.stringify({ off: 'true' }) })
      : await confluence(caller, caller.appToken, PROPERTY_PATH, { method: 'DELETE' });
    if (res.ok) return true;
    // Already shown: another admin got there first.
    return !hidden && res.status === 404 && (await res.text()).includes('property_not_found');
  } catch {
    return false;
  }
}

export const onRequestGet: PagesFunction<unknown, string, ForgeRequestData> = async ({ request, data }) => {
  const caller = resolveCaller(request, data.forgeContext);
  if (caller instanceof Response) return caller;
  const [hidden, canManage] = await Promise.all([readHidden(caller), isConfluenceAdmin(caller)]);
  if (hidden === null) return fail(502, 'setting_unreadable');
  return json({ hidden, canManage }, { headers: NO_STORE });
};

export const onRequestPost: PagesFunction<unknown, string, ForgeRequestData> = async ({ request, data }) => {
  const caller = resolveCaller(request, data.forgeContext);
  if (caller instanceof Response) return caller;
  const body = (await request.json().catch(() => null)) as { hidden?: unknown } | null;
  if (typeof body?.hidden !== 'boolean') return fail(400, 'invalid_body');
  const admin = await isConfluenceAdmin(caller);
  if (admin === null) return fail(502, 'admin_check_failed');
  if (!admin) return fail(403, 'not_admin');
  if (!(await writeHidden(caller, body.hidden))) return fail(502, 'write_failed');
  return json({ hidden: body.hidden }, { headers: NO_STORE });
};
