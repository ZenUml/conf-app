import { describe, it, expect } from 'vitest';
import {
  recallOrphanOutcome,
  rememberOrphanOutcome,
  forgetOrphanOutcome,
  RECOVERED_TTL_MS,
  NO_CANDIDATE_TTL_MS,
  MAX_ENTRIES,
} from './orphanRecoveryMemo';

function memStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => { data[k] = v; },
  };
}

describe('orphanRecoveryMemo', () => {
  const t0 = 1_800_000_000_000;

  it('recalls a recovered sibling for the same page and orphan id', () => {
    const s = memStorage();
    rememberOrphanOutcome('p1', 'o1', { recoveredId: 'r1' }, s, () => t0);
    expect(recallOrphanOutcome('p1', 'o1', s, () => t0 + 1000)).toEqual({ recoveredId: 'r1' });
    expect(recallOrphanOutcome('p2', 'o1', s, () => t0)).toBeUndefined();
    expect(recallOrphanOutcome('p1', 'o2', s, () => t0)).toBeUndefined();
  });

  it('keeps a recovered sibling for a week and "no candidate" for a day', () => {
    const s = memStorage();
    rememberOrphanOutcome('p1', 'found', { recoveredId: 'r1' }, s, () => t0);
    rememberOrphanOutcome('p1', 'gone', { recoveredId: null }, s, () => t0);

    expect(recallOrphanOutcome('p1', 'gone', s, () => t0 + NO_CANDIDATE_TTL_MS - 1)).toEqual({ recoveredId: null });
    expect(recallOrphanOutcome('p1', 'gone', s, () => t0 + NO_CANDIDATE_TTL_MS)).toBeUndefined();
    expect(recallOrphanOutcome('p1', 'found', s, () => t0 + NO_CANDIDATE_TTL_MS)).toEqual({ recoveredId: 'r1' });
    expect(recallOrphanOutcome('p1', 'found', s, () => t0 + RECOVERED_TTL_MS)).toBeUndefined();
  });

  it('ignores an entry written in the future (clock skew)', () => {
    const s = memStorage();
    rememberOrphanOutcome('p1', 'o1', { recoveredId: 'r1' }, s, () => t0 + 60_000);
    expect(recallOrphanOutcome('p1', 'o1', s, () => t0)).toBeUndefined();
  });

  it('forgets one entry and leaves the others', () => {
    const s = memStorage();
    rememberOrphanOutcome('p1', 'o1', { recoveredId: 'r1' }, s, () => t0);
    rememberOrphanOutcome('p1', 'o2', { recoveredId: 'r2' }, s, () => t0);
    forgetOrphanOutcome('p1', 'o1', s);
    expect(recallOrphanOutcome('p1', 'o1', s, () => t0)).toBeUndefined();
    expect(recallOrphanOutcome('p1', 'o2', s, () => t0)).toEqual({ recoveredId: 'r2' });
  });

  it('drops the oldest entries past the cap', () => {
    const s = memStorage();
    for (let i = 0; i <= MAX_ENTRIES; i++) {
      rememberOrphanOutcome('p', `o${i}`, { recoveredId: `r${i}` }, s, () => t0 + i);
    }
    expect(recallOrphanOutcome('p', 'o0', s, () => t0 + MAX_ENTRIES)).toBeUndefined();
    expect(recallOrphanOutcome('p', `o${MAX_ENTRIES}`, s, () => t0 + MAX_ENTRIES)).toEqual({ recoveredId: `r${MAX_ENTRIES}` });
    expect(Object.keys(JSON.parse(s.data['zenuml.orphanRecoveryMemo']))).toHaveLength(MAX_ENTRIES);
  });

  it('remembers nothing when storage is missing, corrupt or throwing', () => {
    expect(recallOrphanOutcome('p1', 'o1', null)).toBeUndefined();
    expect(() => rememberOrphanOutcome('p1', 'o1', { recoveredId: 'r1' }, null)).not.toThrow();

    const corrupt = memStorage({ 'zenuml.orphanRecoveryMemo': '{not json' });
    expect(recallOrphanOutcome('p1', 'o1', corrupt, () => t0)).toBeUndefined();
    rememberOrphanOutcome('p1', 'o1', { recoveredId: 'r1' }, corrupt, () => t0);
    expect(recallOrphanOutcome('p1', 'o1', corrupt, () => t0)).toEqual({ recoveredId: 'r1' });

    const throwing = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('quota'); },
    };
    expect(recallOrphanOutcome('p1', 'o1', throwing, () => t0)).toBeUndefined();
    expect(() => rememberOrphanOutcome('p1', 'o1', { recoveredId: 'r1' }, throwing, () => t0)).not.toThrow();
  });
});
