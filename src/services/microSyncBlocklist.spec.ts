import { describe, expect, it } from 'vitest';
import md5 from 'md5';

// #1251: the production blocklist held md5('blocked-domain-example') only so a
// unit test could see the skip. Tests now inject their own list.
describe('micro-sync blocklist', () => {
  it('does not hold the old test-fixture hash', async () => {
    const { MICRO_SYNC_BLOCKED_DOMAIN_HASHES } = await import('./microSyncBlocklist');
    expect(MICRO_SYNC_BLOCKED_DOMAIN_HASHES.has(md5('blocked-domain-example'))).toBe(false);
    expect(MICRO_SYNC_BLOCKED_DOMAIN_HASHES.size).toBe(1);
  });

  it('matches a domain by its md5 against the given list', async () => {
    const { isMicroSyncBlocked } = await import('./microSyncBlocklist');
    const list = new Set([md5('example-tenant')]);
    expect(isMicroSyncBlocked('example-tenant', list)).toBe(true);
    expect(isMicroSyncBlocked('other-tenant', list)).toBe(false);
    expect(isMicroSyncBlocked('', list)).toBe(false);
  });
});
