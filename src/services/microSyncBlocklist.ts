import md5 from 'md5';

/**
 * md5 of client domains whose custom-content micro-sync is skipped. Real
 * tenants only: tests pass their own list to isMicroSyncBlocked.
 */
export const MICRO_SYNC_BLOCKED_DOMAIN_HASHES: ReadonlySet<string> = new Set([
  'f1a5aefbdad6aca8afe6cf3ebdf5c93d',
]);

export function isMicroSyncBlocked(
  clientDomain: string | undefined,
  blocked: ReadonlySet<string> = MICRO_SYNC_BLOCKED_DOMAIN_HASHES,
): boolean {
  return !!clientDomain && blocked.has(md5(clientDomain));
}
