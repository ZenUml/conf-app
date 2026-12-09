import { OkResponse, response } from '../../OkResponse';
import {
  confluenceContentResolver,
  confluencePageResolver,
  relatedDiagrams,
} from '../../architecture-tokens/service';
import { indexDiagramOnSave } from '../../architecture-tokens/indexOnSave';
import type { ForgeRequestData } from '../../utils/authenticate';
import { getCustomContentFromConfluenceForForge } from '../../utils/confluenceUtils';
import { requireForgeUserToken } from '../../utils/forgeUserToken';

interface Env {
  DB: D1Database;
}

// Lookup failures stay 2xx so the viewer can remain silent while recording
// the failure as an analytics event.
const EMPTY_RESPONSE = {
  indexedAt: null,
  contentVersion: null,
  participants: [],
  error_kind: 'lookup_failed',
};

export const onRequest = async ({
  request,
  env,
  data,
}: {
  request: Request;
  env: Env;
  data: ForgeRequestData;
}): Promise<Response> => {
  if (request.method !== 'GET') return response(405, 'method_not_allowed');

  const cloudId = data.forgeContext?.cloudId;
  const apiBaseUrl = data.forgeContext?.apiBaseUrl;
  if (!cloudId || !apiBaseUrl) return response(401, 'forge_context_missing');
  const user = requireForgeUserToken(request);
  if (user instanceof Response) return user;

  const params = new URL(request.url).searchParams;
  const id = params.get('customContentId') ?? '';
  if (!/^\d{1,20}$/.test(id)) return response(400, 'invalid_custom_content_id');
  // The page the reader is on, so the nearest position survives the slice.
  const pageId = params.get('pageId') ?? '';
  const ownPageId = /^\d{1,20}$/.test(pageId) ? pageId : undefined;

  try {
    return OkResponse(await relatedDiagrams(
      env.DB,
      cloudId,
      id,
      confluencePageResolver(apiBaseUrl, user),
      confluenceContentResolver(apiBaseUrl, user),
      ownPageId,
      // A save that skipped the save-time sync leaves the rows at an old version. Rebuild them
      // from the body this viewer can read, under the cloudId this lookup reads with.
      async (contentId) => {
        try {
          const content = await getCustomContentFromConfluenceForForge(apiBaseUrl, contentId, user);
          return (await indexDiagramOnSave(env.DB, cloudId, content, 'heal')).indexed;
        } catch {
          return false;
        }
      },
    ));
  } catch (error) {
    console.error('architecture-tokens related lookup failed', error);
    return OkResponse(EMPTY_RESPONSE);
  }
};
