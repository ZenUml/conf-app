/** Our own Full app id (macroIdentity.ts VARIANTS), not tenant data. */
const FULL_APP_ID = 'd9e4002b-120b-426b-834b-402a4a5adce7';

export const FULL_INSTALL_IDS = [FULL_APP_ID, `ari:cloud:ecosystem::app/${FULL_APP_ID}`] as const;

export type FullInstallStatus = 'installed' | 'not_installed' | 'unknown';

export async function readFullStatus(db: { prepare(sql: string): { bind(...args: string[]): { first(): Promise<unknown> } } }, cloudId: string): Promise<FullInstallStatus> {
  try {
    // Both appId spellings: the bare id, and the ARI an install event may carry.
    const row = await db
      .prepare('SELECT 1 AS hit FROM ForgeInstallation WHERE cloudId = ?1 AND appId IN (?2, ?3) LIMIT 1')
      .bind(cloudId, ...FULL_INSTALL_IDS)
      .first();
    return row ? 'installed' : 'not_installed';
  } catch {
    return 'unknown';
  }
}
