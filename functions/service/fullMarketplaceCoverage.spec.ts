import { describe, expect, it, vi } from 'vitest';
import {
  FULL_MARKETPLACE_COVERAGE_KEY, FULL_MARKETPLACE_COVERAGE_TTL,
  fullMarketplaceSnapshot, readFullMarketplaceCoverage,
} from './fullMarketplaceCoverage';

const paid = '10000000-0000-0000-0000-000000000001';
const trial = '10000000-0000-0000-0000-000000000002';
const ordinary = '10000000-0000-0000-0000-000000000003';
const now = new Date('2026-12-20T00:00:00Z');
const row = (cloudId: string, licenseType: string, status = 'active') => ({ cloudId, licenseType, status });
const kv = (get: (key: string) => Promise<string | null>) => ({ get } as unknown as KVNamespace);

describe('automatic Full coverage', () => {
  it('projects only active trials and commercial licences from the complete export', async () => {
    const data = fullMarketplaceSnapshot([
      row(paid, 'COMMERCIAL'), row(trial, 'EVALUATION'), row(paid, 'EVALUATION', 'inactive'),
      row(ordinary, 'LEGACY_FREE'), row(ordinary, 'EVALUATION', 'cancelled'), row(ordinary, 'COMMERCIAL', 'inactive'),
    ], now);
    expect(JSON.parse(data)).toEqual({ checkedAt: now.getTime(), cloudIds: [paid, trial] });
    const get = vi.fn(async () => data);
    for (const cloudId of [paid, trial]) {
      expect(await readFullMarketplaceCoverage(kv(get), cloudId, 'production', now.getTime())).toBe(true);
    }
    expect(await readFullMarketplaceCoverage(kv(get), ordinary, 'production', now.getTime())).toBe(false);
    expect(get).toHaveBeenCalledWith(FULL_MARKETPLACE_COVERAGE_KEY);
  });

  it('treats stale, unreadable, malformed and missing snapshots as unknown in production', async () => {
    const data = fullMarketplaceSnapshot([row(trial, 'EVALUATION')], now);
    const expired = now.getTime() + FULL_MARKETPLACE_COVERAGE_TTL * 1000;
    expect(await readFullMarketplaceCoverage(kv(async () => data), trial, 'production', expired)).toBeUndefined();
    expect(await readFullMarketplaceCoverage(kv(async () => '{malformed'), trial, 'production', now.getTime())).toBeUndefined();
    expect(await readFullMarketplaceCoverage(kv(async () => null), trial, 'production', now.getTime())).toBeUndefined();
    expect(await readFullMarketplaceCoverage(kv(async () => { throw new Error('unavailable'); }), trial, 'production', now.getTime())).toBeUndefined();
  });

  it('rejects an incomplete export before replacing the snapshot', () => {
    expect(() => fullMarketplaceSnapshot({ status: 'unavailable' }, now)).toThrow();
    expect(() => fullMarketplaceSnapshot([row('', 'COMMERCIAL')], now)).toThrow();
  });
});
