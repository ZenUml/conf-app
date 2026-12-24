import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DiagramType } from './Diagram/Diagram';
import { RemoteCallError } from '@/utils/remoteCallError';
import { sampleRateFor } from '@/utils/analytics/eventSampling';
import { ForgeRequestError } from '@/utils/forgeRequestError';

const { mockGetAttachmentsV2, mockRequestConfluence, mockCallRemote, mockForgeRequest, mockTrack } = vi.hoisted(() => {
  return {
    mockGetAttachmentsV2: vi.fn(),
    mockRequestConfluence: vi.fn(),
    mockCallRemote: vi.fn(),
    mockForgeRequest: vi.fn(),
    mockTrack: vi.fn(),
  };
});

vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: { accountId: 'acc-viewer' } },
  getContext: vi.fn(),
}));

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: mockTrack,
}));

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      getAttachmentsV2: mockGetAttachmentsV2,
    },
  },
}));

vi.mock('@forge/bridge', () => ({
  requestConfluence: mockRequestConfluence,
}));

vi.mock('@/utils/requestUtil', () => ({
  callRemote: mockCallRemote,
  forgeRequest: mockForgeRequest,
}));

import {
  snapshotAttachmentName,
  buildSnapshot,
  uploadSnapshot,
  fetchSnapshot,
  snapshotToDiagram,
  snapshotSkipReason,
  snapshotFailureDetail,
  maybeBackfillSnapshot,
  snapshotWriter,
  type DiagramSnapshotV1,
} from './SnapshotAttachment';

describe('snapshotAttachmentName', () => {
  it('derives the name from the ccId', () => {
    expect(snapshotAttachmentName('12345')).toBe('zenuml-12345.json');
  });
  it('refuses invalid ccIds (undefined/null/empty writeback corruption)', () => {
    expect(snapshotAttachmentName('undefined')).toBeUndefined();
    expect(snapshotAttachmentName('')).toBeUndefined();
  });
});

describe('buildSnapshot', () => {
  it('builds a v1 snapshot for a mermaid diagram', () => {
    const snap = buildSnapshot(
      { diagramType: DiagramType.Mermaid, mermaidCode: 'graph TD; A-->B', title: 'T' } as any,
      '12345', 7,
    );
    expect(snap).toMatchObject({
      version: 1, ccId: '12345', ccVersion: 7,
      diagramType: DiagramType.Mermaid, dsl: 'graph TD; A-->B',
    });
    expect(typeof snap!.snapshotAt).toBe('string');
  });

  it('builds a v1 snapshot for a sequence diagram', () => {
    const snap = buildSnapshot(
      { diagramType: DiagramType.Sequence, code: 'A.method()', title: 'Seq' } as any,
      '999',
    );
    expect(snap).toMatchObject({ version: 1, ccId: '999', diagramType: DiagramType.Sequence, dsl: 'A.method()' });
  });

  it('builds a v1 snapshot for a plantuml diagram', () => {
    const snap = buildSnapshot(
      { diagramType: DiagramType.PlantUml, plantUmlCode: '@startuml\nA->B\n@enduml' } as any,
      '111',
    );
    expect(snap).toMatchObject({ version: 1, ccId: '111', diagramType: DiagramType.PlantUml, dsl: '@startuml\nA->B\n@enduml' });
  });

  it('returns undefined for unsupported types (graph) and empty DSL', () => {
    expect(buildSnapshot({ diagramType: DiagramType.Graph, graphXml: '<x/>' } as any, '1')).toBeUndefined();
    expect(buildSnapshot({ diagramType: DiagramType.Sequence, code: '' } as any, '1')).toBeUndefined();
  });

  it('returns undefined for an invalid ccId even with a supported type and content', () => {
    expect(buildSnapshot({ diagramType: DiagramType.Sequence, code: 'A.method()' } as any, 'undefined')).toBeUndefined();
  });
});

describe('uploadSnapshot', () => {
  const snapshot: DiagramSnapshotV1 = {
    version: 1, ccId: '12345', dsl: 'A.method()', diagramType: DiagramType.Sequence,
    snapshotAt: '2026-07-18T00:00:00.000Z',
  };
  const ok = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
  const denied = {
    ok: false, status: 403,
    text: async () => '{"statusCode":403,"message":"com.atlassian.confluence.api.service.exceptions.api.PermissionException: User not permitted to create attachments for content: ContentId{id=1}"}',
  };
  const sameName = {
    ok: false, status: 400,
    text: async () => '{"statusCode":400,"message":"com.atlassian.confluence.api.service.exceptions.BadRequestException: Cannot add a new attachment with same file name as an existing attachment: zenuml-12345.json"}',
  };
  const fileText = (file: File) => new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(file);
  });

  beforeEach(() => {
    mockRequestConfluence.mockReset();
    mockGetAttachmentsV2.mockReset();
    mockCallRemote.mockReset();
    mockForgeRequest.mockReset();
    mockForgeRequest.mockResolvedValue({});
  });

  // Same write as the PNG backup (Attachment.ts writeAttachment): the viewer
  // first. A page whose edit restriction leaves out the app denies the app's
  // write while its editors can still attach (lite-stg 2026-12-10).
  it('writes as the viewing user first', async () => {
    mockGetAttachmentsV2.mockResolvedValue([]);
    mockRequestConfluence.mockResolvedValue(ok({ results: [{ id: 'att-new-1' }] }));

    const progress = {};
    await uploadSnapshot('page-1', { ...snapshot, ccVersion: 7 }, progress);

    expect(snapshotWriter(progress)).toBe('user');
    expect(mockCallRemote).not.toHaveBeenCalled();
    const [url, init] = mockRequestConfluence.mock.calls[0];
    expect(url).toBe('/wiki/rest/api/content/page-1/child/attachment');
    expect(init.method).toBe('POST');
    const file = (init.body as FormData).get('file') as File;
    expect(file.name).toBe('zenuml-12345.json');
    expect(file.type).toBe('application/json');
    expect(JSON.parse(await fileText(file))).toMatchObject({ ccId: '12345', ccVersion: 7 });
    expect((init.body as FormData).get('comment')).toBe('snapshot-v1-cc7');
    // The comment is stamped as the PNG write does, so a same-name re-read can
    // compare it.
    expect(mockForgeRequest).toHaveBeenCalledWith(
      '/wiki/rest/api/content/page-1/child/attachment/att-new-1', 'PUT',
      expect.objectContaining({ metadata: { comment: 'snapshot-v1-cc7' } }), { throwOnHttpError: true });
  });

  it('writes a new version as the viewing user when the snapshot exists', async () => {
    mockGetAttachmentsV2.mockResolvedValue([{ id: 'att-9', version: { number: 3 } }]);
    mockRequestConfluence.mockResolvedValue({ ok: true, status: 200, text: async () => '{}' });

    await uploadSnapshot('page-1', snapshot);

    expect(mockRequestConfluence.mock.calls[0][0]).toBe('/wiki/rest/api/content/page-1/child/attachment/att-9/data');
    expect(mockCallRemote).not.toHaveBeenCalled();
  });

  it('treats a user write to a draft page as an unpublished page', async () => {
    mockGetAttachmentsV2.mockResolvedValue([]);
    mockRequestConfluence.mockResolvedValue({
      ok: true, status: 200, text: async () => '{"statusCode":404,"message":"No content found with id : ContentId{id=1} and status : draft"}',
    });

    const e = await uploadSnapshot('page-1', snapshot).catch((err) => err);

    expect(snapshotSkipReason(e)).toBe('page_not_published');
    expect(mockCallRemote).not.toHaveBeenCalled();
  });

  // Review of PR #1583: an editor whose group may edit the page but not add
  // attachments got no snapshot once only the user wrote it.
  it('reruns a denied user write as the app, with the JSON body', async () => {
    mockGetAttachmentsV2.mockResolvedValue([]);
    mockRequestConfluence.mockResolvedValue(denied);
    mockCallRemote.mockResolvedValue({ ok: true, attachmentId: 'att-new-1', versionNumber: 1 });

    const progress = {};
    await uploadSnapshot('page-1', { ...snapshot, ccVersion: 7 }, progress);

    expect(snapshotWriter(progress)).toBe('app');
    expect(mockCallRemote).toHaveBeenCalledWith('/forge-upload-attachment', 'POST', expect.objectContaining({
      pageId: 'page-1',
      attachmentName: 'zenuml-12345.json',
      contentType: 'application/json',
      hash: 'snapshot-v1-cc7',
      versionNumber: 1,
      dataBase64: expect.any(String),
    }));
    const payload = mockCallRemote.mock.calls[0][2];
    expect(payload).not.toHaveProperty('attachmentId');
    expect(JSON.parse(atob(payload.dataBase64))).toMatchObject({ ccId: '12345', ccVersion: 7 });
  });

  it('reruns a denied new version as the app with the existing id', async () => {
    mockGetAttachmentsV2.mockResolvedValue([{ id: 'att-9', version: { number: 3 } }]);
    mockRequestConfluence.mockResolvedValue(denied);
    mockCallRemote.mockResolvedValue({ ok: true, attachmentId: 'att-9', versionNumber: 4 });

    await uploadSnapshot('page-1', snapshot);

    expect(mockCallRemote).toHaveBeenCalledWith('/forge-upload-attachment', 'POST', expect.objectContaining({
      attachmentId: 'att-9',
      versionNumber: 4,
    }));
  });

  it('keeps the status when the app is denied too, so the caller records a skip', async () => {
    mockGetAttachmentsV2.mockResolvedValue([]);
    mockRequestConfluence.mockResolvedValue(denied);
    mockCallRemote.mockResolvedValue({
      ok: false, status: 403,
      body: '{"statusCode":403,"message":"com.atlassian.confluence.api.service.exceptions.api.PermissionException: not permitted"}',
    });

    const progress = {};
    const e = await uploadSnapshot('page-1', snapshot, progress).catch((err) => err);

    expect(snapshotSkipReason(e)).toBe('no_write_permission');
    expect(snapshotFailureDetail(e).confluence_error_class).toBe('PermissionException');
    expect(snapshotWriter(progress)).toBe('app');
  });

  // Review of PR #1583: the existence lookup failed, so the write was a create
  // and Confluence refused the name. The backend used to turn this into a new
  // version; the user path must too, or the snapshot stays stale.
  it('turns a same-name 400 after a failed lookup into a new version', async () => {
    mockGetAttachmentsV2.mockRejectedValueOnce(new Error('lookup boom')).mockResolvedValueOnce([
      { id: 'att-5', version: { number: 2 }, comment: 'snapshot-v1-cc3' },
    ]);
    mockRequestConfluence
      .mockResolvedValueOnce(sameName)
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => '{}' });

    await uploadSnapshot('page-1', { ...snapshot, ccVersion: 7 });

    expect(mockRequestConfluence.mock.calls[1][0]).toBe('/wiki/rest/api/content/page-1/child/attachment/att-5/data');
    expect(mockCallRemote).not.toHaveBeenCalled();
  });

  // #1612: getAttachmentsV2 answers a JSON error body as "no attachments"
  // unless it is asked to throw, so a rate-limited lookup looked like a missing
  // snapshot and the create met the existing name.
  const lookupAnswers = (status: number) => mockGetAttachmentsV2.mockImplementation(
    async (_pageId: string, _query: unknown, options?: { throwOnHttpError?: boolean }) => {
      if (!options?.throwOnHttpError) return [];
      throw new ForgeRequestError({
        status, method: 'GET', url: '/wiki/api/v2/pages/1/attachments', contentType: 'application/json', body: '{}', nonJson: false,
      });
    });

  it('writes nothing when the existence lookup is rate-limited', async () => {
    lookupAnswers(429);
    mockRequestConfluence.mockResolvedValue(ok({ results: [{ id: 'att-new-1' }] }));

    const e = await uploadSnapshot('page-1', snapshot).catch((err) => err);

    expect(snapshotSkipReason(e)).toBe('rate_limited');
    expect(mockRequestConfluence).not.toHaveBeenCalled();
    expect(mockCallRemote).not.toHaveBeenCalled();
  });

  it('still writes, as the app when the viewer is denied, after a 403 lookup', async () => {
    lookupAnswers(403);
    mockRequestConfluence.mockResolvedValue(denied);
    mockCallRemote.mockResolvedValue({ ok: true, attachmentId: 'att-new-1', versionNumber: 1 });

    const progress = {};
    await uploadSnapshot('page-1', snapshot, progress);

    expect(mockRequestConfluence).toHaveBeenCalledTimes(1);
    expect(snapshotWriter(progress)).toBe('app');
  });

  it('writes nothing more when a same-name 400 finds this version already written', async () => {
    mockGetAttachmentsV2.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: 'att-5', version: { number: 2 }, comment: 'snapshot-v1-cc7' },
    ]);
    mockRequestConfluence.mockResolvedValueOnce(sameName);

    await uploadSnapshot('page-1', { ...snapshot, ccVersion: 7 });

    expect(mockRequestConfluence).toHaveBeenCalledTimes(1);
    expect(mockGetAttachmentsV2).toHaveBeenCalledTimes(2);
    expect(mockForgeRequest).not.toHaveBeenCalled();
  });

  it('derives a deterministic hash from ccVersion — never Date.now()/random', async () => {
    mockGetAttachmentsV2.mockResolvedValue([]);
    mockRequestConfluence.mockResolvedValue(ok({ results: [{ id: 'att-1' }] }));

    await uploadSnapshot('page-1', { ...snapshot, ccVersion: 7 });
    await uploadSnapshot('page-1', { ...snapshot, ccVersion: 7 });

    const comments = mockRequestConfluence.mock.calls.map(([, init]: any[]) => (init.body as FormData).get('comment'));
    expect(comments).toEqual(['snapshot-v1-cc7', 'snapshot-v1-cc7']);
  });

  it('throws when the app transport itself rejects', async () => {
    mockGetAttachmentsV2.mockResolvedValue([]);
    mockRequestConfluence.mockResolvedValue(denied);
    mockCallRemote.mockRejectedValue(new Error('network down'));
    await expect(uploadSnapshot('page-1', snapshot)).rejects.toThrow(/network down/);
  });

  it('throws (without a network call) for an invalid ccId', async () => {
    await expect(uploadSnapshot('page-1', { ...snapshot, ccId: 'undefined' })).rejects.toThrow();
    expect(mockCallRemote).not.toHaveBeenCalled();
    expect(mockRequestConfluence).not.toHaveBeenCalled();
  });
});

describe('fetchSnapshot', () => {
  beforeEach(() => {
    mockGetAttachmentsV2.mockReset();
    mockRequestConfluence.mockReset();
  });

  it('returns the parsed snapshot when the attachment exists and downloads cleanly', async () => {
    const snapshot: DiagramSnapshotV1 = {
      version: 1, ccId: '12345', dsl: 'A.method()', diagramType: DiagramType.Sequence,
      snapshotAt: '2026-07-18T00:00:00.000Z',
    };
    mockGetAttachmentsV2.mockResolvedValue([{ _links: { download: '/download/attachments/1/zenuml-12345.json' } }]);
    mockRequestConfluence.mockResolvedValue({ ok: true, text: () => Promise.resolve(JSON.stringify(snapshot)) });

    const result = await fetchSnapshot('page-1', '12345');
    expect(result).toEqual(snapshot);
    expect(mockGetAttachmentsV2).toHaveBeenCalledWith('page-1', { filename: 'zenuml-12345.json' }, { throwOnHttpError: true });
  });

  it('returns undefined when no attachment is found', async () => {
    mockGetAttachmentsV2.mockResolvedValue([]);
    expect(await fetchSnapshot('page-1', '12345')).toBeUndefined();
    expect(mockRequestConfluence).not.toHaveBeenCalled();
  });

  it('throws with the status on a non-ok download response', async () => {
    mockGetAttachmentsV2.mockResolvedValue([{ _links: { download: '/download/attachments/1/zenuml-12345.json' } }]);
    mockRequestConfluence.mockResolvedValue({ ok: false, status: 429 });
    await expect(fetchSnapshot('page-1', '12345')).rejects.toMatchObject({ status: 429 });
  });

  it('returns undefined for a non-v1 body and throws for one that does not parse', async () => {
    mockGetAttachmentsV2.mockResolvedValue([{ _links: { download: '/download/attachments/1/zenuml-12345.json' } }]);
    mockRequestConfluence.mockResolvedValue({ ok: true, text: () => Promise.resolve('{"version":2}') });
    expect(await fetchSnapshot('page-1', '12345')).toBeUndefined();
    mockRequestConfluence.mockResolvedValue({ ok: true, text: () => Promise.resolve('not json') });
    await expect(fetchSnapshot('page-1', '12345')).rejects.toThrow(SyntaxError);
  });

  it('returns undefined for an invalid ccId (no lookup attempted)', async () => {
    expect(await fetchSnapshot('page-1', 'undefined')).toBeUndefined();
    expect(mockGetAttachmentsV2).not.toHaveBeenCalled();
  });

  it('throws when the lookup fails, so a caller can tell it from no snapshot', async () => {
    mockGetAttachmentsV2.mockRejectedValue(new Error('network error'));
    await expect(fetchSnapshot('page-1', '12345')).rejects.toThrow('network error');
  });
});

// #398: the stored `failure_reason` was `String(e.message).substring(0, 200)`,
// and the Confluence v1 error envelope is ~180 chars, so every recorded reason
// was cut mid-sentence inside the wrapper ("...api.PermissionException: Us").
// PR #395/#396 fixed exactly this on the attachment paths; the snapshot path
// never received the same treatment.
describe('snapshotFailureDetail', () => {
  const envelope = (status: number, cls: string, msg: string) =>
    new Error(
      `snapshot upload HTTP ${status}: ` +
        JSON.stringify({
          statusCode: status,
          data: { authorized: true, valid: true, errors: [], successful: true },
          message: `com.atlassian.confluence.api.service.exceptions.api.${cls}: ${msg}`,
        })
    );

  it('keeps the Confluence reason instead of the envelope', () => {
    const d = snapshotFailureDetail(
      envelope(403, 'PermissionException', 'User not permitted to update attachment')
    );
    expect(d.failure_reason).toContain('User not permitted to update attachment');
    expect(d.failure_reason).not.toContain('statusCode');
    expect(d.failure_reason.length).toBeLessThanOrEqual(200);
  });

  it('records the exception class for low-cardinality grouping', () => {
    expect(
      snapshotFailureDetail(envelope(404, 'NotFoundException', 'No content found with id')).confluence_error_class
    ).toBe('NotFoundException');
  });

  it('salvages the message from a TRUNCATED envelope', () => {
    const raw = 'snapshot upload HTTP 400: {"statusCode":400,"data":{},"message":"com.x.BadRequestException: Cannot add a new';
    const d = snapshotFailureDetail(new Error(raw));
    expect(d.failure_reason).toContain('Cannot add a new');
    expect(d.confluence_error_class).toBe('BadRequestException');
  });

  it('passes through a non-Confluence body unchanged (HTML page, transport error)', () => {
    const d = snapshotFailureDetail(new Error('network down'));
    expect(d.failure_reason).toBe('network down');
    // Explicit 'none', never undefined. An omitted property and an unparseable
    // class are indistinguishable in a Mixpanel query — the same ambiguity #398
    // was filed about, and the reason #435 chose macro_type:'none' over omission.
    // Recording it explicitly also separates "no class in this envelope" from
    // "event predates the change".
    expect(d.confluence_error_class).toBe('none');
  });

  it('handles a non-Error throwable', () => {
    expect(snapshotFailureDetail('boom').failure_reason).toBe('boom');
  });
});

// The emitters themselves had ZERO coverage, which is how the #398 truncation
// shipped in the first place — and how a first attempt at this very fix wired
// the new field into the skip event twice and the failure event not at all.
describe('maybeBackfillSnapshot — analytics emission', () => {
  const diagram = { diagramType: DiagramType.Mermaid, mermaidCode: 'graph TD; A-->B' } as any;
  // What callRemote throws for a non-2xx answer from /forge-upload-attachment.
  const envelope = (status: number, cls: string, msg: string) =>
    new RemoteCallError(status, { statusCode: status, data: {}, message: `com.atlassian.x.${cls}: ${msg}` });

  beforeEach(() => {
    // The 403 case records a per-page write-denial memo in localStorage; the
    // next test on the same page would then return early.
    window.localStorage.clear();
    mockTrack.mockReset();
    mockGetAttachmentsV2.mockReset();
    mockCallRemote.mockReset();
    mockForgeRequest.mockReset();
    mockForgeRequest.mockResolvedValue({});
    mockGetAttachmentsV2.mockResolvedValue([]);
    // Every mock this describe relies on is set here, so test order cannot
    // leak a user-path answer in (the repo shuffles tests). The viewer's own
    // write is denied, so the app write the tests drive is the one recorded.
    mockRequestConfluence.mockReset();
    mockRequestConfluence.mockResolvedValue({
      ok: false, status: 403,
      text: async () => '{"statusCode":403,"message":"com.atlassian.confluence.api.service.exceptions.api.PermissionException: not permitted"}',
    });
  });

  it('says the viewer wrote the snapshot on snapshot_created', async () => {
    mockRequestConfluence.mockResolvedValue({
      ok: true, status: 200, text: async () => JSON.stringify({ results: [{ id: 'att-u1' }] }),
    });
    await maybeBackfillSnapshot({ hostPageId: 'page-writer-1', home: { id: 'page-writer-1', kind: 'page' }, ccId: '12345', diagram, isDisplayMode: true });
    const call = mockTrack.mock.calls.find((c) => c[0] === 'snapshot_created');
    expect(call![1]).toMatchObject({ snapshot_writer: 'user' });
  });

  it('says the app wrote the snapshot after the viewer was denied', async () => {
    mockCallRemote.mockResolvedValue({ ok: true, attachmentId: 'att-a1', versionNumber: 1 });
    await maybeBackfillSnapshot({ hostPageId: 'page-writer-2', home: { id: 'page-writer-2', kind: 'page' }, ccId: '12345', diagram, isDisplayMode: true });
    const call = mockTrack.mock.calls.find((c) => c[0] === 'snapshot_created');
    expect(call![1]).toMatchObject({ snapshot_writer: 'app' });
  });

  it('says which writer failed on snapshot_backfill_skipped and snapshot_create_failed', async () => {
    mockCallRemote.mockRejectedValue(envelope(403, 'PermissionException', 'not permitted'));
    await maybeBackfillSnapshot({ hostPageId: 'page-writer-3', home: { id: 'page-writer-3', kind: 'page' }, ccId: '12345', diagram, isDisplayMode: true });
    expect(mockTrack.mock.calls.find((c) => c[0] === 'snapshot_backfill_skipped')![1])
      .toMatchObject({ snapshot_writer: 'app' });

    mockRequestConfluence.mockResolvedValue({ ok: false, status: 500, text: async () => 'boom' });
    await maybeBackfillSnapshot({ hostPageId: 'page-writer-4', home: { id: 'page-writer-4', kind: 'page' }, ccId: '12345', diagram, isDisplayMode: true });
    expect(mockTrack.mock.calls.find((c) => c[0] === 'snapshot_create_failed')![1])
      .toMatchObject({ snapshot_writer: 'user' });
  });

  it('stamps confluence_error_class on snapshot_create_failed (genuine error)', async () => {
    mockCallRemote.mockRejectedValue(envelope(500, 'InternalServerException', 'boom'));

    await maybeBackfillSnapshot({
      hostPageId: 'page-1', home: { id: 'page-1', kind: 'page' }, ccId: '12345', diagram, isDisplayMode: true,
    });

    const call = mockTrack.mock.calls.find((c) => c[0] === 'snapshot_create_failed');
    expect(call).toBeDefined();
    expect(call![1]).toMatchObject({ confluence_error_class: 'InternalServerException' });
    expect(call![1].failure_reason).toContain('boom');
  });

  it('stamps confluence_error_class on snapshot_backfill_skipped (benign 403)', async () => {
    mockCallRemote.mockRejectedValue(envelope(403, 'PermissionException', 'not permitted'));

    await maybeBackfillSnapshot({
      hostPageId: 'page-1', home: { id: 'page-1', kind: 'page' }, ccId: '12345', diagram, isDisplayMode: true,
    });

    const call = mockTrack.mock.calls.find((c) => c[0] === 'snapshot_backfill_skipped');
    expect(call).toBeDefined();
    expect(call![1]).toMatchObject({
      snapshot_skip_reason: 'no_write_permission',
      confluence_error_class: 'PermissionException',
    });
    expect(mockTrack.mock.calls.some((c) => c[0] === 'snapshot_create_failed')).toBe(false);
  });

  it('stamps macro_type on snapshot_create_failed (#398)', async () => {
    mockCallRemote.mockRejectedValue(envelope(500, 'InternalServerException', 'boom'));
    await maybeBackfillSnapshot({ hostPageId: 'page-macro-1', home: { id: 'page-macro-1', kind: 'page' }, ccId: '12345', diagram, isDisplayMode: true });
    const call = mockTrack.mock.calls.find((c) => c[0] === 'snapshot_create_failed');
    expect(call![1]).toMatchObject({ macro_type: 'mermaid', attachment_name: 'zenuml-12345.json' });
    expect(call![1].snapshot_recovery_outcome).toBeUndefined();
  });

  it.each([
    [false, false, 'no_match'],
    [false, true, 'lookup_failed'],
    [true, false, 'lookup_failed'],
    [true, true, 'lookup_failed'],
  ])('classifies an unresolved same-name 400 (lookup failures: %s, %s)', async (firstFails, secondFails, outcome) => {
    vi.useFakeTimers();
    try {
      mockGetAttachmentsV2.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
      for (const fails of [firstFails, secondFails]) {
        if (fails) mockGetAttachmentsV2.mockRejectedValueOnce(new Error('lookup failed'));
        else mockGetAttachmentsV2.mockResolvedValueOnce([]);
      }
      mockRequestConfluence.mockResolvedValueOnce({
        ok: false, status: 400,
        text: async () => '{"statusCode":400,"message":"BadRequestException: Cannot add a new attachment with same file name"}',
      });

      const run = maybeBackfillSnapshot({ hostPageId: 'page-1', home: { id: 'page-1', kind: 'page' }, ccId: '12345', diagram, isDisplayMode: true });
      await vi.runAllTimersAsync();
      await run;

      expect(mockTrack).toHaveBeenCalledWith('snapshot_create_failed', expect.objectContaining({
        confluence_error_class: 'BadRequestException',
        snapshot_recovery_outcome: outcome,
      }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('stamps macro_type on snapshot_backfill_skipped (#398)', async () => {
    mockCallRemote.mockRejectedValue(envelope(403, 'PermissionException', 'not permitted'));
    await maybeBackfillSnapshot({ hostPageId: 'page-macro-2', home: { id: 'page-macro-2', kind: 'page' }, ccId: '12345', diagram, isDisplayMode: true });
    const call = mockTrack.mock.calls.find((c) => c[0] === 'snapshot_backfill_skipped');
    expect(call![1]).toMatchObject({ macro_type: 'mermaid' });
  });

  it('records a rate-limited write (429) as a skip, not a failure (#1612)', async () => {
    mockRequestConfluence.mockResolvedValue({ ok: false, status: 429, text: async () => 'Too Many Requests' });
    await maybeBackfillSnapshot({ hostPageId: 'page-429', home: { id: 'page-429', kind: 'page' }, ccId: '12345', diagram, isDisplayMode: true });
    expect(mockTrack).toHaveBeenCalledWith('snapshot_backfill_skipped', expect.objectContaining({
      snapshot_skip_reason: 'rate_limited', snapshot_writer: 'user',
    }));
    expect(mockTrack.mock.calls.some((c) => c[0] === 'snapshot_create_failed')).toBe(false);
  });

  // `snapshot_backfill_skipped` is on the event budget's stop list, so a lookup
  // 429 goes out on an event that is sent. The other skips stay stopped.
  it('records a rate-limited lookup on attachment_upload_rate_limited', async () => {
    mockGetAttachmentsV2.mockRejectedValue(Object.assign(new Error('rate limited'), { status: 429 }));
    await maybeBackfillSnapshot({ hostPageId: 'page-429', home: { id: 'page-429', kind: 'page' }, ccId: '12345', diagram, isDisplayMode: true });
    expect(mockRequestConfluence).not.toHaveBeenCalled();
    expect(mockTrack.mock.calls.map((c) => c[0])).toEqual(['attachment_upload_rate_limited']);
    expect(mockTrack.mock.calls[0][1]).toMatchObject({
      attachment_name: 'zenuml-12345.json', http_status: 429, lookup_http_status: 429, snapshot_trigger: 'viewer_backfill',
    });
    expect(sampleRateFor('attachment_upload_rate_limited')).toBe(1);
    expect(sampleRateFor('snapshot_create_failed')).toBe(1);
  });

  it.each([410, 429, 503, undefined])('records the status of a failed same-name lookup on snapshot_create_failed (%s)', async (status) => {
    vi.useFakeTimers();
    try {
      mockGetAttachmentsV2.mockResolvedValueOnce([]).mockResolvedValueOnce([])
        .mockRejectedValue(Object.assign(new Error('lookup failed'), { status }));
      mockRequestConfluence.mockResolvedValue({
        ok: false, status: 400,
        text: async () => '{"statusCode":400,"message":"BadRequestException: Cannot add a new attachment with same file name"}',
      });
      const run = maybeBackfillSnapshot({ hostPageId: 'page-1', home: { id: 'page-1', kind: 'page' }, ccId: '12345', diagram, isDisplayMode: true });
      await vi.runAllTimersAsync();
      await run;
      const failed = mockTrack.mock.calls.find((c) => c[0] === 'snapshot_create_failed');
      expect(failed![1]).toMatchObject({ snapshot_recovery_outcome: 'lookup_failed' });
      expect(failed![1].lookup_http_status).toBe(status);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stamps macro_type on snapshot_created (#398)', async () => {
    mockCallRemote.mockResolvedValue({ ok: true, attachmentId: 'att-new-3', versionNumber: 1 });
    await maybeBackfillSnapshot({ hostPageId: 'page-macro-3', home: { id: 'page-macro-3', kind: 'page' }, ccId: '12345', diagram, isDisplayMode: true });
    const call = mockTrack.mock.calls.find((c) => c[0] === 'snapshot_created');
    expect(call).toBeDefined();
    expect(call![1]).toMatchObject({ macro_type: 'mermaid' });
  });
});

describe('snapshotToDiagram', () => {
  it('maps dsl to the per-type field and sets snapshot fallback markers', () => {
    const mermaid = snapshotToDiagram({
      version: 1,
      ccId: 'cc-m',
      diagramType: DiagramType.Mermaid,
      title: 'Flow',
      dsl: 'graph TD; A-->B',
      snapshotAt: '2026-07-01T00:00:00.000Z',
    });
    expect(mermaid).toMatchObject({
      diagramType: DiagramType.Mermaid,
      mermaidCode: 'graph TD; A-->B',
      title: 'Flow',
      id: 'cc-m',
      snapshotFallback: true,
      snapshotAt: '2026-07-01T00:00:00.000Z',
    });

    const sequence = snapshotToDiagram({
      version: 1,
      ccId: 'cc-s',
      diagramType: DiagramType.Sequence,
      dsl: 'A.method',
      snapshotAt: '2026-07-02T00:00:00.000Z',
    });
    expect(sequence).toMatchObject({
      diagramType: DiagramType.Sequence,
      code: 'A.method',
      id: 'cc-s',
      snapshotFallback: true,
    });

    const plantuml = snapshotToDiagram({
      version: 1,
      ccId: 'cc-p',
      diagramType: DiagramType.PlantUml,
      dsl: '@startuml\nA->B\n@enduml',
      snapshotAt: '2026-07-03T00:00:00.000Z',
    });
    expect(plantuml).toMatchObject({
      diagramType: DiagramType.PlantUml,
      plantUmlCode: '@startuml\nA->B\n@enduml',
      id: 'cc-p',
      snapshotFallback: true,
    });
  });

  it('returns DiagramType.Unknown for unsupported diagramType strings', () => {
    const restored = snapshotToDiagram({
      version: 1,
      ccId: 'cc-x',
      diagramType: 'graph',
      dsl: '<mxGraphModel/>',
      snapshotAt: '2026-07-01T00:00:00.000Z',
    });
    expect(restored.diagramType).toBe(DiagramType.Unknown);
    expect(restored.snapshotFallback).toBe(true);
    expect(restored.id).toBe('cc-x');
    expect((restored as any).code).toBeUndefined();
    expect((restored as any).graphXml).toBeUndefined();
  });
});

describe('snapshotSkipReason', () => {
  it('classifies 401/403 as no_write_permission (read-only viewer)', () => {
    expect(snapshotSkipReason(Object.assign(new Error('x'), { status: 403 }))).toBe('no_write_permission');
    expect(snapshotSkipReason(Object.assign(new Error('x'), { status: 401 }))).toBe('no_write_permission');
  });

  it('classifies 404 as page_not_published (unpublished draft)', () => {
    expect(snapshotSkipReason(Object.assign(new Error('x'), { status: 404 }))).toBe('page_not_published');
  });

  it('reads the status of a wrapped transport RemoteCallError from cause (#927)', () => {
    const wrapped = (status: number) => new Error('snapshot upload transport error', { cause: new RemoteCallError(status, '') });
    expect(snapshotSkipReason(wrapped(403))).toBe('no_write_permission');
    expect(snapshotSkipReason(wrapped(404))).toBe('page_not_published');
    expect(snapshotSkipReason(wrapped(500))).toBeUndefined();
  });

  it('does not parse a status out of the message text (#927)', () => {
    expect(snapshotSkipReason(new Error('snapshot upload HTTP 403: forbidden'))).toBeUndefined();
  });

  it('returns undefined for genuine failures (5xx / transport / no status)', () => {
    expect(snapshotSkipReason(Object.assign(new Error('x'), { status: 500 }))).toBeUndefined();
    expect(snapshotSkipReason(new Error('snapshot upload transport error: Failed to fetch'))).toBeUndefined();
    expect(snapshotSkipReason(new Error('something else'))).toBeUndefined();
    expect(snapshotSkipReason(undefined)).toBeUndefined();
  });
});
