import { describe, expect, it } from 'vitest';
import {
  AGENT_GATE_EXPIRY_POLICY,
  checkExpiry,
  isLicenseLive,
  licenseKey,
  parseLicense,
  PAYWALL_EXPIRY_POLICY,
  type SpaceLicenseRecord,
} from './spaceLicense';

const NOW = new Date('2026-12-09T00:00:00Z');
const FUTURE = '2027-01-01T00:00:00Z';
const PAST = '2026-01-01T00:00:00Z';

describe('licenseKey', () => {
  it('builds the space and user-scoped keys', () => {
    expect(licenseKey('c', 'S')).toBe('license:c:S');
    expect(licenseKey('c', 'S', 'acct')).toBe('license:c:S:acct');
    expect(licenseKey('c', 'S', '')).toBe('license:c:S');
  });
});

describe('parseLicense', () => {
  it.each([
    [null, null],
    ['', null],
    ['{"status":"active"}', { status: 'active' }],
    ['not json', 'invalid'],
    ['"a string"', 'invalid'],
    ['null', 'invalid'],
  ])('%j -> %j', (raw, expected) => {
    expect(parseLicense(raw)).toEqual(expected);
  });
});

describe('checkExpiry and isLicenseLive', () => {
  // Rows: record, expiry, paywall policy (space-status), agent gate policy (headlessGate).
  it.each([
    ['active, future', { status: 'active', expiresAt: FUTURE }, 'future', true, true],
    ['active, past', { status: 'active', expiresAt: PAST }, 'past', false, false],
    ['active, exactly now', { status: 'active', expiresAt: NOW.toISOString() }, 'past', true, false],
    ['inactive, future', { status: 'inactive', expiresAt: FUTURE }, 'future', false, false],
    ['active, missing expiresAt', { status: 'active' }, 'missing', true, true],
    ['active, unparsable expiresAt', { status: 'active', expiresAt: 'soon' }, 'invalid', true, false],
    ['active, numeric expiresAt', { status: 'active', expiresAt: 123 as unknown as string }, 'invalid', false, false],
    ['active, null expiresAt', { status: 'active', expiresAt: null as unknown as string }, 'missing', false, true],
    ['inactive, missing expiresAt', { status: 'inactive' }, 'missing', false, false],
  ] as const)('%s', (_label, record, expiry, paywall, gate) => {
    expect(checkExpiry(record, NOW)).toBe(expiry);
    expect(isLicenseLive(record, PAYWALL_EXPIRY_POLICY, NOW)).toBe(paywall);
    expect(isLicenseLive(record, AGENT_GATE_EXPIRY_POLICY, NOW)).toBe(gate);
  });
});

// Codex review of #1521: records in KV were written before the writer checked
// the type, so the readers must keep main's exact reading of any stored value.
// These oracles are main's expressions, copied verbatim.
describe('readers keep main\'s reading of any stored expiresAt', () => {
  // functions/api/space-status.ts on main (space and user-scoped records).
  const mainPaywall = (r: { status?: unknown; expiresAt?: unknown }, now: Date) =>
    r.status === 'active' && !(new Date(r.expiresAt as string) < now);
  // functions/agent-link/oauth/headlessGate.ts isLive on main.
  const mainGate = (r: { status?: unknown; expiresAt?: unknown }, now: Date) => {
    if (r.status !== 'active') return false;
    const expires = r.expiresAt ? new Date(r.expiresAt as string) : null;
    return !expires || expires.getTime() > now.getTime();
  };
  const values: unknown[] = [
    undefined, null, '', 0, 123, 2020, Date.parse(FUTURE), true, false, {}, [],
    FUTURE, PAST, NOW.toISOString(), 'soon', '2027',
  ];
  const cases = ['active', 'inactive'].flatMap((status) => values.map((expiresAt) => ({ status, expiresAt })));
  it.each(cases)('%j', (record) => {
    const typed = record as Partial<SpaceLicenseRecord>;
    expect(isLicenseLive(typed, PAYWALL_EXPIRY_POLICY, NOW)).toBe(mainPaywall(record, NOW));
    expect(isLicenseLive(typed, AGENT_GATE_EXPIRY_POLICY, NOW)).toBe(mainGate(record, NOW));
  });
});
