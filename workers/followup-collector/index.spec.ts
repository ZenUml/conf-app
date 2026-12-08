// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import manifest from './credentials.manifest.json';
import { type Env, PROBES, SECRET_NAMES, handleRun, run } from './index';
import { type ManifestEntry, alertEmail, evaluate, mime, shouldAlert } from './logic';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const entries = manifest as ManifestEntry[];
const entry = (over: Partial<ManifestEntry> = {}): ManifestEntry => ({
  name: 'x', system: 'X', secrets: ['AIRTABLE_PAT'], probe: 'airtable', stored_in: 'worker-secret',
  rotate_at: 'somewhere', expires_on: null, note: '', ...over,
});
const withSecret = { AIRTABLE_PAT: 'secret-value' };
const TODAY = '2026-12-07';

afterEach(() => vi.restoreAllMocks());

const env = (db: D1Database, extra: Partial<Env> = {}): Env => ({ DB: db, REPORT_TO: 'peng@zenuml.com', ATLASSIAN_SITE: 'example.atlassian.net', ...extra });

describe('evaluate', () => {
  it('is missing when any listed secret is absent or empty, whatever the probe says', () => {
    const e = entry({ secrets: ['FORGE_EMAIL', 'FORGE_API_TOKEN'] });
    expect(evaluate(e, { FORGE_EMAIL: 'a' }, { ok: true }, TODAY).status).toBe('missing');
    expect(evaluate(e, { FORGE_EMAIL: 'a', FORGE_API_TOKEN: '' }, { ok: true }, TODAY).status).toBe('missing');
  });
  it('is failed when the probe is not ok', () => {
    expect(evaluate(entry(), withSecret, { ok: false, httpStatus: 401, detail: 'HTTP 401' }, TODAY)).toEqual({ status: 'failed', detail: 'HTTP 401' });
  });
  it.each([
    ['2026-01-01', 'expiring'], // past
    ['2026-12-06', 'expiring'], // yesterday
    ['2027-01-06', 'expiring'], // exactly 30 days
    ['2027-01-07', 'ok'], // 31 days
  ])('with expires_on %s and a working probe is %s', (expires_on, status) => {
    expect(evaluate(entry({ expires_on }), withSecret, { ok: true }, TODAY).status).toBe(status);
  });
  it('is ok with a working probe and unknown expiry', () => {
    expect(evaluate(entry(), withSecret, { ok: true }, TODAY)).toEqual({ status: 'ok' });
  });
  it('judges a probe-less entry by expiry only', () => {
    const none = entry({ secrets: [], probe: 'none', stored_in: 'github-secret' });
    expect(evaluate(none, {}, undefined, TODAY)).toEqual({ status: 'ok', detail: 'expiry unknown' });
    expect(evaluate({ ...none, expires_on: '2027-01-06' }, {}, undefined, TODAY).status).toBe('expiring');
    expect(evaluate({ ...none, expires_on: '2027-03-01' }, {}, undefined, TODAY).status).toBe('ok');
  });
});

describe('shouldAlert', () => {
  it.each([
    ['failed', 'ok', 3, true], // transition
    ['failed', undefined, 3, true], // first sight
    ['failed', 'failed', 3, false], // unchanged
    ['failed', 'failed', 22, true], // daily reminder
    ['expiring', 'ok', 3, true],
    ['expiring', 'expiring', 22, true],
    ['expiring', 'expiring', 21, false],
    ['missing', 'ok', 3, true],
    ['missing', 'failed', 3, false],
    ['missing', undefined, 3, false],
    ['missing', 'missing', 22, false],
    ['ok', 'failed', 22, false],
    ['ok', undefined, 3, false],
  ] as const)('%s after %s at hour %i alerts: %s', (status, previous, hour, expected) => {
    expect(shouldAlert(status, previous, hour)).toBe(expected);
  });
});

describe('alertEmail', () => {
  it('lists the fields a human needs and no secret value', () => {
    const { subject, text } = alertEmail([
      { name: 'airtable', status: 'failed', http_status: 401, detail: 'HTTP 401 unauthorized', expires_on: null, rotate_at: 'https://airtable.com/create/tokens' },
    ], '2026-12-07T10:00:00.000Z');
    expect(subject).toContain('airtable');
    for (const part of ['airtable: failed', '401', 'HTTP 401 unauthorized', 'https://airtable.com/create/tokens', '2026-12-07T10:00:00.000Z']) expect(text).toContain(part);
    expect(text).not.toContain('secret-value');
  });
  it('builds a base64url MIME message', () => {
    const raw = mime('A <a@example.com>', 'b@example.com', 'Subject é', 'hello');
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(atob(raw.replace(/-/g, '+').replace(/_/g, '/'))).toContain('To: b@example.com');
  });
});

describe('manifest', () => {
  const manifestSecrets = entries.filter((e) => e.stored_in === 'worker-secret').flatMap((e) => e.secrets);
  it('names exactly the secrets the Env declares', () => {
    expect([...new Set(manifestSecrets)].sort()).toEqual([...SECRET_NAMES].sort());
  });
  it('has an implementation for every probe id and unique names', () => {
    for (const e of entries.filter((x) => x.probe !== 'none')) expect(PROBES[e.probe], e.name).toBeTypeOf('function');
    expect(new Set(entries.map((e) => e.name)).size).toBe(entries.length);
  });
  it('keeps secret values out of the file', () => {
    expect(JSON.stringify(manifest)).not.toMatch(/Bearer|password|ATATT/i);
  });
});

// A D1-shaped wrapper over in-memory node:sqlite running the real migration.
function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(resolve(process.cwd(), 'workers/followup-collector/migrations/0001_init.sql'), 'utf8'));
  const db = {
    prepare(sql: string) {
      let args: unknown[] = [];
      const self = {
        bind(...values: unknown[]) { args = values; return self; },
        async run() { sqlite.prepare(sql).run(...(args as [])); return { success: true }; },
        async first<T>() { return (sqlite.prepare(sql).get(...(args as [])) ?? null) as T | null; },
        async all<T>() { return { results: sqlite.prepare(sql).all(...(args as [])) as T[] }; },
      };
      return self;
    },
  };
  return { sqlite, db: db as unknown as D1Database };
}

describe('run', () => {

  it('with no secrets marks every probed credential missing, calls no API and sends no email', async () => {
    const { sqlite, db } = fakeD1();
    const fetchImpl = vi.fn();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = await run(env(db), new Date('2026-12-07T22:00:00Z'), fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.alerted).toEqual([]);
    const rows = sqlite.prepare('SELECT name, status, alerted FROM credential_health ORDER BY name').all() as { name: string; status: string; alerted: number }[];
    expect(rows.filter((r) => r.name !== 'cloudflare_ci_deploy').every((r) => r.status === 'missing')).toBe(true);
    expect(rows.find((r) => r.name === 'cloudflare_ci_deploy')?.status).toBe('ok');
    expect(rows.every((r) => r.alerted === 0)).toBe(true);
    expect(sqlite.prepare('SELECT ok, summary FROM collector_run').get()).toEqual({ ok: 1, summary: JSON.stringify({ ok: 1, missing: 6, failed: 0, expiring: 0 }) });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('followup_collector_run_ok'));
  });

  it('survives a failing probe, stores only a short detail, and emails once through a working Gmail', async () => {
    const { sqlite, db } = fakeD1();
    const calls: string[] = [];
    const sent: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push(u);
      if (u.includes('oauth2.googleapis.com')) return new Response(JSON.stringify({ access_token: 'tok' }));
      if (u.includes('gmail.googleapis.com') && u.endsWith('/profile')) return new Response('{}');
      if (u.endsWith('/messages/send')) { sent.push(String(init?.body)); return new Response('{"id":"m1"}'); }
      if (u.includes('airtable.com')) return new Response('x'.repeat(500), { status: 401 });
      throw new Error('network down');
    });
    const e = env(db, { AIRTABLE_PAT: 'pat-secret', GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'cs', GMAIL_REFRESH_TOKEN: 'rt', JSM_EMAIL: 'a', JSM_API_TOKEN: 'b' });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await run(e, new Date('2026-12-07T10:00:00Z'), fetchImpl as unknown as typeof fetch);
    const rows = sqlite.prepare('SELECT name, status, http_status, detail, alerted FROM credential_health').all() as any[];
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by.gmail.status).toBe('ok');
    expect(by.airtable).toMatchObject({ status: 'failed', http_status: 401, alerted: 1 });
    expect(by.airtable.detail.length).toBeLessThanOrEqual(130);
    expect(by.jsm.status).toBe('failed'); // a thrown fetch fails that probe only
    expect(by.jsm.detail).toBe('network down');
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('pat-secret');
    expect(sqlite.prepare('SELECT ok FROM collector_run').get()).toEqual({ ok: 1 });
  });

  it('logs followup_collector_alert_unsent when Gmail is unavailable', async () => {
    const { db } = fakeD1();
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 401 }));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await run(env(db, { AIRTABLE_PAT: 'p' }), new Date('2026-12-07T10:00:00Z'), fetchImpl as unknown as typeof fetch);
    expect(err).toHaveBeenCalledWith(expect.stringContaining('followup_collector_alert_unsent'));
  });

  it('removes rows older than 90 days', async () => {
    const { sqlite, db } = fakeD1();
    sqlite.exec(`INSERT INTO collector_run (run_id, started_at) VALUES ('old', '2026-08-01T00:00:00.000Z');
      INSERT INTO credential_health (run_id, name, checked_at, status) VALUES ('old', 'x', '2026-08-01T00:00:00.000Z', 'ok')`);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await run(env(db), new Date('2026-12-07T10:00:00Z'), vi.fn() as unknown as typeof fetch);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM credential_health WHERE run_id='old'").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM collector_run WHERE run_id='old'").get()).toEqual({ n: 0 });
  });
});

describe('atlassian_forge probe', () => {
  const e = env({} as D1Database, { FORGE_EMAIL: 'a@example.com', FORGE_API_TOKEN: 't' } as Partial<Env>);
  const data = { ecosystem: { appInstallationsByApp: { nodes: [{ id: 'x' }] } } };
  const reply = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });

  it('names its GraphQL operation (Atlassian warns on unnamed ones)', async () => {
    let sent = '';
    await PROBES.atlassian_forge(e, async (_url, init) => {
      sent = JSON.parse(String(init?.body)).query;
      return new Response(JSON.stringify({ data }), { status: 200 });
    });
    expect(sent).toMatch(/^query \w+\(/);
  });

  it('passes when the data is returned beside a warning in errors', async () => {
    const result = await PROBES.atlassian_forge(e, reply({ errors: [{ message: 'Warning : You MUST provide a query operation name.' }], data }));
    expect(result.ok).toBe(true);
  });

  it('fails when errors come without the installation data', async () => {
    const result = await PROBES.atlassian_forge(e, reply({ errors: [{ message: 'Unauthorized' }], data: { ecosystem: null } }));
    expect(result.ok).toBe(false);
  });
});

describe('POST /run (force a run)', () => {
  const post = (path: string, token?: string, method = 'POST') =>
    new Request(`https://example.workers.dev${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} });

  it('answers 404 to anything but POST /run, and 401 without the right token', async () => {
    const { db } = fakeD1();
    const e = env(db, { RUN_TOKEN: 'right' });
    expect((await handleRun(post('/run?job=credentials', 'right', 'GET'), e)).status).toBe(404);
    expect((await handleRun(post('/', 'right'), e)).status).toBe(404);
    expect((await handleRun(post('/run?job=credentials'), e)).status).toBe(401);
    expect((await handleRun(post('/run?job=credentials', 'wrong'), e)).status).toBe(401);
    expect((await handleRun(post('/run?job=credentials', 'anything'), env(db))).status).toBe(401);
  });

  it('runs the credential check and returns each status without details of secrets', async () => {
    const { sqlite, db } = fakeD1();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const fetchImpl = vi.fn();
    const res = await handleRun(post('/run?job=credentials', 'right'), env(db, { RUN_TOKEN: 'right' }), fetchImpl as unknown as typeof fetch);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { job: string; rows: { name: string; status: string }[] };
    expect(body.job).toBe('credentials');
    expect(body.rows).toHaveLength(7);
    expect(body.rows.find((r) => r.name === 'gmail')?.status).toBe('missing');
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM collector_run').get()).toEqual({ n: 1 });
  });

  it('rejects an unknown job', async () => {
    const { db } = fakeD1();
    expect((await handleRun(post('/run?job=other', 'right'), env(db, { RUN_TOKEN: 'right' }))).status).toBe(400);
  });
});

describe('POST /run?job=ping', () => {
  const post = (token: string) => new Request('https://example.workers.dev/run?job=ping', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });

  it('reports the deploy nonce of the answering version and runs nothing', async () => {
    const { sqlite, db } = fakeD1();
    const res = await handleRun(post('right'), env(db, { RUN_TOKEN: 'right', DEPLOY_NONCE: 'run-7-1' }));
    expect(await res.json()).toEqual({ job: 'ping', deployNonce: 'run-7-1' });
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM collector_run').get()).toEqual({ n: 0 });
  });

  it('needs the run token', async () => {
    const { db } = fakeD1();
    expect((await handleRun(post('wrong'), env(db, { RUN_TOKEN: 'right' }))).status).toBe(401);
  });
});
