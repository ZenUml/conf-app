import { resolveSiteDomain } from './fullscreenRecoveryEligibility';
import { readFullMarketplaceCoverage } from './fullMarketplaceCoverage';

/** A wildcard or site opt-out wins even when other evidence is unavailable. */
export async function resolveLitePaywallExemption(
  env: { KV_FEATURE_FLAGS?: KVNamespace; DB?: D1Database },
  identity: { cloudId: string; forgeAppId: string; environmentType?: string },
): Promise<boolean | undefined> {
  const kv = env.KV_FEATURE_FLAGS;
  if (!kv) return undefined;
  const automatic = readFullMarketplaceCoverage(kv, identity.cloudId, identity.environmentType);
  try {
    const raw = await kv.get('PAYWALL_EXEMPTIONS');
    if (!raw) return (await automatic) === true ? true : undefined;
    const list = JSON.parse(raw);
    if (!list || typeof list !== 'object' || Array.isArray(list)
      || Object.values(list).some(value => typeof value !== 'boolean')) {
      return (await automatic) === true ? true : undefined;
    }
    if (list['*'] === true) return true;
    if (await automatic === true) return true;
    if (!env.DB) return undefined;
    const domain = await resolveSiteDomain(env.DB, identity);
    if (!domain) return undefined;
    if (list[domain] === true) return true;
    return await automatic;
  } catch (error) {
    console.error('paywall: site exemption lookup failed', error);
    return (await automatic) === true ? true : undefined;
  }
}
