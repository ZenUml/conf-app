import { getAuthorizationHeader } from '../utils/requestUtils';
import { validateContextToken } from '../utils/authenticate';
import { captureError } from '../utils/sentry';
import { licenseKey, type SpaceLicenseRecord } from './space-license';
import { json } from '../OkResponse';
import { resolveEnforcement, type SpaceEnforcement } from '../service/paywallEnforcement';
import { resolveLitePaywallExemption } from '../service/litePaywallExemption';
import { readLiteLicenceInactive, type LiteLicenceInactiveRecord } from '../service/liteLicenceInactive';

interface Env {
  SPACE_LICENSE_KV: KVNamespace;
  ALLOWED_FORGE_APP_IDS?: string;
  // Optional: the project-wide "DB" D1 binding (conf-zenuml-prod). Optional
  // because some environments (tests, older wrangler configs) don't bind it —
  // the paid-rail check below must degrade to the existing not-paid path
  // rather than fail the request when it's absent.
  DB?: D1Database;
  KV_FEATURE_FLAGS?: KVNamespace;
  confluence_plugin_features?: KVNamespace;
}

export interface SpaceStatusResponse {
  isPaid: boolean;
  decisionKnown: boolean;
  source?: 'user_license' | 'space_license' | 'paid_rail';
  enforcement?: SpaceEnforcement;
  paywallExempt?: boolean;
  /** Lite only (item 236): this site's free subscription was cancelled. */
  liteLicenceInactive?: LiteLicenceInactiveRecord;
}

// Full and Diagramly Forge app identifiers (our own app IDs, not tenant
// data — see .claude/skills/forge-installs/SKILL.md).
const FULL_APP_ID = 'd9e4002b-120b-426b-834b-402a4a5adce7';
const DIAGRAMLY_APP_ID = '01ede8b1-4e88-451a-b9ef-89eeef93afaf';
// Lite shares this backend with Diagramly; only Lite macros show the
// licence-inactive notice, so only Lite tokens read its key.
const LITE_APP_ID = '8ad26115-211f-4216-971b-0540f606303d';

/** Re-emits a JSON response with the Lite licence-inactive record added, keeping status and headers. */
async function withLiteLicenceInactive(response: Response, record: LiteLicenceInactiveRecord | null): Promise<Response> {
  if (!record) return response;
  const body = await response.json() as Record<string, unknown>;
  return json({ ...body, liteLicenceInactive: record }, {
    status: response.status,
    headers: { 'Cache-Control': response.headers.get('Cache-Control') || 'no-store' },
  });
}

// Atlassian's Forge trial is 30 days; +15 days buffer for install-to-decision
// lag. This fallback covers recent installations even before the daily
// Marketplace export reflects them. Full Marketplace coverage is separate.
//
// Caveat (verified against Atlassian's own docs, not assumed): ForgeInstallation.createdAt
// (functions/utils/dbUtils.ts upsertForgeInstallation) is overwritten to "now" on EVERY
// upsert, including avi:forge:upgraded:app — but per
// https://developer.atlassian.com/platform/forge/events-reference/life-cycle/ that event
// "is not sent for minor or patch version upgrades", only major ones (scope/licensing/consent
// changes — see this repo's own "Forge app versions" doc). Majors are rare, so createdAt is a
// reasonable install-date proxy for most tenants; a tenant whose install had a recent MAJOR
// version bump (not a routine release) will also read as "recent" here — an occasional,
// fail-safe (over-suppressing, not under-suppressing) false positive, not a systemic one.
const PAID_RAIL_TRIAL_WINDOW_MS = 45 * 24 * 60 * 60 * 1000;

/**
 * Paid-rail suppression (owner directive 2026-08-07): a cloudId with a
 * RECENT Full or Diagramly Forge install is very likely mid-trial on one of
 * those products and evaluating whether to buy — don't paywall their Lite
 * usage on the same tenant while that evaluation is in flight. This is our
 * own D1 (ForgeInstallation), not the Atlassian Marketplace API.
 *
 * Returns a paid-rail response on a hit, null on a confirmed miss, and
 * undefined when D1 is missing or failed. The legacy isPaid path remains
 * fail-open while decisionKnown exposes whether the read was complete.
 */
async function checkPaidRail(db: D1Database | undefined, cloudId: string): Promise<SpaceStatusResponse | null | undefined> {
  if (!db) return undefined;
  try {
    const cutoff = new Date(Date.now() - PAID_RAIL_TRIAL_WINDOW_MS).toISOString();
    const row = await db
      .prepare(
        `SELECT 1 FROM ForgeInstallation WHERE cloudId = ?1 AND appId IN ('${FULL_APP_ID}','${DIAGRAMLY_APP_ID}') AND createdAt >= ?2 LIMIT 1`
      )
      .bind(cloudId, cutoff)
      .first();
    if (row) {
      return { isPaid: true, decisionKnown: true, source: 'paid_rail' };
    }
    return null;
  } catch (error) {
    console.error('space-status: paid_rail D1 check failed', error);
    return undefined;
  }
}

// Forge invokeRemote requires valid JSON + application/json for every status
// (incl. errors); json() supplies the Content-Type.
const NO_STORE = { 'Cache-Control': 'no-store' };
// 'private': the response varies by the caller's accountId (user-scoped
// license), not just cloudId+spaceKey - a shared/CDN cache must not reuse
// one user's response for another user on the same space.
const PRIVATE_CACHE_5MIN = { 'Cache-Control': 'private, max-age=300' };

/**
 * The shared tail for both "no active license" exits: a missing space-level
 * KV record, and a record that's present but inactive/expired. Both must
 * check the D1 paid-rail fallback before finally reporting not-paid — the
 * user- and space-license checks above this still win when they hit.
 */
async function notPaidOrPaidRail(
  env: Env, cloudId: string, forgeAppId: string | undefined, spaceKey: string,
  paywallExempt: boolean | undefined,
): Promise<Response> {
  const paidRail = await checkPaidRail(env.DB, cloudId);
  if (paidRail) {
    return json(paidRail, { status: 200, headers: PRIVATE_CACHE_5MIN });
  }
  const decisionKnown = paidRail === null;
  const enforcement = decisionKnown && paywallExempt === false
    ? await resolveEnforcement(env, { cloudId, forgeAppId, spaceKey }) : null;
  return json({ isPaid: false, decisionKnown, ...(enforcement ? { enforcement } : {}) }, {
    status: 200, headers: decisionKnown ? PRIVATE_CACHE_5MIN : NO_STORE,
  });
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  if (request.method !== 'GET') {
    return json({
      isPaid: false,
      decisionKnown: false,
      error: 'method_not_allowed',
      message: 'Method Not Allowed',
    }, { status: 405, headers: NO_STORE });
  }

  try {
    const jwt = getAuthorizationHeader(request);

    if (!jwt) {
      return json({
        isPaid: false,
        decisionKnown: false,
        error: 'unauthorized',
        message: 'Missing or invalid Authorization header',
      }, { status: 401, headers: NO_STORE });
    }

    const allowedForgeAppIds = env.ALLOWED_FORGE_APP_IDS;
    if (!allowedForgeAppIds) {
      console.error('ALLOWED_FORGE_APP_IDS environment variable is not set');
      return json({
        isPaid: false,
        decisionKnown: false,
        error: 'server_configuration',
        message: 'ALLOWED_FORGE_APP_IDS not configured',
      }, { status: 500, headers: NO_STORE });
    }

    const url = new URL(request.url);
    const payload = await validateContextToken(jwt, allowedForgeAppIds);
    // `context.cloudId` is typed `unknown` on the FIT payload, so the raw
    // expression is `string | {}` — fine while it only fed template literals,
    // but the D1 paid-rail check below binds it as a parameter. Narrow to a
    // real string; a non-string value now reads as absent (falsy), which the
    // guard below already treats as "no decision to make".
    const rawCloudId = payload.cloudId || payload.payload.context?.cloudId;
    const cloudId = typeof rawCloudId === 'string' ? rawCloudId : undefined;
    // Derived from the Forge-validated token, never a client query param — a
    // query param would let any user claim another user's accountId.
    const rawAccountId = payload?.payload?.principal;
    const accountId = typeof rawAccountId === 'string' && rawAccountId ? rawAccountId : undefined;
    const isLite = payload.forgeAppId === LITE_APP_ID;
    const readExemption = () => cloudId && isLite
      ? resolveLitePaywallExemption(env, { cloudId, forgeAppId: LITE_APP_ID, environmentType: payload.environmentType })
      : Promise.resolve(undefined);
    const liteLicenceInactive = cloudId && isLite
      ? readLiteLicenceInactive(env.KV_FEATURE_FLAGS, cloudId)
      : Promise.resolve(null);
    const batchKeys = url.searchParams.getAll('spaceKey');
    if (batchKeys.length > 1) {
      // Older personal space keys are `~` and an email address (`~first.last@example.com`).
      if (batchKeys.length > 200 || batchKeys.some(key => !/^[~A-Za-z0-9_.@+-]{1,255}$/.test(key))) {
        return json({ error: 'invalid_space_keys' }, { status: 400, headers: NO_STORE });
      }
      if (!cloudId) return json({ error: 'missing_cloud_id' }, { status: 400, headers: NO_STORE });
      const [paidRail, paywallExempt] = await Promise.all([
        checkPaidRail(env.DB, cloudId),
        readExemption(),
      ]);
      const statuses = await Promise.all([...new Set(batchKeys)].map(async spaceKey => {
        // Authentication was validated above. Reuse its result for the batch.
        const response = await resolveSpaceStatus(env, cloudId, accountId, payload.forgeAppId, spaceKey, paywallExempt, { value: paidRail });
        const status = await response.json() as SpaceStatusResponse;
        return [spaceKey, { ...status, paywallExempt }];
      }));
      const record = await liteLicenceInactive;
      return json({ statuses: Object.fromEntries(statuses), ...(record && paywallExempt !== true ? { liteLicenceInactive: record } : {}) }, { headers: NO_STORE });
    }
    const spaceKey = url.searchParams.get('spaceKey') || undefined;

    if (!cloudId || !spaceKey) {
      console.log('space-status: missing cloudId or spaceKey', { cloudId, spaceKey });
      const [paywallExempt, record] = await Promise.all([readExemption(), liteLicenceInactive]);
      return withLiteLicenceInactive(
        json({ isPaid: false, decisionKnown: false, paywallExempt }, { status: 200, headers: NO_STORE }),
        paywallExempt === true ? null : record,
      );
    }

    const paywallExempt = await readExemption();
    const [response, record] = await Promise.all([
      resolveSpaceStatus(env, cloudId, accountId, payload.forgeAppId, spaceKey, paywallExempt),
      liteLicenceInactive,
    ]);
    if (!isLite) return response;
    const status = await response.json() as SpaceStatusResponse;
    return json({ ...status, paywallExempt, ...(record && paywallExempt !== true ? { liteLicenceInactive: record } : {}) }, {
      status: response.status, headers: NO_STORE,
    });
  } catch (error) {
    console.error('Error checking space status:', error);
    captureError(error);
    return json({
      isPaid: false,
      decisionKnown: false,
      error: 'internal_error',
      message: 'Internal Server Error',
    }, { status: 500, headers: NO_STORE });
  }
};

async function resolveSpaceStatus(env: Env, cloudId: string, accountId: string | undefined, forgeAppId: string | undefined, spaceKey: string, paywallExempt?: boolean, paidRail?: { value: SpaceStatusResponse | null | undefined }): Promise<Response> {
  try {
    if (!env.SPACE_LICENSE_KV) {
      console.error('SPACE_LICENSE_KV binding not configured');
      return json({ isPaid: false, decisionKnown: false }, { status: 200, headers: NO_STORE });
    }

    // User-scoped extension (checked first): only when the token carries a
    // real accountId — never build/match a key on a missing one.
    if (accountId) {
      const userLicenseRaw = await env.SPACE_LICENSE_KV.get(licenseKey(cloudId, spaceKey, accountId));
      if (userLicenseRaw) {
        const userRecord = JSON.parse(userLicenseRaw) as SpaceLicenseRecord;
        const userIsActive = userRecord.status === 'active';
        const userIsExpired = new Date(userRecord.expiresAt) < new Date();
        if (userIsActive && !userIsExpired) {
          const decisionKnown = (paidRail ? paidRail.value : await checkPaidRail(env.DB, cloudId)) !== undefined;
          return json({ isPaid: true, decisionKnown, source: 'user_license' }, {
            status: 200, headers: decisionKnown ? PRIVATE_CACHE_5MIN : NO_STORE,
          });
        }
      }
    }

    const licenseRaw = await env.SPACE_LICENSE_KV.get(licenseKey(cloudId, spaceKey));

    if (!licenseRaw) {
      console.log('space-status: no license found for', licenseKey(cloudId, spaceKey));
      if (paidRail) {
        return json(paidRail.value || { isPaid: false, decisionKnown: paidRail.value === null }, { headers: NO_STORE });
      }
      return await notPaidOrPaidRail(env, cloudId, forgeAppId, spaceKey, paywallExempt);
    }

    const record = JSON.parse(licenseRaw) as SpaceLicenseRecord;

    const isActive = record.status === 'active';
    const isExpired = new Date(record.expiresAt) < new Date();
    const isPaid = isActive && !isExpired;

    console.log('space-status: license check', {
      key: licenseKey(cloudId, spaceKey),
      status: record.status,
      expiresAt: record.expiresAt,
      isActive,
      isExpired,
      isPaid,
    });

    if (isPaid) {
      const decisionKnown = (paidRail ? paidRail.value : await checkPaidRail(env.DB, cloudId)) !== undefined;
      return json({ isPaid: true, decisionKnown, source: 'space_license' }, {
        status: 200, headers: decisionKnown ? PRIVATE_CACHE_5MIN : NO_STORE,
      });
    }

    if (paidRail) {
      return json(paidRail.value || { isPaid: false, decisionKnown: paidRail.value === null }, { headers: NO_STORE });
    }
    return await notPaidOrPaidRail(env, cloudId, forgeAppId, spaceKey, paywallExempt);
  } catch (error) {
    captureError(error);
    return json({ isPaid: false, decisionKnown: false, error: 'internal_error', message: 'Internal Server Error' }, { status: 500, headers: NO_STORE });
  }
}
