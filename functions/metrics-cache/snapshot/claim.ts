import { handleClaim } from './service';
import { syncBylineLinks } from '../../service/bylineLinks';
import type { ForgeRequestData } from '../../utils/authenticate';
import type { SnapshotEnv } from './common';

export const onRequest: PagesFunction<SnapshotEnv, string, ForgeRequestData> =
  ({ request, env, data, waitUntil }) => {
    // Every install claims once a day, also when it has no snapshot to take.
    syncBylineLinks(waitUntil, env, data.forgeContext, request, 'daily_job');
    return handleClaim(request, env, data);
  };
