import { saveToPlatform } from '@/model/ContentProvider/Persistence';
import { NULL_DIAGRAM, DiagramType } from '@/model/Diagram/Diagram';
import { vi, beforeEach, afterEach } from 'vitest';
import ApWrapper2 from '../ApWrapper2';
import { trackAnalyticsEvent, trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent';
import forgeGlobal from '@/model/globals/forgeGlobal';
import { syncCustomContent } from '@/services/CustomContent';
import { markPublishClicked, trackPublishCompleted, _resetPublishTimingForTesting } from '@/utils/analytics/publishTiming';

// Snapshot module is entirely mocked here — Task 3 only cares that the save
// flow WIRES to it correctly (called with the right args, on the right
// diagram types, and never lets a snapshot failure fail the save). The
// module's own build/upload correctness is covered by SnapshotAttachment.spec.ts.
const { mockBuildSnapshot, mockUploadSnapshot, mockSnapshotAttachmentName, mockSnapshotSkipReason, mockSnapshotFailureDetail } = vi.hoisted(() => ({
  mockBuildSnapshot: vi.fn(),
  mockUploadSnapshot: vi.fn(),
  mockSnapshotAttachmentName: vi.fn((ccId: string) => `zenuml-${ccId}.json`),
  // Faithful stand-in for the real classifier (the module is fully mocked here):
  // 401/403 -> no_write_permission, 404 -> page_not_published,
  // 429 -> rate_limited, else undefined.
  mockSnapshotSkipReason: vi.fn((e: any) => {
    const m = /HTTP (\d{3})/.exec(String(e?.message ?? e));
    const s = m ? Number(m[1]) : e?.status;
    if (s === 401 || s === 403) return 'no_write_permission';
    if (s === 404) return 'page_not_published';
    if (s === 429) return 'rate_limited';
    return undefined;
  }),
  // Faithful stand-in for the real extract-then-truncate helper (#398) — the
  // module is fully mocked here, so this must mirror snapshotFailureDetail's
  // observable behavior closely enough to exercise Persistence's wiring to it.
  mockSnapshotFailureDetail: vi.fn((e: any) => {
    const raw = String(e?.message ?? e);
    let detail = raw;
    const m = /"message"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(raw);
    if (m?.[1]) detail = m[1];
    const cls = /(?:^|[.\s])([A-Za-z]+Exception)\b/.exec(detail)?.[1];
    return {
      failure_reason: detail.substring(0, 200),
      ...(cls ? { confluence_error_class: cls } : {}),
    };
  }),
}));

vi.mock('@/model/SnapshotAttachment', async (importOriginal) => ({
  trackSnapshotSkip: (await importOriginal<typeof import('@/model/SnapshotAttachment')>()).trackSnapshotSkip,
  buildSnapshot: mockBuildSnapshot,
  uploadSnapshot: mockUploadSnapshot,
  snapshotAttachmentName: mockSnapshotAttachmentName,
  snapshotSkipReason: mockSnapshotSkipReason,
  snapshotFailureDetail: mockSnapshotFailureDetail,
  snapshotWriter: (p: { fallbackFromStatus?: number }) => (p.fallbackFromStatus === undefined ? 'user' : 'app'),
}));

const mockSave = vi.fn((_d?: any): any => ({ id: 'mocked_custom_content_id', version: { number: 3 } }));

//@ts-ignore
const mockApWrapper: ApWrapper2 = {
  getMacroData: async () => ({ uuid: 'uuid_from_macro_data' }),
  _getCurrentPageId: vi.fn(() => Promise.resolve('host-page-1')),
  createCustomContentV2: mockSave,
};

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
  trackBeforeCommit: vi.fn(),
}));

vi.mock('@/services/CustomContent', () => ({
  syncCustomContent: vi.fn(),
}));

vi.mock('@/services/MacroMetrics', () => ({
  default: {
    reportMacroMetrics: vi.fn(() => Promise.resolve()),
    getMacroMetrics: vi.fn(() => Promise.resolve()),
  },
}));

describe('Persistence — snapshot save-path wiring (Task 3)', () => {
  beforeEach(() => {
    mockSave.mockClear();
    mockBuildSnapshot.mockReset();
    mockUploadSnapshot.mockReset();
    mockSnapshotFailureDetail.mockClear();
    vi.mocked(trackAnalyticsEvent).mockClear();
    vi.mocked(trackBeforeCommit).mockClear();
    (forgeGlobal as any).forgeContext = undefined;
  });

  it('uploads a snapshot for a mermaid save using the saved id + version', async () => {
    const snapshot = { version: 1, ccId: 'mocked_custom_content_id', dsl: 'graph TD; A-->B', diagramType: DiagramType.Mermaid, snapshotAt: 'now' };
    mockBuildSnapshot.mockReturnValue(snapshot);
    mockUploadSnapshot.mockResolvedValue(undefined);

    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Mermaid, mermaidCode: 'graph TD; A-->B' }, mockApWrapper);

    expect(mockBuildSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ diagramType: DiagramType.Mermaid }),
      'mocked_custom_content_id',
      3,
    );
    expect(mockUploadSnapshot).toHaveBeenCalledWith('host-page-1', snapshot, expect.any(Object));
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('snapshot_created', expect.objectContaining({
      feature_area: 'macro',
      surface: 'editor',
      snapshot_trigger: 'save',
      custom_content_id: 'mocked_custom_content_id',
      attachment_name: 'zenuml-mocked_custom_content_id.json',
      snapshot_writer: 'user',
    }));
  });

  it('records that the app wrote the snapshot when the editor was denied', async () => {
    const snapshot = { version: 1, ccId: 'mocked_custom_content_id', dsl: 'graph TD; A-->B', diagramType: DiagramType.Mermaid, snapshotAt: 'now' };
    mockBuildSnapshot.mockReturnValue(snapshot);
    mockUploadSnapshot.mockImplementation(async (_page: string, _snap: unknown, progress: { fallbackFromStatus?: number }) => {
      progress.fallbackFromStatus = 403;
    });

    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Mermaid, mermaidCode: 'graph TD; A-->B' }, mockApWrapper);

    expect(trackAnalyticsEvent).toHaveBeenCalledWith('snapshot_created', expect.objectContaining({ snapshot_writer: 'app' }));
  });

  it('does NOT upload a snapshot for a graph save (buildSnapshot returns undefined — out of scope)', async () => {
    mockBuildSnapshot.mockReturnValue(undefined);

    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Graph, graphXml: '<x/>' }, mockApWrapper);

    expect(mockUploadSnapshot).not.toHaveBeenCalled();
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('snapshot_created', expect.anything());
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('snapshot_create_failed', expect.anything());
  });

  it('does NOT fail the save when uploadSnapshot throws — records snapshot_create_failed instead', async () => {
    const snapshot = { version: 1, ccId: 'mocked_custom_content_id', dsl: 'A.method()', diagramType: DiagramType.Sequence, snapshotAt: 'now' };
    mockBuildSnapshot.mockReturnValue(snapshot);
    mockUploadSnapshot.mockImplementation(async (_pageId, _snapshot, progress) => {
      progress.sameNameRecoveryOutcome = 'no_match';
      throw new Error('boom');
    });

    const result = await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.method()' }, mockApWrapper);

    expect(result).toBe('mocked_custom_content_id');
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('snapshot_create_failed', expect.objectContaining({
      feature_area: 'macro',
      surface: 'editor',
      snapshot_trigger: 'save',
      custom_content_id: 'mocked_custom_content_id',
      attachment_name: 'zenuml-mocked_custom_content_id.json',
      snapshot_recovery_outcome: 'no_match',
      failure_reason: expect.stringContaining('boom'),
    }));
    // The pre-existing save success analytics must still fire — a snapshot
    // failure must never suppress the real save's own telemetry.
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('macro_create_succeeded', expect.anything());
  });

  it('a 404 on save (unpublished draft page) records snapshot_backfill_skipped, NOT a failure', async () => {
    const snapshot = { version: 1, ccId: 'mocked_custom_content_id', dsl: 'A.method()', diagramType: DiagramType.Sequence, snapshotAt: 'now' };
    mockBuildSnapshot.mockReturnValue(snapshot);
    mockUploadSnapshot.mockRejectedValue(new Error('snapshot upload HTTP 404: {"message":"NotFoundException: No content"}'));

    const result = await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.method()' }, mockApWrapper);

    expect(result).toBe('mocked_custom_content_id');
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('snapshot_backfill_skipped', expect.objectContaining({
      surface: 'editor',
      snapshot_trigger: 'save',
      snapshot_skip_reason: 'page_not_published',
    }));
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('snapshot_create_failed', expect.anything());
  });

  it('a rate-limited lookup on save goes out on an event that is sent', async () => {
    mockBuildSnapshot.mockReturnValue({ version: 1, ccId: 'mocked_custom_content_id', dsl: 'A.method()', diagramType: DiagramType.Sequence, snapshotAt: 'now' });
    mockUploadSnapshot.mockImplementation(async (_pageId, _snapshot, progress) => {
      progress.lookupHttpStatus = 429;
      throw Object.assign(new Error('rate limited'), { status: 429 });
    });

    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.method()' }, mockApWrapper);

    expect(trackAnalyticsEvent).toHaveBeenCalledWith('attachment_upload_rate_limited', expect.objectContaining({
      snapshot_trigger: 'save', attachment_name: 'zenuml-mocked_custom_content_id.json', lookup_http_status: 429,
    }));
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('snapshot_backfill_skipped', expect.anything());
  });

  // #1130: the upload runs as the APP (functions/forge-upload-attachment.ts,
  // system token). Production failure_reason on save: "PermissionException:
  // User not permitted to create attachments for content". The app user has no
  // attachment permission on that page (page restriction or space setting), the
  // same condition the viewer backfill already records as no_write_permission.
  // It is a site setting, not a defect, so it is a skip, not a failure.
  it('a 403 on save (app has no attachment permission on the page) records snapshot_backfill_skipped, NOT a failure', async () => {
    const snapshot = { version: 1, ccId: 'mocked_custom_content_id', dsl: 'A.method()', diagramType: DiagramType.Sequence, snapshotAt: 'now' };
    mockBuildSnapshot.mockReturnValue(snapshot);
    mockUploadSnapshot.mockRejectedValue(new Error('snapshot upload HTTP 403: {"message":"PermissionException"}'));

    const result = await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.method()' }, mockApWrapper);

    expect(result).toBe('mocked_custom_content_id');
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('snapshot_backfill_skipped', expect.objectContaining({
      surface: 'editor',
      snapshot_trigger: 'save',
      snapshot_skip_reason: 'no_write_permission',
    }));
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('snapshot_create_failed', expect.anything());
  });

  // Codex review on #1508: a 401/403 status alone is not an attachment denial.
  // The backend also answers 401 when the Forge system token is missing and 403
  // when the user read check failed (even on an upstream 5xx). Neither carries a
  // Confluence PermissionException, and both must stay real failures.
  it.each([
    ['missing system token (401)', 'snapshot upload HTTP 401: missing x-forge-oauth-system header — not a valid app-token Forge request'],
    ['missing Forge context (401)', 'snapshot upload HTTP 401: missing forge context (apiBaseUrl)'],
    ['read check failed on an upstream 5xx (403)', 'snapshot upload HTTP 403: caller cannot access page 123 (read check 503)'],
  ])('a 401/403 without a Confluence PermissionException (%s) stays snapshot_create_failed', async (_case, message) => {
    const snapshot = { version: 1, ccId: 'mocked_custom_content_id', dsl: 'A.method()', diagramType: DiagramType.Sequence, snapshotAt: 'now' };
    mockBuildSnapshot.mockReturnValue(snapshot);
    mockUploadSnapshot.mockRejectedValue(new Error(message));

    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.method()' }, mockApWrapper);

    expect(trackAnalyticsEvent).toHaveBeenCalledWith('snapshot_create_failed', expect.objectContaining({
      surface: 'editor', snapshot_trigger: 'save',
    }));
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('snapshot_backfill_skipped', expect.anything());
  });

  it('a 5xx on save stays snapshot_create_failed', async () => {
    const snapshot = { version: 1, ccId: 'mocked_custom_content_id', dsl: 'A.method()', diagramType: DiagramType.Sequence, snapshotAt: 'now' };
    mockBuildSnapshot.mockReturnValue(snapshot);
    mockUploadSnapshot.mockRejectedValue(new Error('snapshot upload HTTP 503: <!doctype html>'));

    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.method()' }, mockApWrapper);

    expect(trackAnalyticsEvent).toHaveBeenCalledWith('snapshot_create_failed', expect.objectContaining({
      surface: 'editor', snapshot_trigger: 'save',
    }));
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('snapshot_backfill_skipped', expect.anything());
  });

  it('does NOT crash the save when the host page id is unavailable', async () => {
    const snapshot = { version: 1, ccId: 'mocked_custom_content_id', dsl: 'A.method()', diagramType: DiagramType.Sequence, snapshotAt: 'now' };
    mockBuildSnapshot.mockReturnValue(snapshot);
    const wrapperNoPageId = { ...mockApWrapper, _getCurrentPageId: vi.fn(() => Promise.reject(new Error('no page id'))) } as any;

    const result = await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.method()' }, wrapperNoPageId);

    expect(result).toBe('mocked_custom_content_id');
    expect(mockUploadSnapshot).not.toHaveBeenCalled();
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('snapshot_create_failed', expect.anything());
  });

  // #398 (remaining site): Persistence.ts:152 built `failure_reason` with its
  // own `String(e.message).substring(0, 200)` instead of routing through
  // snapshotFailureDetail — the same envelope-eats-the-budget defect
  // SnapshotAttachment.ts already fixed. These assert the save path now
  // extracts the Confluence exception class BEFORE truncating, for both the
  // failure event and the skip event.
  const envelope = (status: number, cls: string, msg: string) =>
    new Error(
      `snapshot upload HTTP ${status}: ` +
        JSON.stringify({
          statusCode: status,
          data: { authorized: true, valid: true, errors: [], successful: true },
          message: `com.atlassian.confluence.api.service.exceptions.api.${cls}: ${msg}`,
        }),
    );

  it('a 403 on save keeps the Confluence exception class instead of the raw envelope', async () => {
    const snapshot = { version: 1, ccId: 'mocked_custom_content_id', dsl: 'A.method()', diagramType: DiagramType.Sequence, snapshotAt: 'now' };
    mockBuildSnapshot.mockReturnValue(snapshot);
    mockUploadSnapshot.mockRejectedValue(
      envelope(403, 'PermissionException', 'User not permitted to update attachment'),
    );

    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.method()' }, mockApWrapper);

    expect(trackAnalyticsEvent).toHaveBeenCalledWith('snapshot_backfill_skipped', expect.objectContaining({
      surface: 'editor',
      snapshot_trigger: 'save',
      snapshot_skip_reason: 'no_write_permission',
      confluence_error_class: 'PermissionException',
      failure_reason: expect.stringContaining('User not permitted to update attachment'),
    }));
    const call = vi.mocked(trackAnalyticsEvent).mock.calls.find(([name]) => name === 'snapshot_backfill_skipped');
    expect(call?.[1].failure_reason).not.toContain('statusCode');
  });

  it('a 404 on save keeps the Confluence exception class on the skip event', async () => {
    const snapshot = { version: 1, ccId: 'mocked_custom_content_id', dsl: 'A.method()', diagramType: DiagramType.Sequence, snapshotAt: 'now' };
    mockBuildSnapshot.mockReturnValue(snapshot);
    mockUploadSnapshot.mockRejectedValue(
      envelope(404, 'NotFoundException', 'No content found with id 12345'),
    );

    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.method()' }, mockApWrapper);

    expect(trackAnalyticsEvent).toHaveBeenCalledWith('snapshot_backfill_skipped', expect.objectContaining({
      surface: 'editor',
      snapshot_trigger: 'save',
      snapshot_skip_reason: 'page_not_published',
      confluence_error_class: 'NotFoundException',
      failure_reason: expect.stringContaining('No content found with id 12345'),
    }));
  });
});

// Per-step publish timing: the snapshot upload and the awaited D1 mirror sync
// both sit between the save and the editor's redirect, so they are part of
// macro_publish_completed's publish_duration_ms. These assert Persistence
// reports how long each took, and reports nothing for a step that did not run.
describe('Persistence — per-step publish timing', () => {
  // A controllable clock: each stubbed step advances it by a known amount.
  let now = 0;
  let perfNow: ReturnType<typeof vi.spyOn>;
  const snapshot = { version: 1, ccId: 'mocked_custom_content_id', dsl: 'A.method()', diagramType: DiagramType.Sequence, snapshotAt: 'now' };
  const sequenceDiagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.method()' };

  const publishEvent = () => {
    trackPublishCompleted({ macro_type: 'sequence' });
    const call = vi.mocked(trackBeforeCommit).mock.calls.find(([name]) => name === 'macro_publish_completed');
    return call?.[1] as Record<string, unknown> | undefined;
  };

  beforeEach(() => {
    now = 1000;
    perfNow = vi.spyOn(performance, 'now').mockImplementation(() => now);
    _resetPublishTimingForTesting();
    mockSave.mockClear();
    mockBuildSnapshot.mockReset();
    mockUploadSnapshot.mockReset();
    vi.mocked(syncCustomContent).mockReset();
    vi.mocked(trackAnalyticsEvent).mockClear();
    vi.mocked(trackBeforeCommit).mockClear();
    (forgeGlobal as any).forgeContext = undefined;
  });

  afterEach(() => {
    perfNow.mockRestore();
  });

  it('reports how long the snapshot upload and the D1 mirror sync took', async () => {
    mockBuildSnapshot.mockReturnValue(snapshot);
    // The two overlap, so each one must be timed on its own: from its start to
    // its end, not from the end of the other.
    let finishSnapshot!: () => void;
    let finishMirror!: () => void;
    mockUploadSnapshot.mockReturnValue(new Promise<void>((resolve) => { finishSnapshot = resolve; }));
    vi.mocked(syncCustomContent).mockReturnValue(new Promise<void>((resolve) => { finishMirror = resolve; }));

    markPublishClicked();
    const saving = saveToPlatform(sequenceDiagram, mockApWrapper);
    await vi.waitFor(() => {
      expect(mockUploadSnapshot).toHaveBeenCalled();
      expect(syncCustomContent).toHaveBeenCalled();
    });
    now += 400;
    finishMirror();
    await new Promise((resolve) => setTimeout(resolve, 0));
    now += 2100;
    finishSnapshot();
    await saving;

    expect(publishEvent()).toMatchObject({ snapshot_ms: 2500, mirror_sync_ms: 400 });
  });

  it('omits snapshot_ms when no snapshot was taken, but still reports the mirror sync', async () => {
    mockBuildSnapshot.mockReturnValue(undefined);
    vi.mocked(syncCustomContent).mockImplementation(async () => { now += 400; });

    markPublishClicked();
    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Graph, graphXml: '<x/>' }, mockApWrapper);

    const props = publishEvent();
    expect(props).toMatchObject({ mirror_sync_ms: 400 });
    expect(props).not.toHaveProperty('snapshot_ms');
  });

  it('still reports snapshot_ms when the upload fails — a slow failure is exactly the signal wanted', async () => {
    mockBuildSnapshot.mockReturnValue(snapshot);
    mockUploadSnapshot.mockImplementation(async () => { now += 5000; throw new Error('boom'); });

    markPublishClicked();
    await saveToPlatform(sequenceDiagram, mockApWrapper);

    expect(publishEvent()).toMatchObject({ snapshot_ms: 5000 });
  });

  it('omits snapshot_ms when the upload was never reached (no host page id)', async () => {
    mockBuildSnapshot.mockReturnValue(snapshot);
    const wrapperNoPageId = { ...mockApWrapper, _getCurrentPageId: vi.fn(() => Promise.reject(new Error('no page id'))) } as any;

    markPublishClicked();
    await saveToPlatform(sequenceDiagram, wrapperNoPageId);

    expect(mockUploadSnapshot).not.toHaveBeenCalled();
    expect(publishEvent()).not.toHaveProperty('snapshot_ms');
  });

  it('records nothing and emits nothing for a save with no Publish click (autosave, viewer-side save)', async () => {
    mockBuildSnapshot.mockReturnValue(snapshot);
    mockUploadSnapshot.mockImplementation(async () => { now += 2500; });

    await saveToPlatform(sequenceDiagram, mockApWrapper);

    expect(trackBeforeCommit).not.toHaveBeenCalled();
    // ...and the next real publish does not inherit the autosave's timings.
    markPublishClicked();
    expect(publishEvent()).not.toHaveProperty('snapshot_ms');
  });
});

// Once Confluence holds the diagram, the three backup copies (source snapshot,
// D1 mirror, PNG image) need only the saved id and version, not each other.
describe('Persistence — backup copies run together after the save', () => {
  const snapshot = { version: 1, ccId: 'mocked_custom_content_id', dsl: 'A.method()', diagramType: DiagramType.Sequence, snapshotAt: 'now' };
  const sequenceDiagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.method()' };
  const pending = () => {
    let resolve!: () => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
  let snapshotUpload: ReturnType<typeof pending>;
  let mirror: ReturnType<typeof pending>;
  let image: ReturnType<typeof pending>;
  const backUpImage = vi.fn();

  beforeEach(() => {
    snapshotUpload = pending();
    mirror = pending();
    image = pending();
    mockSave.mockClear();
    mockBuildSnapshot.mockReset().mockReturnValue(snapshot);
    mockUploadSnapshot.mockReset().mockReturnValue(snapshotUpload.promise);
    vi.mocked(syncCustomContent).mockReset().mockReturnValue(mirror.promise);
    backUpImage.mockReset().mockReturnValue(image.promise);
    vi.mocked(trackAnalyticsEvent).mockClear();
    (forgeGlobal as any).forgeContext = undefined;
  });

  const allStarted = () => vi.waitFor(() => {
    expect(mockUploadSnapshot).toHaveBeenCalledTimes(1);
    expect(syncCustomContent).toHaveBeenCalledTimes(1);
    expect(backUpImage).toHaveBeenCalledTimes(1);
  });

  it('starts all three before any of them finishes, and returns when the last one is done', async () => {
    let returned = false;
    const saving = saveToPlatform(sequenceDiagram, mockApWrapper, undefined, backUpImage).then((id) => { returned = true; return id; });

    await allStarted();
    expect(backUpImage).toHaveBeenCalledWith('mocked_custom_content_id');

    for (const step of [image, mirror]) {
      step.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(returned).toBe(false);
    }
    snapshotUpload.resolve();

    await expect(saving).resolves.toBe('mocked_custom_content_id');
  });

  it('a failed snapshot upload leaves the other two running and the save successful', async () => {
    const saving = saveToPlatform(sequenceDiagram, mockApWrapper, undefined, backUpImage);
    await allStarted();

    let returned = false;
    void saving.then(() => { returned = true; });
    snapshotUpload.reject(new Error('boom'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(returned).toBe(false);
    mirror.resolve();
    image.resolve();

    await expect(saving).resolves.toBe('mocked_custom_content_id');
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('snapshot_create_failed', expect.anything());
  });

  it('starts no backup when the save itself fails', async () => {
    mockSave.mockRejectedValueOnce(new Error('save failed'));

    await expect(saveToPlatform(sequenceDiagram, mockApWrapper, undefined, backUpImage)).rejects.toThrow('save failed');

    expect(backUpImage).not.toHaveBeenCalled();
    expect(mockUploadSnapshot).not.toHaveBeenCalled();
    expect(syncCustomContent).not.toHaveBeenCalled();
  });
});
