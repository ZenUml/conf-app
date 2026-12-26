import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./sentry', () => ({ captureError: vi.fn() }));

import { recordAnalyticsEvent, normalizeMappedAnalyticsEvent } from './analytics';
import { captureError } from './sentry';

function setup() {
  const run = vi.fn().mockResolvedValue({});
  const bind = vi.fn((..._args: unknown[]) => ({ run }));
  const DB = { prepare: vi.fn(() => ({ bind })) };
  const EVENT_BUCKET = { put: vi.fn().mockResolvedValue({}) };
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: vi.fn((p: Promise<unknown>) => { pending.push(p); }) };
  return { env: { DB, EVENT_BUCKET } as any, bind, run, ctx, pending, EVENT_BUCKET };
}

const event = () => normalizeMappedAnalyticsEvent({ action: 'page_updated', client_domain: 'a.atlassian.net', cloud_id: 'cloud-1' }, 'forge');

describe('recordAnalyticsEvent', () => {
  beforeEach(() => vi.mocked(captureError).mockClear());

  it('archives to R2 then inserts the D1 fact with that key, inside waitUntil', async () => {
    const s = setup();
    const e = event();
    recordAnalyticsEvent(s.ctx, s.env, e, { raw: 1 });
    expect(s.ctx.waitUntil).toHaveBeenCalledTimes(1);
    await Promise.all(s.pending);
    const key = s.EVENT_BUCKET.put.mock.calls[0][0];
    expect(key).toMatch(/^analytics\/raw\/forge\//);
    expect(s.bind.mock.calls[0][0]).toBe(e.eventId);
    expect(s.bind.mock.calls[0][22]).toBe(key);
  });

  it('inserts with an empty r2Key when there is no bucket', async () => {
    const s = setup();
    recordAnalyticsEvent(s.ctx, { DB: s.env.DB }, event(), {});
    await Promise.all(s.pending);
    expect(s.bind.mock.calls[0][22]).toBe('');
  });

  it('never rejects: a D1 failure goes to captureError', async () => {
    const s = setup();
    s.run.mockRejectedValue(new Error('d1 down'));
    recordAnalyticsEvent(s.ctx, s.env, event(), {});
    await expect(Promise.all(s.pending)).resolves.toBeDefined();
    expect(captureError).toHaveBeenCalledTimes(1);
  });
});
