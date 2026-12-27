import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the Confluence + DB utility imports so onRequest can be exercised
// without network or D1.
vi.mock('./utils/confluenceUtils', () => ({
  getCustomContentFromConfluenceForForge: vi.fn(async () => ({
    id: 'cc-1',
    type: 'zenuml-content-sequence',
    spaceId: 'space-1',
    pageId: 'page-1',
    title: 'Test',
    body: { raw: { value: '{}' } },
    version: { number: 2, message: '', minorEdit: false, authorId: 'user-1', createdAt: '2026-05-24T00:00:00.000Z' },
    authorId: 'user-1',
    createdAt: '2026-05-23T00:00:00.000Z',
    status: 'current',
  })),
}));
vi.mock('./utils/dbUtils', () => ({
  upsertAtlassianInstance: vi.fn(async () => undefined),
}));
vi.mock('./utils/sentry', () => ({
  captureError: vi.fn(),
}));

import { onRequest } from './forge-custom-content';
import { isHistoricalContributor } from './diagram-impact/repository';
import { getCustomContentFromConfluenceForForge } from './utils/confluenceUtils';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

type PreparedCall = { sql: string; binds: unknown[] };

function makeDB(opts: { rowExists: boolean; versionExists?: boolean }) {
  const calls: PreparedCall[] = [];
  const prepare = vi.fn((sql: string) => {
    const stmt = {
      bind: (...binds: unknown[]) => {
        calls.push({ sql, binds });
        return {
          first: async () =>
            sql.startsWith('SELECT versionNumber FROM CustomContentVersion') && opts.versionExists
              ? { versionNumber: 2 }
              : null,
          all: async () => ({
            results: sql.startsWith('SELECT contentId FROM CustomContent') && opts.rowExists
              ? [{ contentId: 'cc-1' }]
              : [],
          }),
          run: async () => ({ success: true }),
        };
      },
    };
    return stmt;
  });
  return { prepare, calls };
}

// A DB whose every write throws — simulates an unexpected D1 failure so we can
// assert the handler returns a *parseable JSON* 500 carrying the real message.
function makeFailingDB() {
  const prepare = vi.fn(() => ({
    bind: () => ({
      first: async () => null,
      all: async () => ({ results: [] }),
      run: async () => {
        throw new Error('D1_ERROR: no such table: CustomContentVersion');
      },
    }),
  }));
  return { prepare };
}

function makeRequest(payload: any, withAuth = true) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (withAuth) headers['x-forge-oauth-user'] = 'token-abc';
  return new Request('https://example.com/forge-custom-content', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

const FORGE_CONTEXT = {
  cloudId: 'cloud-1',
  apiBaseUrl: 'https://api.atlassian.com/ex/confluence/cloud-1',
  forgeAppId: 'app-1',
};
const FORGE_DATA = { forgeContext: FORGE_CONTEXT };

describe('forge-custom-content createOrUpdateContent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('backfills macroUuid + diagramType on UPDATE via COALESCE(NULLIF(...,\'\'), existing)', async () => {
    const db = makeDB({ rowExists: true });
    const env = { DB: { prepare: db.prepare } };
    const req = makeRequest({
      contentId: 'cc-1',
      macroUuid: 'local-id-abc',
      diagramType: 'sequence',
    });

    const res = await onRequest({ request: req, env, data: FORGE_DATA } as any);
    expect(res.status).toBe(200);

    // Find the UPDATE call and confirm SQL shape + macroUuid is forwarded.
    const updateCall = db.calls.find((c) => c.sql.startsWith('UPDATE CustomContent'));
    expect(updateCall).toBeDefined();
    expect(updateCall!.sql).toContain("macroUuid = COALESCE(NULLIF(?6, ''), macroUuid)");
    expect(updateCall!.sql).toContain("diagramType = COALESCE(NULLIF(?7, ''), diagramType)");
    // Positional binds: [versionNumber, body, createdAt, title, status,
    //                    macroUuid, diagramType, contentId, appId, spaceId]
    expect(updateCall!.binds[5]).toBe('local-id-abc');
    expect(updateCall!.binds[6]).toBe('sequence');
  });

  it('passes empty strings on UPDATE when no identity supplied — DB COALESCE preserves existing values', async () => {
    const db = makeDB({ rowExists: true });
    const env = { DB: { prepare: db.prepare } };
    const req = makeRequest({ contentId: 'cc-1' });

    await onRequest({ request: req, env, data: FORGE_DATA } as any);

    const updateCall = db.calls.find((c) => c.sql.startsWith('UPDATE CustomContent'));
    expect(updateCall).toBeDefined();
    expect(updateCall!.binds[5]).toBe(''); // macroUuid coerced to ''
    expect(updateCall!.binds[6]).toBe(''); // diagramType coerced to ''
    // The SQL itself is what guarantees no wipe — NULLIF('','') → NULL → COALESCE keeps existing.
  });

  it('still UPDATEs CustomContent when the version row already exists (idempotent retry)', async () => {
    const db = makeDB({ rowExists: true, versionExists: true });
    const env = { DB: { prepare: db.prepare } };
    const req = makeRequest({
      contentId: 'cc-1',
      macroUuid: 'local-id-retry',
      diagramType: 'sequence',
    });

    const res = await onRequest({ request: req, env, data: FORGE_DATA } as any);
    expect(res.status).toBe(200);

    // Pre-fix: version-gate skipped createOrUpdateContent entirely on retries,
    // leaving macroUuid/diagramType stale. Now the UPDATE must still fire.
    const updateCall = db.calls.find((c) => c.sql.startsWith('UPDATE CustomContent'));
    expect(updateCall).toBeDefined();
    expect(updateCall!.binds[5]).toBe('local-id-retry');
    expect(updateCall!.binds[6]).toBe('sequence');

    // And no duplicate INSERT into CustomContentVersion (createVersion is
    // idempotent — bails on existingVersion before the INSERT INTO …VERSION).
    const versionInsert = db.calls.find((c) => c.sql.startsWith('INSERT INTO CustomContentVersion'));
    expect(versionInsert).toBeUndefined();
  });

  it('uses INSERT OR IGNORE for CustomContentVersion so concurrent duplicates do not 500 the request', async () => {
    const db = makeDB({ rowExists: true, versionExists: false });
    const env = { DB: { prepare: db.prepare } };
    const req = makeRequest({
      contentId: 'cc-1',
      macroUuid: 'local-id-concurrent',
      diagramType: 'sequence',
    });

    const res = await onRequest({ request: req, env, data: FORGE_DATA } as any);
    expect(res.status).toBe(200);

    // The SQL clause itself is the race-safety contract: without OR IGNORE,
    // a concurrent duplicate insert would throw and skip the backfill below.
    const versionInsert = db.calls.find((c) =>
      c.sql.startsWith('INSERT OR IGNORE INTO CustomContentVersion'),
    );
    expect(versionInsert).toBeDefined();

    // And the CustomContent UPDATE still runs (no version-gate, no race-poison).
    const updateCall = db.calls.find((c) => c.sql.startsWith('UPDATE CustomContent'));
    expect(updateCall).toBeDefined();
    expect(updateCall!.binds[5]).toBe('local-id-concurrent');
  });

  it('writes macroUuid + diagramType on INSERT for a fresh row', async () => {
    const db = makeDB({ rowExists: false });
    const env = { DB: { prepare: db.prepare } };
    const req = makeRequest({
      contentId: 'cc-1',
      macroUuid: 'local-id-abc',
      diagramType: 'mermaid',
    });

    await onRequest({ request: req, env, data: FORGE_DATA } as any);

    const insertCall = db.calls.find((c) => c.sql.startsWith('insert into CustomContent'));
    expect(insertCall).toBeDefined();
    // INSERT binds: contentId, type, version, body, createdAt, appId, spaceId,
    //               title, pageId, macroUuid, diagramType, status
    expect(insertCall!.binds[9]).toBe('local-id-abc');
    expect(insertCall!.binds[10]).toBe('mermaid');
  });
});

describe('forge-custom-content error handling (conf-app#267)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns a JSON 403 no_user_credential (not a text/plain 500) when the OAuth user header is missing', async () => {
    const db = makeDB({ rowExists: true });
    const env = { DB: { prepare: db.prepare } };
    const req = makeRequest({ contentId: 'cc-1' }, /* withAuth */ false);

    const res = await onRequest({ request: req, env, data: FORGE_DATA } as any);

    expect(res.status).toBe(403);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({ error: 'no_user_credential' });
    // No re-fetch, no DB writes when input is rejected up front.
    expect(getCustomContentFromConfluenceForForge).not.toHaveBeenCalled();
    expect(db.calls.length).toBe(0);
  });

  it('treats a Confluence re-fetch failure as a benign 2xx skip — no error, no D1 writes', async () => {
    // The most likely historical trigger: the user-OAuth re-fetch returns
    // non-2xx (permission / content gone / transient) and confluenceUtils throws.
    (getCustomContentFromConfluenceForForge as any).mockRejectedValueOnce(
      new Error('HTTP error! Status: 404, Text: Not Found'),
    );
    const db = makeDB({ rowExists: true });
    const env = { DB: { prepare: db.prepare } };

    const res = await onRequest({
      request: makeRequest({ contentId: 'cc-1' }),
      env,
      data: FORGE_DATA,
    } as any);

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    const json: any = await res.json();
    expect(json.synced).toBe(false);
    expect(json.reason).toBe('content_fetch_failed');
    // Best-effort sync: nothing is written to D1 when the source content is unreadable.
    expect(db.calls.length).toBe(0);
  });

  it('returns a JSON 500 carrying the real message when a D1 write fails (unmasked)', async () => {
    const env = { DB: makeFailingDB() };

    const res = await onRequest({
      request: makeRequest({ contentId: 'cc-1' }),
      env,
      data: FORGE_DATA,
    } as any);

    expect(res.status).toBe(500);
    expect(res.headers.get('content-type')).toContain('application/json');
    const json: any = await res.json();
    // The real cause is surfaced — not a generic 'Internal server error' /
    // content-type complaint that the Forge bridge would have masked.
    expect(json.error).toContain('D1_ERROR');
  });

  it('returns a JSON 400 when the request body is not valid JSON', async () => {
    const db = makeDB({ rowExists: true });
    const env = { DB: { prepare: db.prepare } };
    const req = new Request('https://example.com/forge-custom-content', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forge-oauth-user': 'token-abc' },
      body: 'not-json',
    });

    const res = await onRequest({ request: req, env, data: FORGE_DATA } as any);

    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toContain('application/json');
    const json: any = await res.json();
    expect(json.error).toContain('Invalid JSON body');
  });

  it('stamps the tenant on the content row, so a per-tenant index can be built', async () => {
    const db = makeDB({ rowExists: false });
    const env = { DB: { prepare: db.prepare } };
    const data = {
      forgeContext: {
        ...FORGE_CONTEXT,
        apiBaseUrl: 'https://api.atlassian.com/ex/confluence/368b0fa8-90e4-4ffc-92d6-de20c0e38c9e',
      },
    };

    await onRequest({ request: makeRequest({ contentId: 'cc-1' }), env, data } as any);

    const insertCall = db.calls.find((c) => c.sql.startsWith('insert into CustomContent'));
    // 13th bind: cloudId, read out of the Forge apiBaseUrl
    expect(insertCall!.binds[12]).toBe('368b0fa8-90e4-4ffc-92d6-de20c0e38c9e');
  });

  it('never clears a recorded tenant when the id cannot be read', async () => {
    const db = makeDB({ rowExists: true });
    const env = { DB: { prepare: db.prepare } };
    const data = { forgeContext: { ...FORGE_CONTEXT, apiBaseUrl: 'https://example.invalid/x' } };

    await onRequest({ request: makeRequest({ contentId: 'cc-1' }), env, data } as any);

    const updateCall = db.calls.find((c) => c.sql.startsWith('UPDATE CustomContent'));
    expect(updateCall!.sql).toContain('cloudId = COALESCE(?11, cloudId)');
    expect(updateCall!.binds[10]).toBeNull();
  });
});

// The related-diagrams feature was removed (2026-12-09). Its table
// ArchitectureTokenOccurrence stays in D1 until a separate decision drops it,
// but a save must no longer write to it.
describe('save no longer writes ArchitectureTokenOccurrence', () => {
  it('saves a Mermaid sequence diagram without touching the table', async () => {
    vi.mocked(getCustomContentFromConfluenceForForge).mockResolvedValue({
      id: 'cc-1',
      type: 'zenuml-content-sequence',
      spaceId: 'space-1',
      pageId: 'page-1',
      title: 'Test',
      body: { raw: { value: JSON.stringify({ diagramType: 'mermaid', mermaidCode: 'sequenceDiagram\n  participant A\n  A->>A: x' }) } },
      version: { number: 7, message: '', minorEdit: false, authorId: 'user-1', createdAt: '2026-09-03T00:00:00.000Z' },
      authorId: 'user-1',
      createdAt: '2026-09-02T00:00:00.000Z',
      status: 'current',
    } as any);
    const db = makeDB({ rowExists: true });
    (db as any).batch = vi.fn(async () => []);

    const res = await onRequest({
      request: makeRequest({ contentId: 'cc-1' }),
      env: { DB: db },
      data: { forgeContext: { apiBaseUrl: 'https://api.atlassian.com/ex/confluence/cloud-1', forgeAppId: 'app-1' } },
    } as any);

    expect(res.status).toBe(200);
    expect(db.calls.some((c) => c.sql.includes('ArchitectureTokenOccurrence'))).toBe(false);
  });
});

describe('forge-custom-content viewer without a user credential', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('answers 403 no_user_credential when a valid FIT arrives with a system token but no user token', async () => {
    const db = makeDB({ rowExists: false });
    const req = makeRequest({ contentId: 'cc-1' }, false);
    req.headers.set('x-forge-oauth-system', 'sys-token');
    const res = await onRequest({ request: req, env: { DB: { prepare: db.prepare } }, data: FORGE_DATA } as any);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'no_user_credential' });
    expect(getCustomContentFromConfluenceForForge).not.toHaveBeenCalled();
  });
});

// Confluence returns two authors and two dates: `authorId` and `createdAt` are
// about the diagram, `version.authorId` and `version.createdAt` about this save.
// Each mirrored version records its own save.
describe('who saved each mirrored version, and when', () => {
  function makeSqliteD1() {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(readFileSync('functions/migrations/0004_add-custom-content.sql', 'utf8'));
    sqlite.exec('ALTER TABLE CustomContent ADD COLUMN cloudId TEXT');
    sqlite.exec(readFileSync('functions/migrations/0053_saved_cloud_id.sql', 'utf8'));
    const prepare = (sql: string) => ({
      bind: (...values: any[]) => ({
        first: async () => sqlite.prepare(sql).get(...values) ?? null,
        all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
        run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } }),
      }),
    });
    return { sqlite, DB: { prepare } as unknown as D1Database };
  }

  async function save(DB: D1Database, number: number, savedBy: string, site = 'c1d-1', diagram: Record<string, unknown> = {}) {
    vi.mocked(getCustomContentFromConfluenceForForge).mockResolvedValueOnce({
      id: 'cc-1', type: 'zenuml-content-sequence', spaceId: 'space-1', pageId: 'page-1', title: 'Test',
      body: { raw: { value: '{}' } },
      authorId: 'alice', createdAt: '2026-12-01T00:00:00.000Z', status: 'current',
      version: { number, message: '', minorEdit: false, authorId: savedBy, createdAt: `2026-12-0${number}T00:00:00.000Z` },
      ...diagram,
    });
    const data = { forgeContext: { ...FORGE_DATA.forgeContext, apiBaseUrl: `https://api.atlassian.com/ex/confluence/${site}` } };
    const res = await onRequest({ request: makeRequest({ contentId: 'cc-1' }), env: { DB }, data } as any);
    expect(res.status).toBe(200);
  }

  it('records the person who saved the version, not the person who made the diagram', async () => {
    const { sqlite, DB } = makeSqliteD1();
    await save(DB, 1, 'alice');
    await save(DB, 2, 'bob');
    await save(DB, 3, 'alice');

    const rows = sqlite.prepare('SELECT versionNumber, authorId FROM CustomContentVersion ORDER BY versionNumber').all();
    expect(rows.map((r) => [r.versionNumber, r.authorId])).toEqual([[1, 'alice'], [2, 'bob'], [3, 'alice']]);

    // Bob is neither the creator nor the latest saver, so only the mirror can
    // tell the view count that he is a contributor.
    const scope = { cloudId: 'c1d-1', forgeAppId: 'app-1', customContentId: 'cc-1' };
    expect(await isHistoricalContributor(DB, { ...scope, accountId: 'bob' })).toBe(true);
    expect(await isHistoricalContributor(DB, { ...scope, accountId: 'carol' })).toBe(false);
  });

  it('records when the version was saved, and keeps the diagram creation date on the diagram', async () => {
    const { sqlite, DB } = makeSqliteD1();
    await save(DB, 1, 'alice');
    await save(DB, 2, 'bob');
    await save(DB, 3, 'alice');

    const rows = sqlite.prepare('SELECT versionNumber, createdAt FROM CustomContentVersion ORDER BY versionNumber').all();
    expect(rows.map((r) => [r.versionNumber, r.createdAt])).toEqual([
      [1, '2026-12-01T00:00:00.000Z'],
      [2, '2026-12-02T00:00:00.000Z'],
      [3, '2026-12-03T00:00:00.000Z'],
    ]);
    expect(sqlite.prepare('SELECT createdAt FROM CustomContent').get()?.createdAt).toBe('2026-12-01T00:00:00.000Z');
  });

  // A content ID is unique only inside one site.
  describe('and for which site', () => {
    const A = 'aaaa-1';
    const B = 'bbbb-2';
    const OF_B = { title: 'of B', createdAt: '2026-12-02T12:00:00.000Z' };
    const row = (sqlite: any) => ({ ...sqlite.prepare('SELECT title, latestVersionNumber, cloudId, savedCloudId FROM CustomContent').get() });
    const contributor = (DB: D1Database, cloudId: string, accountId: string) =>
      isHistoricalContributor(DB, { cloudId, forgeAppId: 'app-1', customContentId: 'cc-1', accountId });

    it('records the saving site on the diagram and on each version', async () => {
      const { sqlite, DB } = makeSqliteD1();
      await save(DB, 1, 'alice', A);
      await save(DB, 2, 'bob', A);
      expect(row(sqlite)).toEqual({ title: 'Test', latestVersionNumber: 2, cloudId: A, savedCloudId: A });
      expect(sqlite.prepare('SELECT savedCloudId FROM CustomContentVersion').all().map((v) => v.savedCloudId)).toEqual([A, A]);
    });

    it.each(['space-1', 'space-2'])('does not let a second site overwrite the diagram of the first (its space: %s)', async (spaceId) => {
      const { sqlite, DB } = makeSqliteD1();
      await save(DB, 1, 'alice', A);
      await save(DB, 3, 'dave', B, { ...OF_B, spaceId });
      expect(row(sqlite)).toEqual({ title: 'Test', latestVersionNumber: 1, cloudId: A, savedCloudId: A });
      await save(DB, 2, 'alice', A, { title: 'Next' });
      expect(row(sqlite)).toEqual({ title: 'Next', latestVersionNumber: 2, cloudId: A, savedCloudId: A });
    });

    /** What a release from before the column, still running for another variant, leaves behind. */
    const asOldCode = (sqlite: any, cloudId: string | null) => {
      sqlite.exec('UPDATE CustomContentVersion SET savedCloudId = NULL');
      sqlite.prepare('UPDATE CustomContent SET savedCloudId = NULL, cloudId = ?').run(cloudId);
    };

    it.each([[A, 'its own site'], [null, 'no site']])('takes over an old row of the same diagram that names %s: %s', async (named) => {
      const { sqlite, DB } = makeSqliteD1();
      await save(DB, 1, 'alice', A);
      asOldCode(sqlite, named);
      await save(DB, 2, 'bob', A, { title: 'Next' });
      expect(row(sqlite)).toEqual({ title: 'Next', latestVersionNumber: 2, cloudId: A, savedCloudId: A });
      // The old version stays not proven: nothing fills it.
      expect(sqlite.prepare('SELECT savedCloudId FROM CustomContentVersion ORDER BY versionNumber').all().map((v) => v.savedCloudId)).toEqual([null, A]);
    });

    // A copy of a whole site can keep the content ID, the space ID and the creation time.
    it('leaves an old row that names another site alone, and that site can still update it', async () => {
      const { sqlite, DB } = makeSqliteD1();
      await save(DB, 1, 'alice', A);
      asOldCode(sqlite, A);
      await save(DB, 2, 'dave', B, { title: 'copy' });
      expect(row(sqlite)).toEqual({ title: 'Test', latestVersionNumber: 1, cloudId: A, savedCloudId: null });
      await save(DB, 3, 'alice', A, { title: 'Next' });
      expect(row(sqlite)).toEqual({ title: 'Next', latestVersionNumber: 3, cloudId: A, savedCloudId: A });
    });

    it('warns, without naming a site, when it leaves the row as it is', async () => {
      const { DB } = makeSqliteD1();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await save(DB, 1, 'alice', A);
      await save(DB, 2, 'alice', A);
      expect(warn).not.toHaveBeenCalled();
      await save(DB, 3, 'dave', B);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0].join(' ')).toContain('CustomContent row not updated');
      expect(warn.mock.calls[0].join(' ')).not.toMatch(/aaaa-1|bbbb-2/);
      warn.mockRestore();
    });

    it.each([A, B, null])('leaves an old row of another diagram alone, whatever site it names: %s', async (named) => {
      const { sqlite, DB } = makeSqliteD1();
      await save(DB, 1, 'dave', B, OF_B);
      asOldCode(sqlite, named);
      await save(DB, 2, 'alice', A);
      expect(row(sqlite)).toEqual({ title: 'of B', latestVersionNumber: 1, cloudId: named, savedCloudId: null });
    });

    it('takes the creation time as the same when only its text form differs', async () => {
      const { sqlite, DB } = makeSqliteD1();
      await save(DB, 1, 'alice', A);
      asOldCode(sqlite, null);
      sqlite.exec("UPDATE CustomContent SET createdAt = '2026-12-01T10:00:00.000+10:00'");
      await save(DB, 2, 'alice', A);
      expect(row(sqlite)).toMatchObject({ latestVersionNumber: 2, savedCloudId: A });
    });

    it('calls a person a contributor only for a save on the site they are viewing', async () => {
      const { sqlite, DB } = makeSqliteD1();
      await save(DB, 1, 'alice', A);
      await save(DB, 2, 'dave', B, OF_B);
      expect([await contributor(DB, A, 'alice'), await contributor(DB, B, 'dave')]).toEqual([true, true]);
      expect([await contributor(DB, A, 'dave'), await contributor(DB, B, 'alice')]).toEqual([false, false]);
      asOldCode(sqlite, A);
      expect(await contributor(DB, A, 'alice')).toBe(false);
    });
  });
});
