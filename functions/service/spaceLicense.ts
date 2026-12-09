import type { SpaceLicenseRecord } from '../api/space-license';

/**
 * Space licences in SPACE_LICENSE_KV (#973): the one place that knows the key
 * template and how to read a record's expiry.
 *
 * Readers disagree on a record whose `expiresAt` is missing or unparsable.
 * The writers validate it, so only a hand-written or old record shows the
 * difference. This module does not pick one answer for them: a stricter rule
 * could switch off a paying customer's licence. Each reader passes its
 * policy, named below, and the difference is visible in one place.
 */

export type { SpaceLicenseRecord };

/** `license:<cloudId>:<spaceKey>` or, for a user-scoped extension, `…:<accountId>`. */
export function licenseKey(cloudId: string, spaceKey: string, accountId?: string): string {
  return accountId ? `license:${cloudId}:${spaceKey}:${accountId}` : `license:${cloudId}:${spaceKey}`;
}

/** null: no record. 'invalid': the stored value is not a JSON object. */
export function parseLicense(raw: string | null | undefined): Partial<SpaceLicenseRecord> | null | 'invalid' {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === 'object' ? value as Partial<SpaceLicenseRecord> : 'invalid';
  } catch {
    return 'invalid';
  }
}

export type ExpiryCheck = 'future' | 'past' | 'missing' | 'invalid';

/**
 * How a reader turns the stored `expiresAt` into a time.
 *
 * - `string`: only a string is a date; 'future' when strictly after `now`.
 * - `legacy_paywall`: space-status's old `!(new Date(expiresAt) < now)`. Any
 *   stored value goes through `new Date`, so `null`, `false` or a small number
 *   is the epoch (past); a value equal to `now` is still live.
 * - `legacy_agent_gate`: headlessGate's old `expiresAt ? new Date(expiresAt) : null`.
 *   A falsy value has no end; any other value goes through `new Date`.
 *
 * The admin writer did not check the type before #1521, so KV can hold any of
 * these. The legacy readings keep each reader's old answer for those records.
 */
export type ExpiryReading = 'string' | 'legacy_paywall' | 'legacy_agent_gate';

export function checkExpiry(
  record: Partial<SpaceLicenseRecord>,
  now: Date = new Date(),
  reading: ExpiryReading = 'string',
): ExpiryCheck {
  const value: unknown = record.expiresAt;
  if (reading === 'string') {
    if (value === undefined || value === null || value === '') return 'missing';
    const at = typeof value === 'string' ? new Date(value).getTime() : Number.NaN;
    if (!Number.isFinite(at)) return 'invalid';
    return at > now.getTime() ? 'future' : 'past';
  }
  if (reading === 'legacy_agent_gate' ? !value : value === undefined) return 'missing';
  const at = new Date(value as string).getTime();
  if (!Number.isFinite(at)) return 'invalid';
  if (reading === 'legacy_paywall') return at < now.getTime() ? 'past' : 'future';
  return at > now.getTime() ? 'future' : 'past';
}

/** What a reader does with an active record whose expiry is missing or unparsable. */
export interface ExpiryPolicy {
  reading: ExpiryReading;
  missing: 'live' | 'not_live';
  invalid: 'live' | 'not_live';
}

/** space-status (paywall): only a known past expiry ends an active licence. */
export const PAYWALL_EXPIRY_POLICY: ExpiryPolicy = { reading: 'legacy_paywall', missing: 'live', invalid: 'live' };
/** agent-link create gate: no expiry means no end; an unparsable one is not live. */
export const AGENT_GATE_EXPIRY_POLICY: ExpiryPolicy = { reading: 'legacy_agent_gate', missing: 'live', invalid: 'not_live' };

export function isLicenseLive(
  record: Partial<SpaceLicenseRecord>,
  policy: ExpiryPolicy,
  now: Date = new Date(),
): boolean {
  if (record.status !== 'active') return false;
  const expiry = checkExpiry(record, now, policy.reading);
  if (expiry === 'future') return true;
  if (expiry === 'past') return false;
  return policy[expiry] === 'live';
}
