// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectFeedback } from './feedback';
import worker, { type Env } from './index';
import { decideStatus, feedbackWindow, gmailDate, gmailItem, jsmItem, marketplaceItem } from './logic';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
afterEach(() => vi.restoreAllMocks());

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of ['0001_init.sql', '0002_feedback.sql']) sqlite.exec(readFileSync(resolve(process.cwd(), 'workers/followup-collector/migrations', f), 'utf8'));
  const prepare = (sql: string) => {
    let args: unknown[] = [];
    const self = {
      bind(...values: unknown[]) { args = values; return self; },
      async run() { sqlite.prepare(sql).run(...(args as [])); return { success: true }; },
      async first<T>() { return (sqlite.prepare(sql).get(...(args as [])) ?? null) as T | null; },
      async all<T>() { return { results: sqlite.prepare(sql).all(...(args as [])) as T[] }; },
      exec() { sqlite.prepare(sql).run(...(args as [])); },
    };
    return self;
  };
  const db = {
    prepare,
    async batch(stmts: { exec(): void }[]) { sqlite.exec('BEGIN'); try { stmts.forEach((s) => s.exec()); sqlite.exec('COMMIT'); } catch (e) { sqlite.exec('ROLLBACK'); throw e; } return []; },
  };
  return { sqlite, db: db as unknown as D1Database };
}

const NOW = new Date('2026-12-07T22:15:00Z');
const ALL = {
  MARKETPLACE_EMAIL: 'peng@zenuml.com', MARKETPLACE_TOKEN: 't1', JSM_EMAIL: 'support@zenuml.com', JSM_API_TOKEN: 't2',
  GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'cs', GMAIL_REFRESH_TOKEN: 'rt',
};
const env = (db: D1Database, extra: Partial<Env> = {}): Env => ({ DB: db, REPORT_TO: 'peng@zenuml.com', ATLASSIAN_SITE: 'example.atlassian.net', ...extra });
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
const mpRow = (n: number) => ({ addonKey: 'example-addon', date: `2026-12-0${n}`, feedbackType: 'feedback', reasonKey: 'too-slow', reason: 'Too slow', message: `msg ${n}`, appEntitlementNumber: `E-000${n}`, cloudId: `cloud-${n}` });
const issue = (n: number) => ({ key: `ZEN-${n}`, fields: { updated: `2026-12-0${n}T01:00:00.000+0000`, created: '2026-11-01T01:00:00.000+0000', status: { name: 'Open' }, issuetype: { name: 'Task' } } });
const SNIPPET = 'SNIPPET-text-must-not-be-stored';

type Handlers = { mp?: (u: string) => Response; jsm?: (u: string) => Response; gmail?: (u: string) => Response };
function fakeFetch(h: Handlers = {}) {
  const calls: string[] = [];
  const impl = vi.fn(async (url: string | URL | Request) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('marketplace.atlassian.com')) return (h.mp ?? (() => json([])))(u);
    if (u.includes('/rest/api/3/search/jql')) return (h.jsm ?? (() => json({ issues: [], isLast: true })))(u);
    if (u.includes('oauth2.googleapis.com')) return json({ access_token: 'tok' });
    if (u.includes('/gmail/v1/users/me/threads')) return (h.gmail ?? (() => json({ threads: [] })))(u);
    throw new Error('unexpected ' + u);
  });
  return { calls, impl: impl as unknown as typeof fetch };
}
const statusOf = (sqlite: InstanceType<typeof DatabaseSync>, source: string) =>
  sqlite.prepare('SELECT * FROM source_status WHERE source = ?').get(source) as Record<string, any>;
const count = (sqlite: InstanceType<typeof DatabaseSync>, source?: string) =>
  (sqlite.prepare(`SELECT COUNT(*) AS n FROM feedback_item ${source ? `WHERE source='${source}'` : ''}`).get() as { n: number }).n;

describe('pure helpers', () => {
  it('computes the 35-day window ending today (UTC)', () => {
    expect(feedbackWindow(new Date('2026-12-07T22:15:00Z'))).toEqual({ from: '2026-11-02', to: '2026-12-07' });
    expect(feedbackWindow(new Date('2026-03-01T00:00:00Z'))).toEqual({ from: '2026-01-25', to: '2026-03-01' });
  });
  it('formats Gmail dates', () => {
    expect(gmailDate('2026-11-02')).toBe('2026/11/02');
    expect(gmailDate('2026-12-31', 1)).toBe('2027/01/01');
  });
  it('maps a marketplace row with a fixed hash', async () => {
    const item = await marketplaceItem({ ...mpRow(1), appEntitlementNumber: 'E-0001' });
    expect(item.source_id).toBe('05d168a5d550b757ed5797d657d0f6346331ac254b819dae3c3c1ba48f1b62df');
    expect(item).toMatchObject({ source: 'marketplace_feedback', occurred_at: '2026-12-01', product: 'example-addon', cloud_id: 'cloud-1', kind: 'feedback', text: 'msg 1' });
    expect(JSON.parse(item.meta!)).toEqual({ reasonKey: 'too-slow', reason: 'Too slow', appEntitlementNumber: 'E-0001' });
  });
  it('maps a JSM issue to metadata only', () => {
    const item = jsmItem({ ...issue(1), fields: { ...issue(1).fields, summary: 'secret summary' } } as never);
    expect(item).toMatchObject({ source_id: 'ZEN-1', occurred_at: '2026-12-01T01:00:00.000+0000', kind: 'Open', text: null });
    expect(JSON.stringify(item)).not.toContain('secret summary');
  });
  it('maps a Gmail thread with first-sight time', () => {
    expect(gmailItem({ id: 't1', historyId: '9' }, '2026-12-07T22:15:00.000Z')).toMatchObject({ source_id: 't1', occurred_at: '2026-12-07T22:15:00.000Z', text: null, meta: '{"historyId":"9"}' });
  });
  it.each([
    [{ missing: true, firstPageFailed: false, laterFailure: false, capHit: false, count: 0 }, 'missing'],
    [{ missing: false, firstPageFailed: true, laterFailure: false, capHit: false, count: 0 }, 'failed'],
    [{ missing: false, firstPageFailed: false, laterFailure: true, capHit: false, count: 5 }, 'partial'],
    [{ missing: false, firstPageFailed: false, laterFailure: false, capHit: true, count: 5 }, 'partial'],
    [{ missing: false, firstPageFailed: false, laterFailure: false, capHit: false, count: 0 }, 'empty'],
    [{ missing: false, firstPageFailed: false, laterFailure: false, capHit: false, count: 2 }, 'ok'],
  ] as const)('decideStatus %j is %s', (input, expected) => expect(decideStatus(input)).toBe(expected));
});

describe('collectFeedback', () => {
  const quiet = () => { vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {}); };

  it('with no secrets writes three missing rows, makes no request, stores nothing', async () => {
    quiet();
    const { sqlite, db } = fakeD1();
    const f = fakeFetch();
    await collectFeedback(env(db), NOW, f.impl);
    expect(f.calls).toEqual([]);
    const rows = sqlite.prepare('SELECT source, status, pages_read, complete FROM source_status ORDER BY source').all();
    expect(rows).toEqual([
      { source: 'gmail_support', status: 'missing', pages_read: 0, complete: 0 },
      { source: 'jsm_zen', status: 'missing', pages_read: 0, complete: 0 },
      { source: 'marketplace_feedback', status: 'missing', pages_read: 0, complete: 0 },
    ]);
    expect(count(sqlite)).toBe(0);
  });

  it('stores marketplace rows as ok and complete, requesting the export path with the window', async () => {
    quiet();
    const { sqlite, db } = fakeD1();
    const f = fakeFetch({ mp: () => json([mpRow(1), mpRow(2)]) });
    await collectFeedback(env(db, { MARKETPLACE_EMAIL: 'peng@zenuml.com', MARKETPLACE_TOKEN: 't1' }), NOW, f.impl);
    expect(f.calls).toEqual(['https://marketplace.atlassian.com/rest/2/vendors/1215266/reporting/feedback/details/export?accept=json&startDate=2026-11-02&endDate=2026-12-07']);
    expect(statusOf(sqlite, 'marketplace_feedback')).toMatchObject({ status: 'ok', record_count: 2, pages_read: 1, complete: 1, newest_record_at: '2026-12-02', window_from: '2026-11-02', window_to: '2026-12-07', detail: null });
    expect(count(sqlite, 'marketplace_feedback')).toBe(2);
    expect(sqlite.prepare("SELECT text FROM feedback_item WHERE text = 'msg 1'").get()).toBeTruthy();
  });

  it('marks an empty marketplace list as empty', async () => {
    quiet();
    const { sqlite, db } = fakeD1();
    await collectFeedback(env(db, { MARKETPLACE_EMAIL: 'a', MARKETPLACE_TOKEN: 'b' }), NOW, fakeFetch({ mp: () => json([]) }).impl);
    expect(statusOf(sqlite, 'marketplace_feedback')).toMatchObject({ status: 'empty', record_count: 0, complete: 1 });
  });

  it('records a marketplace 500 as failed with a clipped detail and still runs the other sources', async () => {
    quiet();
    const { sqlite, db } = fakeD1();
    const f = fakeFetch({ mp: () => new Response('x'.repeat(500), { status: 500 }), jsm: () => json({ issues: [issue(1)], isLast: true }) });
    await collectFeedback(env(db, ALL), NOW, f.impl);
    const mp = statusOf(sqlite, 'marketplace_feedback');
    expect(mp).toMatchObject({ status: 'failed', complete: 0, record_count: 0 });
    expect(mp.detail.startsWith('HTTP 500 ')).toBe(true);
    expect(mp.detail.length).toBeLessThanOrEqual(130);
    expect(statusOf(sqlite, 'jsm_zen').status).toBe('ok');
    expect(statusOf(sqlite, 'gmail_support').status).toBe('empty');
  });

  it('follows JSM nextPageToken across two pages', async () => {
    quiet();
    const { sqlite, db } = fakeD1();
    const f = fakeFetch({
      jsm: (u) => u.includes('nextPageToken=p2') ? json({ issues: [issue(2)], isLast: true }) : json({ issues: [issue(1)], nextPageToken: 'p2', isLast: false }),
    });
    await collectFeedback(env(db, ALL), NOW, f.impl);
    expect(statusOf(sqlite, 'jsm_zen')).toMatchObject({ status: 'ok', record_count: 2, pages_read: 2, complete: 1, newest_record_at: '2026-12-02T01:00:00.000+0000' });
    expect(count(sqlite, 'jsm_zen')).toBe(2);
    const jql = new URL(f.calls.find((c) => c.includes('search/jql'))!).searchParams;
    expect(jql.get('jql')).toBe('project = ZEN AND updated >= "2026-11-02" ORDER BY updated ASC');
    expect(jql.get('fields')).toBe('status,created,updated,issuetype');
  });

  it('stops JSM at the 30-page cap as partial and incomplete', async () => {
    quiet();
    const { sqlite, db } = fakeD1();
    let n = 0;
    const f = fakeFetch({ jsm: () => json({ issues: [{ ...issue(1), key: `ZEN-${++n}` }], nextPageToken: `p${n + 1}`, isLast: false }) });
    await collectFeedback(env(db, ALL), NOW, f.impl);
    expect(f.calls.filter((c) => c.includes('search/jql'))).toHaveLength(30);
    expect(statusOf(sqlite, 'jsm_zen')).toMatchObject({ status: 'partial', pages_read: 30, record_count: 30, complete: 0 });
  });

  it('marks a JSM page failure after page one as partial and keeps the first page', async () => {
    quiet();
    const { sqlite, db } = fakeD1();
    const f = fakeFetch({ jsm: (u) => u.includes('nextPageToken') ? new Response('boom', { status: 503 }) : json({ issues: [issue(1)], nextPageToken: 'p2', isLast: false }) });
    await collectFeedback(env(db, ALL), NOW, f.impl);
    expect(statusOf(sqlite, 'jsm_zen')).toMatchObject({ status: 'partial', record_count: 1, pages_read: 1, complete: 0, detail: 'HTTP 503 boom' });
  });

  it('reads three Gmail pages and stores ids only, never snippet text', async () => {
    quiet();
    const { sqlite, db } = fakeD1();
    const page = (n: number) => json({
      threads: [{ id: `th${n}a`, historyId: `h${n}`, snippet: SNIPPET }, { id: `th${n}b`, historyId: `h${n}`, snippet: SNIPPET }],
      nextPageToken: n < 3 ? `g${n + 1}` : undefined, resultSizeEstimate: 201,
    });
    const f = fakeFetch({ gmail: (u) => page(u.includes('pageToken=g3') ? 3 : u.includes('pageToken=g2') ? 2 : 1) });
    await collectFeedback(env(db, ALL), NOW, f.impl);
    const gmail = statusOf(sqlite, 'gmail_support');
    expect(gmail).toMatchObject({ status: 'ok', record_count: 6, pages_read: 3, complete: 1, newest_record_at: null });
    expect(gmail.detail).toContain('resultSizeEstimate=201');
    const q = new URL(f.calls.find((c) => c.includes('threads'))!).searchParams.get('q');
    expect(q).toBe('after:2026/11/02 before:2026/12/08');
    expect(f.calls.some((c) => /threads\/[^?]/.test(c))).toBe(false); // no threads.get
    const all = JSON.stringify(sqlite.prepare('SELECT * FROM feedback_item WHERE source = ?').all('gmail_support'));
    expect(all).not.toContain(SNIPPET);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM feedback_item WHERE source='gmail_support' AND text IS NULL").get()).toEqual({ n: 6 });
    expect(JSON.stringify(sqlite.prepare('SELECT * FROM source_status').all())).not.toContain(SNIPPET);
  });

  it('is idempotent on a rerun and keeps first_seen_at', async () => {
    quiet();
    const { sqlite, db } = fakeD1();
    const h = { mp: () => json([mpRow(1), mpRow(2)]), jsm: () => json({ issues: [issue(1)], isLast: true }) };
    const e = env(db, ALL);
    await collectFeedback(e, NOW, fakeFetch(h).impl);
    const before = count(sqlite);
    await collectFeedback(e, new Date('2026-12-08T22:15:00Z'), fakeFetch({ ...h, mp: () => json([{ ...mpRow(1), message: 'edited' }, mpRow(2)]) }).impl);
    expect(count(sqlite)).toBe(before);
    const row = sqlite.prepare("SELECT first_seen_at, last_seen_at, text FROM feedback_item WHERE text = 'edited'").get() as any;
    expect(row).toMatchObject({ first_seen_at: '2026-12-07T22:15:00.000Z', last_seen_at: '2026-12-08T22:15:00.000Z' });
  });

  it('moves a JSM occurred_at to the latest updated time on a rerun', async () => {
    quiet();
    const { sqlite, db } = fakeD1();
    const e = env(db, ALL);
    await collectFeedback(e, NOW, fakeFetch({ jsm: () => json({ issues: [issue(1)], isLast: true }) }).impl);
    const later = { ...issue(1), fields: { ...issue(1).fields, updated: '2026-12-08T03:00:00.000+0000' } };
    await collectFeedback(e, new Date('2026-12-08T22:15:00Z'), fakeFetch({ jsm: () => json({ issues: [later], isLast: true }) }).impl);
    expect(sqlite.prepare("SELECT occurred_at, first_seen_at FROM feedback_item WHERE source_id = 'ZEN-1'").get())
      .toEqual({ occurred_at: '2026-12-08T03:00:00.000+0000', first_seen_at: '2026-12-07T22:15:00.000Z' });
  });

  it('moves a Gmail occurred_at to the run that saw its historyId change, and only then', async () => {
    quiet();
    const { sqlite, db } = fakeD1();
    const e = env(db, ALL);
    const gmail = (h: string) => fakeFetch({ gmail: () => json({ threads: [{ id: 'th1', historyId: h }] }) }).impl;
    const at = () => (sqlite.prepare("SELECT occurred_at FROM feedback_item WHERE source_id = 'th1'").get() as { occurred_at: string }).occurred_at;
    await collectFeedback(e, NOW, gmail('h1'));
    await collectFeedback(e, new Date('2026-12-08T22:15:00Z'), gmail('h1'));
    expect(at()).toBe('2026-12-07T22:15:00.000Z');
    await collectFeedback(e, new Date('2026-12-09T22:15:00Z'), gmail('h2'));
    expect(at()).toBe('2026-12-09T22:15:00.000Z');
  });

  it('upserts more than 50 items through batched statements', async () => {
    quiet();
    const { sqlite, db } = fakeD1();
    const rows = Array.from({ length: 120 }, (_, i) => ({ ...mpRow(1), appEntitlementNumber: `E-${i}` }));
    await collectFeedback(env(db, { MARKETPLACE_EMAIL: 'a', MARKETPLACE_TOKEN: 'b' }), NOW, fakeFetch({ mp: () => json(rows) }).impl);
    expect(count(sqlite, 'marketplace_feedback')).toBe(120);
  });

  it('deletes source_status rows older than 90 days but keeps feedback items', async () => {
    quiet();
    const { sqlite, db } = fakeD1();
    sqlite.exec(`INSERT INTO source_status (run_id, source, window_from, window_to, status, checked_at) VALUES ('old','jsm_zen','a','b','ok','2026-08-01T00:00:00.000Z');
      INSERT INTO feedback_item (source, source_id, occurred_at, first_seen_at, last_seen_at) VALUES ('jsm_zen','ZEN-0','2026-08-01','2026-08-01T00:00:00.000Z','2026-08-01T00:00:00.000Z')`);
    await collectFeedback(env(db), NOW, fakeFetch().impl);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM source_status WHERE run_id='old'").get()).toEqual({ n: 0 });
    expect(count(sqlite, 'jsm_zen')).toBe(1);
  });
});

describe('cron dispatch', () => {
  const fire = async (cron: string) => {
    const { sqlite, db } = fakeD1();
    const pending: Promise<unknown>[] = [];
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await worker.scheduled({ cron } as ScheduledController, env(db), { waitUntil: (p: Promise<unknown>) => pending.push(p) } as unknown as ExecutionContext);
    await Promise.all(pending);
    const n = (t: string) => (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
    return { runs: n('collector_run'), sources: n('source_status'), log: (console.log as any).mock.calls.flat().join(' ') };
  };
  it('runs only the credential check on the hourly cron', async () => {
    const r = await fire('0 * * * *');
    expect(r.runs).toBe(1);
    expect(r.sources).toBe(0);
  });
  it('runs only the feedback snapshot on the daily cron', async () => {
    const r = await fire('15 22 * * *');
    expect(r.runs).toBe(0);
    expect(r.sources).toBe(3);
  });
  it('logs and does nothing on an unknown cron', async () => {
    const r = await fire('5 5 * * *');
    expect(r.runs + r.sources).toBe(0);
    expect(r.log).toContain('followup_collector_unknown_cron');
  });
});
