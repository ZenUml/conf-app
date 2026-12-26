export const FULL_MARKETPLACE_COVERAGE_KEY = 'paywall:full-marketplace:v1';
export const FULL_MARKETPLACE_COVERAGE_TTL = 48 * 60 * 60;
const CLOUD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function fullMarketplaceSnapshot(rows: unknown, now: Date): string {
  if (!Array.isArray(rows)) throw new Error('Invalid Full Marketplace export');
  const cloudIds = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row.status !== 'string' || typeof row.licenseType !== 'string') {
      throw new Error('Invalid Full Marketplace licence row');
    }
    if (row.status !== 'active' || !['COMMERCIAL', 'EVALUATION'].includes(row.licenseType)) continue;
    if (typeof row.cloudId !== 'string' || !CLOUD_ID.test(row.cloudId)) {
      // An incomplete export cannot establish that a site has no coverage.
      throw new Error('Active Full Marketplace licence lacks a cloud ID');
    }
    cloudIds.add(row.cloudId.toLowerCase());
  }
  return JSON.stringify({ checkedAt: now.getTime(), cloudIds: [...cloudIds].sort() });
}

/** undefined means current Marketplace evidence is unavailable. */
export async function readFullMarketplaceCoverage(
  kv: KVNamespace | undefined, cloudId: string, environmentType: string | undefined, now = Date.now(),
): Promise<boolean | undefined> {
  if (!kv) return undefined;
  try {
    const raw = await kv.get(FULL_MARKETPLACE_COVERAGE_KEY);
    // Development and staging have their own KV and may use a synthetic snapshot.
    if (raw === null && ['development', 'staging'].includes(environmentType?.toLowerCase() ?? '')) return false;
    if (!raw) return undefined;
    const snapshot = JSON.parse(raw);
    if (!Number.isSafeInteger(snapshot?.checkedAt) || snapshot.checkedAt > now
      || now - snapshot.checkedAt >= FULL_MARKETPLACE_COVERAGE_TTL * 1000
      || !Array.isArray(snapshot.cloudIds)
      || snapshot.cloudIds.some((id: unknown) => typeof id !== 'string' || !CLOUD_ID.test(id))) return undefined;
    return snapshot.cloudIds.includes(cloudId.toLowerCase());
  } catch (error) {
    console.error('paywall: Full Marketplace snapshot read failed', error);
    return undefined;
  }
}
