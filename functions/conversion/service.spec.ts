import { describe, it, expect, vi } from 'vitest';
import { handleReport, mergeStats, conversionStatsProps } from './service';
import { mixpanelImportServiceEvents } from '../service/mixpanelService';

vi.mock('../service/mixpanelService', () => ({
  mixpanelImportServiceEvents: vi.fn(async () => undefined),
}));

vi.mock('../metrics-cache/snapshot/common', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../metrics-cache/snapshot/common')>();
  return {
    ...actual,
    authenticateMetricsRequest: vi.fn(async () => ({
      cloudId: 'cloud-a',
      appId: 'd9e4002b-120b-426b-834b-402a4a5adce7', // Full
    })),
  };
});

describe('handleReport', () => {
  /** report path: `first()` reads the prior row, `run()` applies the update. */
  const reportDb = (statsJson: string | null = null, pageOffset = 0) => ({
    prepare: vi.fn(() => ({
      bind: vi.fn(() => ({
        first: vi.fn(async () => ({ statsJson, pageOffset })),
        run: vi.fn(async () => ({ meta: { changes: 1 } })),
      })),
    })),
  });

  it('emits one deduplicated completion event carrying the job counts', async () => {
    vi.mocked(mixpanelImportServiceEvents).mockClear();
    const db = reportDb();
    const res = await handleReport(
      new Request('https://x/conversion/report', {
        method: 'POST',
        body: JSON.stringify({
          jobId: 'job-1',
          status: 'done',
          stats: { pagesTotal: 1, macrosConverted: 2, dryRun: false },
        }),
      }),
      { DB: db, MIXPANEL_TOKEN: 'tok' } as never,
      {} as never,
    );
    expect(res.status).toBe(200);
    const [events, token] = vi.mocked(mixpanelImportServiceEvents).mock.calls[0];
    expect(token).toBe('tok');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event: 'macro_convert_job_completed',
      distinctId: 'job-1',
      insertId: 'job-1:macro_convert_job_completed',
    });
    // Counts ride along so a completion answers "how much converted" alone.
    expect(events[0].properties).toMatchObject({
      convert_status: 'done',
      cloud_id: 'cloud-a',
      convert_pages_total: 1,
      convert_macros_converted: 2,
      convert_dry_run: false,
    });
    // docs/analytics/property-naming.md G14: no camelCase keys reach Mixpanel.
    for (const key of Object.keys(events[0].properties)) expect(key).toMatch(/^\$?[a-z][a-z0-9]*(_[a-z0-9]+)*$/);
  });

  it('maps every stats key to a snake_case convert_ property and keeps its value type', () => {
    const props = conversionStatsProps({
      pagesTotal: 3, pagesSucceeded: 2, pagesFailed: 1, pagesSkippedUnpublishedEdits: 2, pagesSkippedNotCurrent: 4, pagesSkippedMovedAway: 6, macrosConverted: 5,
      macrosSkippedEmbed: 1, macrosSkippedAsyncApi: 0, macrosSkippedUnknownKey: 2, macrosSkippedBodyMissing: 4,
      dryRun: true,
    });
    expect(props).toEqual({
      convert_pages_total: 3,
      convert_pages_succeeded: 2,
      convert_pages_failed: 1,
      convert_pages_skipped_unpublished_edits: 2,
      convert_pages_skipped_not_current: 4,
      convert_pages_skipped_moved_away: 6,
      convert_macros_converted: 5,
      convert_macros_skipped_embed: 1,
      convert_macros_skipped_asyncapi: 0,
      convert_macros_skipped_unknown_key: 2,
      convert_macros_skipped_body_missing: 4,
      convert_dry_run: true,
    });
    expect(conversionStatsProps({ pagesTotal: 1 })).toEqual({ convert_pages_total: 1 });
  });

  it('hands the delivery to waitUntil so the response cannot cancel it', async () => {
    vi.mocked(mixpanelImportServiceEvents).mockClear();
    const held: Promise<unknown>[] = [];
    await handleReport(
      new Request('https://x/conversion/report', {
        method: 'POST',
        body: JSON.stringify({ jobId: 'job-1', status: 'done' }),
      }),
      { DB: reportDb(), MIXPANEL_TOKEN: 'tok' } as never,
      {} as never,
      (p) => held.push(p),
    );
    // Without this the Worker returns and the in-flight Import fetch is
    // cancelled — observed on full-stg: claim event arrived, completion did not.
    expect(held).toHaveLength(1);
  });

  it('stays silent when no Mixpanel token is configured', async () => {
    vi.mocked(mixpanelImportServiceEvents).mockClear();
    const db = reportDb();
    await handleReport(
      new Request('https://x/conversion/report', {
        method: 'POST',
        body: JSON.stringify({ jobId: 'job-1', status: 'done' }),
      }),
      { DB: db } as never,
      {} as never,
    );
    expect(mixpanelImportServiceEvents).not.toHaveBeenCalled();
  });
});

describe('mergeStats', () => {
  it('sums counts across batches so the final stats describe the whole job', () => {
    const prior = JSON.stringify({ pagesTotal: 25, macrosConverted: 40, dryRun: false });
    expect(mergeStats(prior, { pagesTotal: 7, macrosConverted: 9, dryRun: false })).toEqual({
      pagesTotal: 32,
      macrosConverted: 49,
      dryRun: false,
    });
  });

  it('keeps counts an earlier batch reported and this one omitted', () => {
    const prior = JSON.stringify({ pagesTotal: 2, macrosSkippedEmbed: 3 });
    expect(mergeStats(prior, { pagesTotal: 1 })).toEqual({ pagesTotal: 3, macrosSkippedEmbed: 3 });
  });

  it('treats an absent or unreadable prior as zero', () => {
    expect(mergeStats(null, { pagesTotal: 4 })).toEqual({ pagesTotal: 4 });
    expect(mergeStats('{not json', { pagesTotal: 4 })).toEqual({ pagesTotal: 4 });
  });
});

describe('handleReport requeue', () => {
  const reportRequest = (body: unknown) =>
    new Request('https://x/conversion/report', { method: 'POST', body: JSON.stringify(body) });

  it('puts a requeued job back in the queue and emits no completion', async () => {
    vi.mocked(mixpanelImportServiceEvents).mockClear();
    const bind = vi.fn(() => ({
      first: vi.fn(async () => ({ statsJson: '{"pagesTotal":25,"macrosConverted":40}', pageOffset: 0 })),
      run: vi.fn(async () => ({ meta: { changes: 1 } })),
    }));
    const db = { prepare: vi.fn(() => ({ bind })) };
    const res = await handleReport(
      reportRequest({
        jobId: 'job-1',
        status: 'requeue',
        pagesProcessed: 25,
        stats: { pagesTotal: 25, macrosConverted: 40 },
      }),
      { DB: db, MIXPANEL_TOKEN: 'tok' } as never,
      {} as never,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: 'queued' });
    // status='queued', claimedAt=null, cursor advanced by the pages processed.
    const args = bind.mock.calls[1];
    expect(args[1]).toBe('queued');
    expect(args[6]).toBeNull();
    expect(args[7]).toBe(25);
    // A mid-flight batch is not a completion.
    expect(mixpanelImportServiceEvents).not.toHaveBeenCalled();
  });

  it('keeps the page list of a space job, so every tick works through the same list', async () => {
    const bind = vi.fn((..._args: unknown[]) => ({
      first: vi.fn(async () => ({ statsJson: null, pageOffset: 0 })),
      run: vi.fn(async () => ({ meta: { changes: 1 } })),
    }));
    const env = { DB: { prepare: vi.fn(() => ({ bind })) } } as never;
    const res = await handleReport(
      reportRequest({ jobId: 'job-1', status: 'requeue', pagesProcessed: 2, pageIds: ['1', '2', '3'] }), env, {} as never,
    );
    expect(res.status).toBe(200);
    expect(bind.mock.calls[1]).toContain('["1","2","3"]');
    const bad = await handleReport(
      reportRequest({ jobId: 'job-1', status: 'requeue', pageIds: ['1', 'x'] }), env, {} as never,
    );
    expect(bad.status).toBe(400);
  });

  it('appends each batch of page results to the ones it has', async () => {
    const bind = vi.fn((..._args: unknown[]) => ({
      first: vi.fn(async () => ({ statsJson: null, pageOffset: 1, pageResults: '[["1","pagesSucceeded",7,8]]' })),
      run: vi.fn(async () => ({ meta: { changes: 1 } })),
    }));
    const env = { DB: { prepare: vi.fn(() => ({ bind })) } } as never;
    const res = await handleReport(
      reportRequest({ jobId: 'job-1', status: 'done', pageResults: [['2', 'pagesFailed', 3, null]] }), env, {} as never,
    );
    expect(res.status).toBe(200);
    expect(bind.mock.calls[1]).toContain('[["1","pagesSucceeded",7,8],["2","pagesFailed",3,null]]');
  });

  it.each([
    ['a title in place of the outcome', [['2', 'Quarterly plan', 3, null]]],
    ['an extra field', [['2', 'pagesFailed', 3, null, 'Quarterly plan']]],
    ['text as a version', [['2', 'pagesFailed', 'Quarterly plan', null]]],
    ['an id that is not a number', [['x', 'pagesFailed', 3, null]]],
  ])('refuses page results with %s', async (_what, pageResults) => {
    const prepare = vi.fn();
    const res = await handleReport(
      reportRequest({ jobId: 'job-1', status: 'done', pageResults }), { DB: { prepare } } as never, {} as never,
    );
    expect(res.status).toBe(400);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('ends as failed when any page of any batch failed', async () => {
    const bind = vi.fn((..._args: unknown[]) => ({
      first: vi.fn(async () => ({ statsJson: '{"pagesTotal":25,"pagesFailed":1}', pageOffset: 25 })),
      run: vi.fn(async () => ({ meta: { changes: 1 } })),
    }));
    const res = await handleReport(
      reportRequest({ jobId: 'job-1', status: 'done', stats: { pagesTotal: 3, pagesFailed: 0 } }),
      { DB: { prepare: vi.fn(() => ({ bind })) } } as never,
      {} as never,
    );
    expect(await res.json()).toEqual({ ok: true, status: 'failed' });
    expect(bind.mock.calls[1]).toEqual(expect.arrayContaining(['failed', 'pages_failed']));
  });

  it('rejects a status that is neither terminal nor requeue', async () => {
    const res = await handleReport(
      reportRequest({ jobId: 'job-1', status: 'running' }),
      { DB: { prepare: vi.fn() } } as never,
      {} as never,
    );
    expect(res.status).toBe(400);
  });
});
