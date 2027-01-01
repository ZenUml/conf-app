import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Use vi.hoisted to define mocks before they're used in vi.mock factories
const { mockTrackEvent, mockTrackAnalyticsEvent, mockApWrapper, mockGetContext, mockForgeRequest, mockCallRemote, mockRequestConfluence, mockRecordPublishStep } = vi.hoisted(() => {
  const mockTrackEvent = vi.fn();
  const mockTrackAnalyticsEvent = vi.fn();
  const mockRecordPublishStep = vi.fn();
  const mockApWrapper = {
    _getCurrentPageId: vi.fn(),
    getAttachmentsV2: vi.fn(),
    request: vi.fn()
  };
  const mockGetContext = vi.fn();
  const mockForgeRequest = vi.fn();
  const mockCallRemote = vi.fn();
  const mockRequestConfluence = vi.fn();

  return {
    mockTrackEvent,
    mockTrackAnalyticsEvent,
    mockApWrapper,
    mockGetContext,
    mockForgeRequest,
    mockCallRemote,
    mockRequestConfluence,
    mockRecordPublishStep
  };
});

// Mock the DOM->PNG capture (model/captureBlob), which replaced the direct
// htmlToImage.toBlob() call — see model/captureBlob.ts for why.
vi.mock('@/utils/toast', () => ({ toast: vi.fn() }));
const { mockLocalFirst } = vi.hoisted(() => ({ mockLocalFirst: { on: true } }));
vi.mock('@/apis/aiTitleFeatureFlag', () => ({ isLocalFirstSyncEnabled: async () => mockLocalFirst.on }));
vi.mock('@/model/captureBlob', () => ({
  captureBlob: vi.fn(),
  default: vi.fn()
}));

// Per-step publish timing: only the save-time PNG capture reports into it.
vi.mock('@/utils/analytics/publishTiming', () => ({
  recordPublishStep: (...args: any[]) => mockRecordPublishStep(...args)
}));

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: (...args: any[]) => mockTrackAnalyticsEvent(...args)
}));

// Mock md5
vi.mock('md5', () => ({
  default: vi.fn((str) => `hash-${str}`)
}));

// Mock window utils
vi.mock('@/utils/window.ts', () => ({
  trackEvent: (...args: any[]) => mockTrackEvent(...args)
}));

// Mock globals
vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: mockApWrapper
  }
}));

// Mock forgeGlobal
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: {
    isForge: true
  },
  getContext: (...args: any[]) => mockGetContext(...args)
}));

// Mock requestUtil
vi.mock('@/utils/requestUtil', () => ({
  forgeRequest: (...args: any[]) => mockForgeRequest(...args),
  callRemote: (...args: any[]) => mockCallRemote(...args)
}));

// Mock @forge/bridge
vi.mock('@forge/bridge', () => ({
  requestConfluence: (...args: any[]) => mockRequestConfluence(...args)
}));

// ADR-0010: the in-browser PlantUML engine needs a canvas-backed browser, so
// tests that opt into the local renderer get a canned SVG from it.
const { mockRenderPlantUmlLocally } = vi.hoisted(() => ({ mockRenderPlantUmlLocally: vi.fn() }));
vi.mock('@/utils/plantuml/engine', () => ({
  renderPlantUmlLocally: (...args: any[]) => mockRenderPlantUmlLocally(...args),
}));

const { mockResolveFlagged } = vi.hoisted(() => ({ mockResolveFlagged: vi.fn(async () => ({ draftKey: null, flagged: false, lookup: 'skipped' })) }));
vi.mock('@/model/sync/authorSync', () => ({ foundIdForCurrentMacro: async () => (await mockResolveFlagged())?.foundId }));

import { resetLegacyRestoredOnThisPage } from '@/utils/legacyBackupEligibility';
import { reportLegacyContentPropertyRestored, reportLegacyCustomContentByUuidRestored } from '@/utils/legacyContentPropertyTelemetry';
import createAttachmentIfContentChanged, { capturePng } from './Attachment';
import { maybeBackfillSnapshot } from './SnapshotAttachment';
import { DiagramType, NULL_DIAGRAM } from './Diagram/Diagram';
import { ForgeRequestError } from '@/utils/forgeRequestError';
import { _resetForTesting as resetRateLimitCooldown } from '@/utils/attachment/rateLimitCooldown';
import { _resetForTesting as resetDenialFlight } from '@/utils/attachment/permissionDenialFlight';

import { captureBlob } from '@/model/captureBlob';
import { rememberBackupHome, _resetForTesting as resetPageBackup } from '@/utils/pageBackup';
import { CaptureStageError } from '@/model/captureFailure';
import md5 from 'md5';
import forgeGlobal from '@/model/globals/forgeGlobal';
import { FakeLockManager, installFakeLocks, uninstallFakeLocks } from '../../tests/fakeLockManager';

describe('Attachment', () => {
  describe('Markdown preview capture', () => {
    it('rejects a preview that has not rendered the source being saved', async () => {
      document.body.innerHTML = '<div class="screen-capture-content"><div class="markdown-document" data-markdown-source-hash="hash-old"></div></div>';
      await expect(capturePng('markdown', 'new')).rejects.toThrow('still rendering');
      expect(captureBlob).not.toHaveBeenCalled();
    });

    it('captures the matching document', async () => {
      document.body.innerHTML = '<div class="screen-capture-content"><div class="markdown-document" data-markdown-source-hash="hash-new"></div></div>';
      const png = new Blob(['png'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(png);
      await expect(capturePng('markdown', 'new')).resolves.toBe(png);
    });

    it('rejects a capture when the document changes during conversion', async () => {
      document.body.innerHTML = '<div class="screen-capture-content"><div class="markdown-document" data-markdown-source-hash="hash-new"></div></div>';
      vi.mocked(captureBlob).mockImplementation(async () => {
        document.querySelector('.markdown-document')!.setAttribute('data-markdown-source-hash', '');
        return new Blob(['png'], { type: 'image/png' });
      });
      await expect(capturePng('markdown', 'new')).rejects.toThrow('changed during capture');
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    // clearAllMocks keeps implementations and queued Once values; the suite
    // runs in random order, so drop what an earlier test left on these.
    for (const fn of [
      mockRequestConfluence, mockForgeRequest, mockCallRemote, mockRenderPlantUmlLocally,
      mockApWrapper._getCurrentPageId, mockApWrapper.getAttachmentsV2, mockApWrapper.request,
      vi.mocked(captureBlob),
    ]) {
      fn.mockReset();
    }
    // Reset window state
    delete (window as any).createAttachmentInProgress;
    // A 429 test leaves a site cooldown behind; never let it defer later tests.
    localStorage.clear();
    resetRateLimitCooldown();
    resetDenialFlight();
    // The diagram was loaded from this page unless a test says otherwise.
    resetPageBackup();
    rememberBackupHome('test-uuid', { id: 'page-123', kind: 'page' });
    // Setup default mocks for Forge
    mockGetContext.mockResolvedValue({
      extension: { config: { customContentId: 'test-uuid' } }
    });
    // ZEN-1170 Defect 1: createAttachmentIfContentChanged now reads
    // forgeGlobal.forgeContext directly to gate on customContentId — set
    // it here so all existing happy-path tests proceed past the guard.
    (forgeGlobal as any).forgeContext = {
      extension: { config: { customContentId: 'test-uuid' } },
    };
    mockApWrapper._getCurrentPageId.mockResolvedValue('page-123');
    mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
    // resolvePageStatus (#392) reads the page's real status on the 404-skip
    // path — the extension context never carries it in production.
    mockApWrapper.request.mockResolvedValue({ status: 'draft' });
    // Setup DOM
    document.body.innerHTML = '';
  });

  afterEach(() => {
    (forgeGlobal as any).forgeContext = undefined;
    delete (window as any).createAttachmentInProgress;
  });

  describe('createAttachmentIfContentChanged for a diagram that lives on another page', () => {
    const requests = () => mockRequestConfluence.mock.calls.map(([url]) => String(url));
    let sourceState: unknown;
    beforeEach(() => {
      sourceState = { state: 'OPEN' };
      rememberBackupHome('test-uuid', { id: '200', kind: 'page' });
      vi.mocked(captureBlob).mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
      mockForgeRequest.mockResolvedValue({});
      mockRequestConfluence.mockImplementation(async (url: string, init?: { method?: string }) => (
        url.includes('/restriction-state') ? Response.json(sourceState)
          : url.includes('/ancestors') ? Response.json({ results: [], _links: {} })
            : /\/api\/v2\/pages\/(200|page-123)$/.test(url) && !init?.method ? Response.json({ spaceId: '7' })
              : Response.json({ results: [{ id: 'att-new' }] })));
    });
    const edit = () => { (forgeGlobal as any).forgeContext.extension.isEditing = true; };

    it('does nothing when somebody reads the page', async () => {
      await createAttachmentIfContentChanged('test content', 'sequence');
      expect(mockApWrapper.getAttachmentsV2).not.toHaveBeenCalled();
      expect(captureBlob).not.toHaveBeenCalled();
      expect(requests()).toEqual([]);
      expect(mockCallRemote).not.toHaveBeenCalled();
    });

    it('shares one publisher lookup and skips both backfills on a 429', async () => {
      const home = { id: '200', kind: 'page' } as const;
      rememberBackupHome('12345', home);
      (forgeGlobal as any).forgeContext = {
        accountId: 'publisher', extension: { config: { customContentId: '12345' } },
      };
      mockRequestConfluence.mockResolvedValueOnce(new Response(null, { status: 429 }));

      await Promise.all([
        maybeBackfillSnapshot({
          hostPageId: 'page-123', ccId: '12345', home, ccVersion: 1, isDisplayMode: true,
          diagram: { ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.step()' },
        }),
        createAttachmentIfContentChanged('A.step()', 'sequence'),
      ]);

      expect(requests()).toEqual(['/wiki/api/v2/pages/page-123']);
      expect(mockApWrapper.getAttachmentsV2).not.toHaveBeenCalled();
      expect(captureBlob).not.toHaveBeenCalled();
      expect(mockCallRemote).not.toHaveBeenCalled();
    });

    it('writes the image on first publication for the current version author', async () => {
      (forgeGlobal as any).forgeContext.accountId = 'publisher';
      mockRequestConfluence.mockResolvedValueOnce(Response.json({ version: { authorId: 'publisher' } }));
      await createAttachmentIfContentChanged('test content', 'sequence');
      expect(requests()).toContain('/wiki/rest/api/content/page-123/child/attachment');
    });

    it('writes the image when the current version author opens a blog post', async () => {
      (forgeGlobal as any).forgeContext.accountId = 'publisher';
      (forgeGlobal as any).forgeContext.extension.content = { id: 'page-123', type: 'blogpost' };
      const answered = mockRequestConfluence.getMockImplementation()!;
      mockRequestConfluence.mockImplementation(async (url: string, init?: { method?: string }) => {
        if (url === '/wiki/api/v2/pages/page-123') return new Response('{}', { status: 404 });
        if (url === '/wiki/api/v2/blogposts/page-123') return Response.json({ spaceId: '7', version: { authorId: 'publisher' } });
        return answered(url, init);
      });
      await createAttachmentIfContentChanged('test content', 'sequence');
      expect(requests()).toContain('/wiki/rest/api/content/page-123/child/attachment');
    });

    it('writes the image from the preview inside the page editor', async () => {
      edit();
      await createAttachmentIfContentChanged('test content', 'sequence');
      expect(requests()).toContain('/wiki/rest/api/content/page-123/child/attachment');
    });

    it.each([
      ['limits who can view it', { state: 'VIEW_RESTRICTED' }],
      ['gives no usable answer', {}],
    ])('does not capture or write when its page %s', async (_name, state) => {
      edit();
      sourceState = state;
      await createAttachmentIfContentChanged('test content', 'sequence');
      expect(captureBlob).not.toHaveBeenCalled();
      expect(requests().some((url) => url.includes('/child/attachment'))).toBe(false);
      expect(mockCallRemote).not.toHaveBeenCalled();
    });

    it('does not check the other page when the image is current', async () => {
      edit();
      mockApWrapper.getAttachmentsV2.mockResolvedValue([{ id: 'a', version: { number: 1 }, comment: 'hash-test content|sequence|itxt:v1' }]);
      await createAttachmentIfContentChanged('test content', 'sequence');
      expect(requests()).toEqual([]);
    });

    it('keeps writing for a reader when the diagram is on this page, with no extra check', async () => {
      rememberBackupHome('test-uuid', { id: 'page-123', kind: 'page' });
      await createAttachmentIfContentChanged('test content', 'sequence');
      expect(requests()).toContain('/wiki/rest/api/content/page-123/child/attachment');
      expect(requests().some((url) => /restriction-state|ancestors|custom-content/.test(url))).toBe(false);
    });
  });

  describe('createAttachmentIfContentChanged', () => {
    beforeEach(() => { mockLocalFirst.on = true; });

    it('Mermaid backup captures the diagram without the editor zoom toolbar', async () => {
      document.body.innerHTML = `
        <div class="screen-capture-content"><div class="diagram-viewport">
          <div class="diagram-viewport-content mermaid-diagram"><svg></svg></div>
          <div class="diagram-viewport-toolbar"><button>Zoom in</button></div>
        </div></div>`;
      vi.mocked(captureBlob).mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
      await capturePng('mermaid', 'graph LR; A-->B', 'editor');
      const [node] = vi.mocked(captureBlob).mock.calls[0];
      expect(node.querySelector('svg')).toBeTruthy();
      expect(node.querySelector('.diagram-viewport-toolbar')).toBeNull();
    });

    it.each(['hash-current|mermaid|itxt:v1', 'hash-newer|mermaid|itxt:v1'])(
      'Mermaid backup leaves an editor upload that completed during viewer capture intact (%s)',
      async (comment) => {
        const old = { id: 'att303', version: { number: 1 }, comment: 'old' };
        mockApWrapper.getAttachmentsV2.mockResolvedValue([old]);
        vi.mocked(captureBlob).mockImplementation(async () => {
          mockApWrapper.getAttachmentsV2.mockResolvedValue([{ ...old, version: { number: 2 }, comment }]);
          return new Blob(['png'], { type: 'image/png' });
        });
        mockRequestConfluence.mockImplementation(async () => Response.json({ results: [] }));
        await createAttachmentIfContentChanged('current', 'mermaid');
        expect(captureBlob).toHaveBeenCalledOnce();
        expect(mockRequestConfluence.mock.calls.filter(([url]) => url.endsWith('/att303/data'))).toHaveLength(0);
      },
    );

    it('Mermaid backup yields when another writer claims the PNG after the last attachment read', async () => {
      const old = { id: 'att303', version: { number: 1 }, comment: 'old' };
      mockApWrapper.getAttachmentsV2.mockResolvedValue([old]);
      vi.mocked(captureBlob).mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
      let claimed = false;
      mockRequestConfluence.mockImplementation(async (url: string) => {
        if (url.includes('/properties') && mockApWrapper.getAttachmentsV2.mock.calls.length === 2) {
          claimed = true;
          return Response.json({ results: [{ id: '404', version: { number: 1 }, value: {
            schemaVersion: 1, pageId: 'page-123', customContentId: 'test-uuid', state: 'generating',
            attemptId: 'another-writer', startedAt: Date.now(), updatedAt: Date.now(),
          } }] });
        }
        return Response.json({ results: [] });
      });
      await createAttachmentIfContentChanged('current', 'mermaid');
      expect(claimed).toBe(true);
      expect(mockRequestConfluence.mock.calls.some(([url]) => url.endsWith('/att303/data'))).toBe(false);
    });

    // Flag OFF = release 2 (division decision 2026-12-05): a failed backup
    // capture says so once, and is not retried in the background.
    it('flag OFF: shows the backup toast and does not retry the capture', async () => {
      mockLocalFirst.on = false;
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { toast } = await import('@/utils/toast');
        vi.mocked(toast).mockClear();
        vi.mocked(captureBlob).mockResolvedValue(null as any);
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        const done = createAttachmentIfContentChanged('test content').catch(() => undefined);
        await vi.advanceTimersByTimeAsync(31_000);
        await done;
        expect(toast).toHaveBeenCalledWith({ message: 'Diagram backup could not be saved — try re-saving.', duration: 4000 });
        expect(captureBlob).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    // ADR-0013 batch 1 (G4, B7): a background write never interrupts anyone
    // (P1, P4): no backup toast. A failed capture is retried in the
    // background once before giving up.
    it('retries a failed PNG capture in the background and never shows a toast', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { toast } = await import('@/utils/toast');
        const mockBlob = new Blob(['test'], { type: 'image/png' });
        vi.mocked(captureBlob).mockResolvedValueOnce(null as any).mockResolvedValue(mockBlob);
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        mockRequestConfluence.mockResolvedValue({
          ok: true,
          status: 200,
          text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'attachment-123' }] })),
        });
        mockForgeRequest.mockResolvedValue({});
        const done = createAttachmentIfContentChanged('test content');
        await done;
        await vi.advanceTimersByTimeAsync(31_000);
        await done;
        await vi.waitFor(() => expect(mockTrackEvent).toHaveBeenCalledWith('created', 'attachment_upload_succeeded', 'export', expect.anything()));
        expect(captureBlob).toHaveBeenCalledTimes(2);
        expect(toast).not.toHaveBeenCalled();
        expect(mockTrackEvent).toHaveBeenCalledWith('created', 'attachment_upload_succeeded', 'export', expect.anything());
      } finally {
        vi.useRealTimers();
      }
    });

    it('gives up quietly (no toast) when the retry also fails', async () => {
      const { toast } = await import('@/utils/toast');
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        vi.mocked(captureBlob).mockResolvedValue(null as any);
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        const done = createAttachmentIfContentChanged('test content').catch(() => undefined);
        await vi.advanceTimersByTimeAsync(31_000);
        await done;
        expect(toast).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('should create new attachment when none exists', async () => {
      const mockBlob = new Blob(['test'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(mockBlob);

      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'attachment-123' }] }))
      });
      mockForgeRequest.mockResolvedValue({});

      await createAttachmentIfContentChanged('test content');

      expect(mockApWrapper._getCurrentPageId).toHaveBeenCalled();
      expect(mockApWrapper.getAttachmentsV2).toHaveBeenCalled();
      expect(md5).toHaveBeenCalledWith('test content');
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'version:1',
        'upload_attachment',
        'export',
        expect.objectContaining({
          custom_content_id: 'test-uuid',
          page_id: 'page-123',
          attachment_name: 'zenuml-test-uuid.png',
          content_hash: expect.stringContaining('hash-'),
        }),
      );
      // New attachment → 'created' success event with version 1
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'created',
        'attachment_upload_succeeded',
        'export',
        expect.objectContaining({
          custom_content_id: 'test-uuid',
          page_id: 'page-123',
          attachment_name: 'zenuml-test-uuid.png',
          version_number: 1,
          attachment_id: 'attachment-123',
        }),
      );
    });

    it('should update existing attachment when content hash changes', async () => {
      const mockBlob = new Blob(['test'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(mockBlob);
      
      const existingAttachment = {
        id: 'attachment-123',
        version: { number: 2 },
        comment: 'hash-old-content'
      };
      // tryGetAttachment is called twice: once in createAttachmentIfContentChanged, once in uploadNewVersionOfAttachment
      mockApWrapper.getAttachmentsV2
        .mockResolvedValueOnce([existingAttachment]) // tryGetAttachment in createAttachmentIfContentChanged
        .mockResolvedValueOnce([existingAttachment]) // tryGetAttachment in uploadNewVersionOfAttachment
        .mockResolvedValueOnce([]); // getAttachmentsV2 in uploadAttachment2
      
      mockRequestConfluence.mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue('success')
      });
      mockForgeRequest.mockResolvedValue({});

      await createAttachmentIfContentChanged('new content'); // md5('new content') !== 'hash-old-content'

      expect(md5).toHaveBeenCalledWith('new content');
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'version:3',
        'upload_attachment',
        'export',
        expect.objectContaining({
          custom_content_id: 'test-uuid',
          page_id: 'page-123',
          attachment_name: 'zenuml-test-uuid.png',
        }),
      );
      // Existing attachment + content changed → 'updated' success event with bumped version
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'updated',
        'attachment_upload_succeeded',
        'export',
        expect.objectContaining({
          custom_content_id: 'test-uuid',
          page_id: 'page-123',
          version_number: 3,
          attachment_id: 'attachment-123',
        }),
      );
      expect(mockForgeRequest).toHaveBeenCalled(); // updateAttachmentProperties
    });

    it('should NOT emit attachment_upload_succeeded when the upload throws', async () => {
      // Regression guard: success must fire only after updateAttachmentProperties
      // resolves, so a thrown upload doesn't pollute the success denominator.
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const mockBlob = new Blob(['test'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(mockBlob);

      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      // Force the upload POST to throw via the multipart path
      mockRequestConfluence.mockRejectedValue(new Error('network down'));

      await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow('network down');

      // _failed fires, _succeeded does NOT
      const succeededCalls = mockTrackEvent.mock.calls.filter(
        (c: unknown[]) => c[1] === 'attachment_upload_succeeded'
      );
      expect(succeededCalls).toHaveLength(0);
      const failedCalls = mockTrackEvent.mock.calls.filter(
        (c: unknown[]) => c[1] === 'attachment_upload_failed'
      );
      expect(failedCalls.length).toBeGreaterThan(0);

      consoleErrorSpy.mockRestore();
    });

    it('should skip upload when content hash matches existing attachment', async () => {
      const existingAttachment = {
        id: 'attachment-123',
        version: { number: 2 },
        comment: md5('test content')
      };
      // tryGetAttachment calls getAttachmentsV2 with the pageId and filename
      // It's called once in createAttachmentIfContentChanged
      // Make sure to reset the mock to avoid interference from previous tests
      mockApWrapper.getAttachmentsV2.mockReset();
      mockApWrapper.getAttachmentsV2.mockResolvedValue([existingAttachment]);

      await createAttachmentIfContentChanged('test content'); // md5('test content') === existingAttachment.comment

      // Should not make any upload requests since hash matches
      expect(mockRequestConfluence).not.toHaveBeenCalled();
      expect(mockForgeRequest).not.toHaveBeenCalled();
      // Should not call toPng either
      expect(captureBlob).not.toHaveBeenCalled();
      expect(mockTrackEvent).not.toHaveBeenCalledWith(
        expect.any(String),
        'attachment_upload_skipped',
        expect.any(String),
        expect.anything(),
      );
    });

    it('should prevent concurrent execution', async () => {
      const mockBlob = new Blob(['test'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(mockBlob);
      
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'attachment-123' }] }))
      });
      mockForgeRequest.mockResolvedValue({});

      // Set flag to simulate concurrent execution
      (window as any).createAttachmentInProgress = true;

      await createAttachmentIfContentChanged('test content');

      // Concurrency guard short-circuits the upload itself.
      expect(mockRequestConfluence).not.toHaveBeenCalled();
      expect(mockForgeRequest).not.toHaveBeenCalled();
      expect(mockTrackEvent).not.toHaveBeenCalledWith(
        expect.any(String),
        'attachment_upload_skipped',
        expect.any(String),
        expect.anything(),
      );
    });

    it('should handle errors gracefully', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      // buildUploadContext swallows _getCurrentPageId errors (so context is
      // best-effort), so to exercise the catch path we make the attachment
      // lookup throw instead.
      mockApWrapper.getAttachmentsV2.mockRejectedValue(new Error('API error'));

      // The function still throws so existing callers see the failure.
      await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow('API error');
      // The flag should still be reset in the finally block
      expect((window as any).createAttachmentInProgress).toBe(false);
      // attachment_upload_failed event fires with join-key context.
      expect(mockTrackEvent).toHaveBeenCalledWith(
        expect.any(String),
        'attachment_upload_failed',
        'export',
        expect.objectContaining({
          custom_content_id: 'test-uuid',
          error_message: 'API error',
        }),
      );

      consoleErrorSpy.mockRestore();
    });

    describe('Confluence rate limit (429)', () => {
      const html429 = (retryAfter?: string) => new ForgeRequestError({
        status: 429,
        method: 'GET',
        url: '/wiki/api/v2/pages/123456/attachments?filename=zenuml-x.png',
        contentType: 'text/html;charset=utf-8',
        body: '<!doctype html><html><head><title>HTTP Status 429 – Too Many Requests</title></head></html>',
        retryAfter,
      });
      const analyticsCalls = (name: string) => mockTrackAnalyticsEvent.mock.calls.filter(c => c[0] === name);

      it('defers instead of failing, and records the cooldown from Retry-After', async () => {
        mockApWrapper.getAttachmentsV2.mockRejectedValue(html429('120'));

        await expect(createAttachmentIfContentChanged('test content')).resolves.toBeUndefined();

        expect(mockTrackEvent).not.toHaveBeenCalledWith(
          expect.any(String), 'attachment_upload_failed', expect.any(String), expect.anything(),
        );
        expect(analyticsCalls('attachment_upload_rate_limited')).toEqual([[
          'attachment_upload_rate_limited',
          expect.objectContaining({
            surface: 'viewer',
            http_status: 429,
            failed_request: 'GET /wiki/api/v2/pages/{id}/attachments',
            retry_after_source: 'header',
            retry_after_s: 120,
            cooldown_ms: 120_000,
          }),
        ]]);
        expect((window as any).createAttachmentInProgress).toBe(false);
      });

      it('uses the default cooldown when there is no Retry-After header', async () => {
        mockApWrapper.getAttachmentsV2.mockRejectedValue(html429());

        await createAttachmentIfContentChanged('test content');

        const [, props] = analyticsCalls('attachment_upload_rate_limited')[0];
        expect(props).toMatchObject({ retry_after_source: 'default', cooldown_ms: 5 * 60 * 1000 });
        expect(props).not.toHaveProperty('retry_after_s');
      });

      it('skips the next view-time backfill without any request while the cooldown runs', async () => {
        mockApWrapper.getAttachmentsV2.mockRejectedValueOnce(html429());
        await createAttachmentIfContentChanged('test content');
        mockApWrapper.getAttachmentsV2.mockClear();

        await createAttachmentIfContentChanged('other content');

        expect(mockApWrapper.getAttachmentsV2).not.toHaveBeenCalled();
        expect(mockRequestConfluence).not.toHaveBeenCalled();
        expect(analyticsCalls('attachment_upload_deferred')).toEqual([[
          'attachment_upload_deferred',
          expect.objectContaining({ surface: 'viewer', cooldown_remaining_ms: expect.any(Number) }),
        ]]);
        expect(analyticsCalls('attachment_upload_deferred')[0][1].cooldown_remaining_ms).toBeGreaterThan(0);
      });

      it('retries once the cooldown has passed', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
          mockApWrapper.getAttachmentsV2.mockRejectedValueOnce(html429('60'));
          await createAttachmentIfContentChanged('test content');
          vi.setSystemTime(Date.now() + 61_000);
          mockApWrapper.getAttachmentsV2.mockClear();

          await createAttachmentIfContentChanged('test content').catch(() => {});

          expect(mockApWrapper.getAttachmentsV2).toHaveBeenCalledTimes(1);
          expect(analyticsCalls('attachment_upload_deferred')).toHaveLength(0);
        } finally {
          vi.useRealTimers();
        }
      });

      it('still attempts a save-time write during the cooldown', async () => {
        mockApWrapper.getAttachmentsV2.mockRejectedValueOnce(html429());
        await createAttachmentIfContentChanged('test content');
        mockApWrapper.getAttachmentsV2.mockClear();
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
        mockCallRemote.mockResolvedValue({ ok: true, queued: true });

        await createAttachmentIfContentChanged('test content', undefined, { customContentId: 'test-uuid', fromSave: true });

        expect(mockApWrapper.getAttachmentsV2).toHaveBeenCalledTimes(1);
        expect(analyticsCalls('attachment_upload_deferred')).toHaveLength(0);
      });

      it('treats a 429 on the data POST the same way', async () => {
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        mockRequestConfluence.mockResolvedValue({
          ok: false,
          status: 429,
          text: vi.fn().mockResolvedValue('Too Many Requests'),
        });

        await expect(createAttachmentIfContentChanged('test content')).resolves.toBeUndefined();

        expect(mockCallRemote).not.toHaveBeenCalledWith('/forge-upload-attachment', expect.anything(), expect.anything());
        expect(analyticsCalls('attachment_upload_rate_limited')[0][1]).toMatchObject({
          failed_request: 'POST attachment data',
          retry_after_source: 'default',
        });
        expect(mockTrackEvent).not.toHaveBeenCalledWith(
          expect.any(String), 'attachment_upload_failed', expect.any(String), expect.anything(),
        );
      });
    });

    // getAttachmentsV2 answers a JSON error body as "no attachments" unless it
    // is asked to throw; an HTML error page throws either way.
    describe('existence lookup errors', () => {
      const lookupError = (status: number, nonJson: boolean) => new ForgeRequestError({
        status,
        method: 'GET',
        url: '/wiki/api/v2/pages/123456/attachments?filename=zenuml-test-uuid.png',
        contentType: nonJson ? 'text/html' : 'application/json',
        body: nonJson ? '<!doctype html><html></html>' : '{"errors":[]}',
        nonJson,
      });
      const lookupAnswers = (status: number, nonJson = false) => mockApWrapper.getAttachmentsV2.mockImplementation(
        async (_pageId: string, _query: unknown, options?: { throwOnHttpError?: boolean }) => {
          if (!nonJson && !options?.throwOnHttpError) return [];
          throw lookupError(status, nonJson);
        });
      // What Confluence answers once the name is taken: any write sent after a
      // failed lookup shows up in these mocks.
      beforeEach(() => {
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
        mockRequestConfluence.mockResolvedValue({
          ok: true, status: 200,
          text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-new' }] })),
        });
        mockForgeRequest.mockResolvedValue({});
        mockCallRemote.mockResolvedValue({ ok: true, queued: true });
      });

      it.each([
        ['JSON', 'view', false], ['JSON', 'save', false],
        ['HTML', 'view', true], ['HTML', 'save', true],
      ])('writes nothing when the lookup is rate-limited (%s body, %s)', async (_body, when, nonJson) => {
        lookupAnswers(429, nonJson);

        await createAttachmentIfContentChanged('test content', 'mermaid',
          when === 'save' ? { customContentId: 'test-uuid', fromSave: true } : undefined);

        expect(captureBlob).not.toHaveBeenCalled();
        expect(mockRequestConfluence).not.toHaveBeenCalled();
        expect(mockForgeRequest).not.toHaveBeenCalled();
        expect(mockCallRemote).not.toHaveBeenCalled();
        expect(mockTrackAnalyticsEvent).toHaveBeenCalledWith('attachment_upload_rate_limited', expect.objectContaining({
          http_status: 429, failed_request: 'GET /wiki/api/v2/pages/{id}/attachments',
        }));
      });

      it('writes no new version when the Mermaid re-read after capture is rate-limited', async () => {
        lookupAnswers(429);
        mockApWrapper.getAttachmentsV2.mockResolvedValueOnce([{ id: 'att303', version: { number: 1 }, comment: 'old' }]);
        mockRequestConfluence.mockImplementation(async () => Response.json({ results: [] }));

        await createAttachmentIfContentChanged('current', 'mermaid');

        expect(mockRequestConfluence.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET')).toEqual([]);
        expect(mockCallRemote).not.toHaveBeenCalled();
      });

      it('still creates after a JSON 404 lookup, as before', async () => {
        lookupAnswers(404);

        await createAttachmentIfContentChanged('test content');

        expect(mockRequestConfluence).toHaveBeenCalledWith(
          '/wiki/rest/api/content/page-123/child/attachment', expect.objectContaining({ method: 'POST' }));
      });

      it('creates the backup when the lookup finds none', async () => {
        await createAttachmentIfContentChanged('test content');

        expect(mockRequestConfluence).toHaveBeenCalledWith(
          '/wiki/rest/api/content/page-123/child/attachment', expect.objectContaining({ method: 'POST' }));
      });

      it('writes a new version when the lookup finds an older backup', async () => {
        mockApWrapper.getAttachmentsV2.mockResolvedValue([{ id: 'att-1', version: { number: 1 }, comment: 'old' }]);

        await createAttachmentIfContentChanged('test content');

        expect(mockRequestConfluence).toHaveBeenCalledWith(
          '/wiki/rest/api/content/page-123/child/attachment/att-1/data', expect.objectContaining({ method: 'POST' }));
      });
    });

    it('records the status and failing call when the attachments GET gets an HTML page', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      mockApWrapper.getAttachmentsV2.mockRejectedValue(new ForgeRequestError({
        status: 502,
        method: 'GET',
        url: '/wiki/api/v2/pages/123456/attachments?filename=zenuml-x.png',
        contentType: 'text/html; charset=UTF-8',
        body: '<!doctype html><html><head><title>Bad Gateway</title></head><body>…</body></html>',
      }));

      await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(ForgeRequestError);

      expect(mockTrackEvent).toHaveBeenCalledWith(
        'non_json_http_502',
        'attachment_upload_failed',
        'export',
        expect.objectContaining({
          error_name: 'ForgeRequestError',
          http_status: 502,
          failed_request: 'GET /wiki/api/v2/pages/{id}/attachments',
          response_content_type: 'text/html; charset=UTF-8',
          response_title: 'Bad Gateway',
        }),
      );
    });

    it('keeps a non-JSON 404 on the properties PUT a failure, not an unpublished-parent skip', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'attachment-123' }] }))
      });
      mockForgeRequest.mockRejectedValue(new ForgeRequestError({
        status: 404,
        method: 'PUT',
        url: '/wiki/rest/api/content/123456/child/attachment/att789/properties',
        contentType: 'text/html',
        body: '<!doctype html><html><body>not here</body></html>',
      }));

      await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(ForgeRequestError);

      expect(mockTrackEvent).not.toHaveBeenCalledWith(
        expect.any(String), 'attachment_upload_skipped', expect.any(String), expect.anything(),
      );
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'non_json_http_404',
        'attachment_upload_failed',
        'export',
        expect.objectContaining({
          http_status: 404,
          failed_request: expect.stringMatching(/^PUT /),
          response_content_type: 'text/html',
          response_title: 'none',
        }),
      );
    });

    describe('properties PUT HTTP status (#801)', () => {
      // The real forgeRequest answers a JSON 4xx/5xx with the parsed body unless
      // the caller opts in; model both behaviours so the spec fails when the
      // properties PUT does not opt in.
      const putFails = (status: number) => {
        const body = JSON.stringify({ statusCode: status, message: `com.atlassian.confluence.api.service.exceptions.PermissionException: put ${status}` });
        mockForgeRequest.mockImplementation(async (url: string, method: string, _data: unknown, opts?: { throwOnHttpError?: boolean }) => {
          if (opts?.throwOnHttpError) {
            throw new ForgeRequestError({ status, method, url, contentType: 'application/json', body, nonJson: false });
          }
          return JSON.parse(body);
        });
      };
      const arrange = () => {
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        mockRequestConfluence.mockResolvedValue({
          ok: true,
          status: 200,
          text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'attachment-123' }] })),
        });
      };

      it('fails a JSON 403 on the properties PUT without rerunning the write as the app', async () => {
        // The user's POST already created (or versioned) the attachment, so an app
        // fallback would POST the same name again (create: rejected by v1; update:
        // an extra version whose PUT then conflicts). Only the PUT was denied.
        vi.spyOn(console, 'error').mockImplementation(() => {});
        arrange();
        putFails(403);

        await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(ForgeRequestError);

        expect(mockCallRemote).not.toHaveBeenCalled();
        expect(mockTrackEvent).not.toHaveBeenCalledWith(
          expect.any(String), 'attachment_upload_app_fallback_started', expect.any(String), expect.anything(),
        );
        expect(mockTrackEvent).not.toHaveBeenCalledWith(
          expect.any(String), 'attachment_upload_succeeded', expect.any(String), expect.anything(),
        );
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'http_403', 'attachment_upload_failed', 'export',
          expect.objectContaining({ http_status: 403, via_app_fallback: false, failed_request: expect.stringMatching(/^PUT /) }),
        );
      });

      it('fails a JSON 500 on the properties PUT with http_status 500, never as success', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        arrange();
        putFails(500);

        await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(ForgeRequestError);

        expect(mockCallRemote).not.toHaveBeenCalled();
        expect(mockTrackEvent).not.toHaveBeenCalledWith(
          expect.any(String), 'attachment_upload_succeeded', expect.any(String), expect.anything(),
        );
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'http_500', 'attachment_upload_failed', 'export',
          expect.objectContaining({ http_status: 500, failed_request: expect.stringMatching(/^PUT /) }),
        );
        // A JSON-status error is not a non-JSON response: a dashboard reading
        // "response_content_type is set" as "non-JSON" must not pick it up.
        const props = mockTrackEvent.mock.calls.find((c) => c[1] === 'attachment_upload_failed')![3] as Record<string, unknown>;
        expect(props).not.toHaveProperty('response_content_type');
        expect(props).not.toHaveProperty('response_title');
      });

      it('treats a 200-wrapped {"statusCode":403} body on the properties PUT as a failure, not a fallback', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        arrange();
        mockForgeRequest.mockResolvedValue({ statusCode: 403, data: { authorized: true } });

        await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow();

        expect(mockCallRemote).not.toHaveBeenCalled();
        expect(mockTrackEvent).not.toHaveBeenCalledWith(
          expect.any(String), 'attachment_upload_app_fallback_started', expect.any(String), expect.anything(),
        );
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'http_403', 'attachment_upload_failed', 'export',
          expect.objectContaining({ http_status: 403, via_app_fallback: false }),
        );
      });

      it('keeps non_json_http_403 and the response_* properties for an HTML 403 on the properties PUT, without a fallback', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        arrange();
        mockForgeRequest.mockRejectedValue(new ForgeRequestError({
          status: 403, method: 'PUT', url: '/wiki/rest/api/content/page-123/child/attachment/attachment-123',
          contentType: 'text/html', body: '<html><title>Forbidden</title></html>',
        }));

        await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(ForgeRequestError);

        expect(mockCallRemote).not.toHaveBeenCalled();
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'non_json_http_403', 'attachment_upload_failed', 'export',
          expect.objectContaining({
            http_status: 403,
            failed_request: expect.stringMatching(/^PUT /),
            response_content_type: 'text/html',
            response_title: 'Forbidden',
          }),
        );
      });

      it('leaves a successful properties PUT unchanged and opts it in to HTTP-status errors', async () => {
        arrange();
        mockForgeRequest.mockResolvedValue({ id: 'attachment-123' });

        await expect(createAttachmentIfContentChanged('test content')).resolves.toBeUndefined();

        expect(mockForgeRequest).toHaveBeenCalledWith(
          expect.stringContaining('/attachment-123'), 'PUT', expect.anything(), { throwOnHttpError: true },
        );
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'created', 'attachment_upload_succeeded', 'export',
          expect.objectContaining({ via_app_fallback: false }),
        );
        expect(mockCallRemote).not.toHaveBeenCalled();
      });
    });

    // A viewer with no session token gets 401, not 403, on the user POST; the
    // app rerun covers both (#166).
    it('reruns a 401 user POST as the app', async () => {
      vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({ ok: false, status: 401, text: vi.fn().mockResolvedValue('Unauthorized') });
      mockCallRemote.mockResolvedValue({ ok: true, attachmentId: 'rescued-401', versionNumber: 1 });

      await expect(createAttachmentIfContentChanged('test content', 'sequence')).resolves.toBeUndefined();

      expect(mockCallRemote).toHaveBeenCalledWith('/forge-upload-attachment', 'POST', expect.objectContaining({ pageId: 'page-123' }));
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'created', 'attachment_upload_succeeded', 'export',
        expect.objectContaining({ attachment_id: 'rescued-401', via_app_fallback: true }),
      );
    });

    it('should recover a viewer-only 403 via the app fallback (issue #166)', async () => {
      // The headline scenario: the viewing user lacks attachment-write
      // permission so the direct upload 403s. The frontend hands the PNG to the
      // /forge-upload-attachment remote, which writes as the app and succeeds.
      const mockBlob = new Blob(['test'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(mockBlob);

      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: false,
        status: 403,
        text: vi.fn().mockResolvedValue('Forbidden'),
      });
      mockCallRemote.mockResolvedValue({ ok: true, attachmentId: 'rescued-456', versionNumber: 1 });

      await expect(createAttachmentIfContentChanged('test content', 'sequence')).resolves.toBeUndefined();

      // The fallback was invoked against the right endpoint with a new-attachment
      // payload (no attachmentId) and the PNG transported as base64.
      expect(mockCallRemote).toHaveBeenCalledWith(
        '/forge-upload-attachment',
        'POST',
        expect.objectContaining({
          pageId: 'page-123',
          attachmentName: 'zenuml-test-uuid.png',
          dataBase64: expect.any(String),
          contentType: 'image/png',
        }),
      );
      expect(mockCallRemote).toHaveBeenCalledWith(
        '/forge-upload-attachment',
        'POST',
        expect.not.objectContaining({ attachmentId: expect.anything() }),
      );
      // Fallback started + succeeded both fired with the recovered status.
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'http_403',
        'attachment_upload_app_fallback_started',
        'export',
        expect.objectContaining({ fallback_from_status: 403 }),
      );
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'http_403',
        'attachment_upload_app_fallback_succeeded',
        'export',
        expect.objectContaining({ fallback_from_status: 403, fallback_attachment_id: 'rescued-456' }),
      );
      // docs/analytics/property-naming.md G1 + G3: one name for the status that
      // triggered the fallback, and macro_type sent beside diagram_type.
      for (const action of ['attachment_upload_app_fallback_started', 'attachment_upload_app_fallback_succeeded']) {
        const props = mockTrackEvent.mock.calls.find((c) => c[1] === action)![3] as Record<string, unknown>;
        expect(props).not.toHaveProperty('recovered_from_status');
        expect(typeof props.fallback_from_status).toBe('number');
        expect(props.macro_type).toBe('sequence');
        expect(props.diagram_type).toBe('sequence');
      }

      // macro_type is the canonical lowercase value; diagram_type stays raw for saved reports.
      mockTrackEvent.mockClear();
      await expect(createAttachmentIfContentChanged('test content', 'OpenAPI')).resolves.toBeUndefined();
      const openApiProps = mockTrackEvent.mock.calls.find((c) => c[1] === 'attachment_upload_app_fallback_started')![3] as Record<string, unknown>;
      expect(openApiProps.macro_type).toBe('openapi');
      expect(openApiProps.diagram_type).toBe('OpenAPI');
      // Overall outcome is success — and flagged as a fallback so analysts can
      // measure recovery rate.
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'created',
        'attachment_upload_succeeded',
        'export',
        expect.objectContaining({ attachment_id: 'rescued-456', via_app_fallback: true }),
      );
      // No _failed should fire, and the user-side properties PUT must NOT run
      // (the app did the whole write, including the comment PUT).
      expect(mockTrackEvent).not.toHaveBeenCalledWith(
        expect.any(String), 'attachment_upload_failed', expect.any(String), expect.anything(),
      );
      expect(mockForgeRequest).not.toHaveBeenCalled();
    });

    it('should recover a 200-wrapped 403 body via the app fallback', async () => {
      // The most common observed shape: HTTP 200 OK with {"statusCode":403,...}
      // in the body. This previously slipped past the fallback entirely; now it
      // is surfaced as a 403 and recovered the same way as a real HTTP 403.
      const mockBlob = new Blob(['test'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(mockBlob);

      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({ statusCode: 403, data: { authorized: true, valid: false } })
        ),
      });
      mockCallRemote.mockResolvedValue({ ok: true, attachmentId: 'rescued-789', versionNumber: 1 });

      await expect(createAttachmentIfContentChanged('test content')).resolves.toBeUndefined();

      expect(mockCallRemote).toHaveBeenCalledWith('/forge-upload-attachment', 'POST', expect.anything());
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'http_403',
        'attachment_upload_app_fallback_succeeded',
        'export',
        expect.objectContaining({ fallback_attachment_id: 'rescued-789' }),
      );
    });

    it('should label http_<status> when the app fallback ALSO fails', async () => {
      // Rare: the user 403s AND the app-side write is rejected too (would mean
      // the app's write:attachment scope doesn't cover this page). The fallback
      // failure is re-labelled with the same http_<status> scheme.
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const mockBlob = new Blob(['test'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(mockBlob);

      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: false,
        status: 403,
        text: vi.fn().mockResolvedValue('Forbidden'),
      });
      mockCallRemote.mockResolvedValue({ ok: false, status: 403, body: 'app forbidden too' });

      await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(
        /Confluence attachment API returned 403/
      );

      expect(mockTrackEvent).toHaveBeenCalledWith(
        'http_403',
        'attachment_upload_app_fallback_started',
        'export',
        expect.objectContaining({ fallback_from_status: 403 }),
      );
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'http_403',
        'attachment_upload_failed',
        'export',
        expect.objectContaining({ custom_content_id: 'test-uuid', http_status: 403 }),
      );
      expect((window as any).createAttachmentInProgress).toBe(false);
      consoleErrorSpy.mockRestore();
    });

    it('should NOT invoke the app fallback on a 5xx (Forge function-quota guard)', async () => {
      // Only 401/403 (the viewer-permission cases) route to the resolver. 5xx,
      // network drops, parse errors must re-throw without spending a remote call.
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const mockBlob = new Blob(['test'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(mockBlob);

      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: false,
        status: 500,
        text: vi.fn().mockResolvedValue('server error'),
      });

      await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(
        /Confluence attachment API returned 500/
      );

      expect(mockCallRemote).not.toHaveBeenCalled();
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'http_500',
        'attachment_upload_failed',
        'export',
        expect.objectContaining({ http_status: 500 }),
      );
      consoleErrorSpy.mockRestore();
    });

    it('should label a non-Error throwable as non_error_thrown (not UnknownError)', async () => {
      // 70% of `attachment_upload_failed` events labelled `UnknownError` were
      // non-Error throwables (string, plain object, etc.) whose `.name` was
      // undefined.  Make sure the new label exposes that distinctly so future
      // analytics queries don't conflate them with real Errors.
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockApWrapper.getAttachmentsV2.mockRejectedValue('boom'); // string, not Error

      await expect(createAttachmentIfContentChanged('test content')).rejects.toBe('boom');

      expect(mockTrackEvent).toHaveBeenCalledWith(
        'non_error_thrown',
        'attachment_upload_failed',
        'export',
        expect.objectContaining({
          custom_content_id: 'test-uuid',
          error_name: 'string',
          error_message: 'boom',
        }),
      );
      consoleErrorSpy.mockRestore();
    });

    // #392 — failure attribution. Before these, a failure recorded after the
    // app fallback ran was indistinguishable from a plain user-side one, and a
    // post-fallback 404 (the app cannot see the page — 59% of fallback
    // failures per #211) was swallowed by the benign 404-skip branch.
    describe('app-fallback failure attribution (#392)', () => {
      const setUpFallbackFailure = (backendStatus: number, backendBody: string) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        // User-side write is denied -> the app fallback runs...
        mockRequestConfluence.mockResolvedValue({
          ok: false,
          status: 403,
          text: vi.fn().mockResolvedValue('Forbidden'),
        });
        // ...and the app's own write fails too.
        mockCallRemote.mockResolvedValue({ ok: false, status: backendStatus, body: backendBody });
      };

      it('records a post-fallback 404 as app_no_access, NOT a benign skip', async () => {
        setUpFallbackFailure(
          404,
          JSON.stringify({
            statusCode: 404,
            data: { authorized: true, valid: true, errors: [], successful: true },
            message: 'com.atlassian.confluence.api.service.exceptions.api.NotFoundException: No content found',
          }),
        );

        await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(/404/);

        // The whole point: this must NOT land in the unpublished-parent bucket.
        const skipped = mockTrackEvent.mock.calls.filter(
          (c: unknown[]) => c[1] === 'attachment_upload_skipped',
        );
        expect(skipped).toHaveLength(0);
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'app_no_access',
          'attachment_upload_failed',
          'export',
          expect.objectContaining({
            http_status: 404,
            via_app_fallback: true,
            fallback_from_status: 403,
            confluence_error_class: 'NotFoundException',
          }),
        );
      });

      it('stamps via_app_fallback on a post-fallback 403 too', async () => {
        setUpFallbackFailure(
          403,
          JSON.stringify({
            statusCode: 403,
            message: 'com.atlassian.confluence.api.service.exceptions.api.PermissionException: denied',
          }),
        );

        await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(/403/);

        expect(mockTrackEvent).toHaveBeenCalledWith(
          'http_403',
          'attachment_upload_failed',
          'export',
          expect.objectContaining({
            via_app_fallback: true,
            fallback_from_status: 403,
            confluence_error_class: 'PermissionException',
          }),
        );
      });

      // Production, 7 days to 2026-12-04: 638 `http_403` PermissionException
      // failures, every one after the app fallback was denied too. The view-time
      // backup retried on every view (one account bursts daily). A 24 h
      // negative memo per site + page + account stops the repeats.
      describe('403 PermissionException negative memo', () => {
        const permissionBody = JSON.stringify({
          statusCode: 403,
          message: 'com.atlassian.confluence.api.service.exceptions.api.PermissionException: denied',
        });
        const suppressedEvents = () =>
          mockTrackAnalyticsEvent.mock.calls.filter((c: unknown[]) => c[0] === 'attachment_upload_suppressed');
        const failedEvents = () =>
          mockTrackEvent.mock.calls.filter((c: unknown[]) => c[1] === 'attachment_upload_failed');
        const attachmentWrites = () =>
          mockRequestConfluence.mock.calls.filter((c: unknown[]) => String(c[0]).includes('/child/attachment'));

        beforeEach(() => {
          (forgeGlobal as any).forgeContext = {
            cloudId: 'cloud-1',
            accountId: 'acc-1',
            extension: { config: { customContentId: 'test-uuid' } },
          };
        });

        it('reports the first denial, then skips the upload on the next view and records the suppression', async () => {
          setUpFallbackFailure(403, permissionBody);

          await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(/403/);
          expect(failedEvents()).toHaveLength(1);
          expect(failedEvents()[0][3]).toMatchObject({ denial_memoized: true });

          vi.clearAllMocks();
          await createAttachmentIfContentChanged('test content');
          await createAttachmentIfContentChanged('test content');

          expect(attachmentWrites()).toHaveLength(0);
          expect(mockCallRemote).not.toHaveBeenCalled();
          expect(captureBlob).not.toHaveBeenCalled();
          expect(failedEvents()).toHaveLength(0);
          expect(suppressedEvents()).toHaveLength(2);
          expect(suppressedEvents()[0][1]).toMatchObject({
            suppress_reason: 'permission_denied',
            page_id: 'page-123',
            custom_content_id: 'test-uuid',
            http_status: 403,
            suppressed_count: 1,
          });
          expect(suppressedEvents()[1][1]).toMatchObject({ suppressed_count: 2 });
        });

        it('tries again once the memo is 24 hours old', async () => {
          vi.useFakeTimers({ toFake: ['Date'] });
          try {
            vi.setSystemTime(new Date('2026-12-04T00:00:00Z'));
            setUpFallbackFailure(403, permissionBody);
            await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(/403/);

            vi.setSystemTime(new Date('2026-12-05T00:00:00Z'));
            vi.clearAllMocks();
            await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(/403/);

            expect(mockCallRemote).toHaveBeenCalledTimes(1);
            expect(suppressedEvents()).toHaveLength(0);
          } finally {
            vi.useRealTimers();
          }
        });

        it('does not suppress another account on the same page', async () => {
          setUpFallbackFailure(403, permissionBody);
          await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(/403/);

          (forgeGlobal as any).forgeContext.accountId = 'acc-2';
          vi.clearAllMocks();
          await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(/403/);

          expect(mockCallRemote).toHaveBeenCalledTimes(1);
          expect(suppressedEvents()).toHaveLength(0);
        });

        it('does not memo a 403 that is not a PermissionException', async () => {
          setUpFallbackFailure(403, 'app forbidden');
          await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(/403/);
          expect(failedEvents()[0][3]).not.toHaveProperty('denial_memoized');

          // Next page load (this one already stopped after the failed fallback).
          resetDenialFlight();
          vi.clearAllMocks();
          await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(/403/);
          expect(mockCallRemote).toHaveBeenCalledTimes(1);
        });

        // Production 2026-12-05 (one Mac Safari viewer, one page): six macros on
        // one page load all hit the 403 in the same second, before the first
        // one wrote the memo, so six uploads ran and six failures were
        // reported. Each macro is its own iframe: same origin (shared
        // localStorage and Web Locks), but separate JS realms and module
        // state. Model that with one module registry per macro.
        describe('concurrent macros on one page load (one iframe each)', () => {
          const MACROS = 4;
          let locks: FakeLockManager | undefined;

          const loadMacroIframe = async () => {
            vi.resetModules();
            const fg = (await import('@/model/globals/forgeGlobal')).default as any;
            fg.forgeContext = {
              cloudId: 'cloud-1',
              accountId: 'acc-1',
              extension: { config: { customContentId: 'test-uuid' } },
            };
            (await import('@/utils/pageBackup')).rememberBackupHome('test-uuid', { id: 'page-123', kind: 'page' });
            const cb = await import('@/model/captureBlob');
            vi.mocked(cb.captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
            return (await import('./Attachment')).default;
          };

          beforeEach(() => {
            // `window.createAttachmentInProgress` is per iframe in production;
            // these iframes share one jsdom window, so keep it from leaking.
            Object.defineProperty(window, 'createAttachmentInProgress', {
              configurable: true,
              get: () => false,
              set: () => {},
            });
            locks = installFakeLocks();
          });

          afterEach(() => {
            delete (window as any).createAttachmentInProgress;
            uninstallFakeLocks();
            locks = undefined;
          });

          it('sends one upload, reports one failure, and suppresses the rest', async () => {
            setUpFallbackFailure(403, permissionBody);
            const iframes = [];
            for (let i = 0; i < MACROS; i++) iframes.push(await loadMacroIframe());

            const results = await Promise.allSettled(iframes.map((create) => create('test content')));

            expect(mockCallRemote).toHaveBeenCalledTimes(1);
            expect(attachmentWrites()).toHaveLength(1);
            expect(failedEvents()).toHaveLength(1);
            expect(failedEvents()[0][3]).toMatchObject({ http_status: 403, denial_memoized: true });
            expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
            expect(suppressedEvents()).toHaveLength(MACROS - 1);
            for (const [, props] of suppressedEvents()) {
              expect(props).toMatchObject({ suppress_reason: 'permission_denied', suppress_source: 'in_flight' });
            }
          });

          it('still suppresses the followers when localStorage throws', async () => {
            setUpFallbackFailure(403, permissionBody);
            const iframes = [];
            for (let i = 0; i < MACROS; i++) iframes.push(await loadMacroIframe());
            const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
              throw new DOMException('quota', 'QuotaExceededError');
            });
            try {
              await Promise.allSettled(iframes.map((create) => create('test content')));
            } finally {
              storage.mockRestore();
            }

            expect(mockCallRemote).toHaveBeenCalledTimes(1);
            expect(failedEvents()).toHaveLength(1);
            expect(suppressedEvents()).toHaveLength(MACROS - 1);
          });

          // Production 2026-12-08 (one Chrome viewer, twelve macros on one
          // page): the first macro's upload took over two minutes. Every other
          // macro stopped waiting after FLIGHT_WAIT_MS (20 s), all at the same
          // moment, and uploaded at once.
          it('keeps the other macros waiting while the first upload runs longer than the wait budget', async () => {
            setUpFallbackFailure(403, permissionBody);
            let releaseFallback!: () => void;
            const fallbackHeld = new Promise<void>((resolve) => { releaseFallback = resolve; });
            mockCallRemote.mockImplementation(async () => {
              await fallbackHeld;
              return { ok: false, status: 403, body: permissionBody };
            });
            const iframes = [];
            for (let i = 0; i < MACROS; i++) iframes.push(await loadMacroIframe());

            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
            try {
              const runs = Promise.allSettled(iframes.map((create) => create('test content')));
              // Past the 20 s wait budget that let the others go in production.
              await vi.advanceTimersByTimeAsync(30_000);
              releaseFallback();
              await vi.advanceTimersByTimeAsync(1_000);
              await runs;
            } finally {
              vi.useRealTimers();
            }

            expect(mockCallRemote).toHaveBeenCalledTimes(1);
            expect(attachmentWrites()).toHaveLength(1);
            expect(failedEvents()).toHaveLength(1);
            expect(suppressedEvents()).toHaveLength(MACROS - 1);
          });

          // Same load: the user-side write got a 403 and the app fallback then
          // failed for a reason other than permission (the request never
          // completed). Each later macro would repeat the same user-side 403.
          it.each([
            ['the request fails', () => mockCallRemote.mockRejectedValue(new TypeError('Failed to fetch'))],
            ['the backend returns 500', () => mockCallRemote.mockResolvedValue({ ok: false, status: 500, body: 'boom' })],
          ])('after a user-side 403 whose app fallback fails because %s, sends no more uploads on this page load', async (_case, failFallback) => {
            setUpFallbackFailure(403, permissionBody);
            failFallback();
            const iframes = [];
            for (let i = 0; i < MACROS; i++) iframes.push(await loadMacroIframe());

            await Promise.allSettled(iframes.map((create) => create('test content')));

            expect(mockCallRemote).toHaveBeenCalledTimes(1);
            expect(failedEvents()).toHaveLength(1);
            expect(failedEvents()[0][3]).not.toHaveProperty('denial_memoized');
            expect(suppressedEvents()).toHaveLength(MACROS - 1);
            for (const [, props] of suppressedEvents()) {
              expect(props).toMatchObject({ suppress_reason: 'fallback_failed', suppress_source: 'in_flight' });
            }

            // Not a confirmed permission denial: no 24 h memo, so the next
            // page load tries again. A new load starts with no held locks.
            vi.clearAllMocks();
            uninstallFakeLocks();
            locks = installFakeLocks();
            const nextLoad = await loadMacroIframe();
            await nextLoad('test content').catch(() => undefined);
            expect(mockCallRemote).toHaveBeenCalledTimes(1);
          });

          // A 413 (this PNG is too large) says nothing about the other
          // macros' attachments: the next macro still uploads.
          it('after a user-side 403 whose app fallback returns 413, lets the next macro upload', async () => {
            setUpFallbackFailure(403, permissionBody);
            mockCallRemote
              .mockResolvedValueOnce({ ok: false, status: 413, body: 'payload too large' })
              .mockResolvedValue({ ok: true, attachmentId: 'att-2', versionNumber: 1 });
            const iframes = [];
            for (let i = 0; i < 2; i++) iframes.push(await loadMacroIframe());

            await Promise.allSettled(iframes.map((create) => create('test content')));

            expect(mockCallRemote).toHaveBeenCalledTimes(2);
            expect(suppressedEvents()).toHaveLength(0);
            expect(mockTrackEvent.mock.calls.filter((c: unknown[]) => c[1] === 'attachment_upload_succeeded')).toHaveLength(1);
          });

          it('hands the flight to the next macro when the first attempt ends without a verdict', async () => {
            // First user-side write: 503 (no fallback, says nothing about
            // permission). Every later one: 403, and the app fallback 403s too.
            setUpFallbackFailure(403, permissionBody);
            let writes = 0;
            mockRequestConfluence.mockImplementation(async (url: string) => {
              const first = String(url).includes('/child/attachment') && writes++ === 0;
              return first
                ? { ok: false, status: 503, text: vi.fn().mockResolvedValue('unavailable') }
                : { ok: false, status: 403, text: vi.fn().mockResolvedValue('Forbidden') };
            });
            const iframes = [];
            for (let i = 0; i < MACROS; i++) iframes.push(await loadMacroIframe());

            await Promise.allSettled(iframes.map((create) => create('test content')));

            expect(mockCallRemote).toHaveBeenCalledTimes(1);
            expect(failedEvents().map((c) => c[3].http_status).sort()).toEqual([403, 503]);
            expect(suppressedEvents()).toHaveLength(MACROS - 2);
          });

          it('lets every macro upload when the first attempt is not a permission denial', async () => {
            // User-side write: 500, so no app fallback and no 403 anywhere.
            setUpFallbackFailure(500, 'boom');
            mockRequestConfluence.mockResolvedValue({ ok: false, status: 500, text: vi.fn().mockResolvedValue('boom') });
            const iframes = [];
            for (let i = 0; i < MACROS; i++) iframes.push(await loadMacroIframe());

            await Promise.allSettled(iframes.map((create) => create('test content')));

            expect(attachmentWrites()).toHaveLength(MACROS);
            expect(mockCallRemote).not.toHaveBeenCalled();
            expect(suppressedEvents()).toHaveLength(0);
            expect(locks!.heldCount('zenuml:attachment:denial-flight:cloud-1:page-123:acc-1')).toBe(0);
          });

          it('does not hold up other macros once the first upload succeeded', async () => {
            vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
            mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
            mockRequestConfluence.mockResolvedValue({
              ok: true,
              status: 200,
              text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'attachment-123' }] })),
            });
            mockForgeRequest.mockResolvedValue({});
            const iframes = [];
            for (let i = 0; i < MACROS; i++) iframes.push(await loadMacroIframe());

            await Promise.allSettled(iframes.map((create) => create('test content')));

            expect(attachmentWrites()).toHaveLength(MACROS);
            expect(suppressedEvents()).toHaveLength(0);
            expect(failedEvents()).toHaveLength(0);
            expect(mockTrackEvent.mock.calls.filter((c: unknown[]) => c[1] === 'attachment_upload_succeeded')).toHaveLength(MACROS);
          });
        });

        it('never suppresses the save-time write', async () => {
          setUpFallbackFailure(403, permissionBody);
          await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(/403/);

          vi.clearAllMocks();
          mockCallRemote.mockResolvedValue({ ok: true, queued: true });
          await createAttachmentIfContentChanged('test content', undefined, { fromSave: true });

          expect(mockCallRemote).toHaveBeenCalledTimes(1);
          expect(suppressedEvents()).toHaveLength(0);
        });
      });

      it('marks a plain user-side failure as via_app_fallback: false', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        // 5xx never routes to the fallback.
        mockRequestConfluence.mockResolvedValue({
          ok: false,
          status: 503,
          text: vi.fn().mockResolvedValue('unavailable'),
        });

        await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(/503/);

        expect(mockCallRemote).not.toHaveBeenCalled();
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'http_503',
          'attachment_upload_failed',
          'export',
          expect.objectContaining({ via_app_fallback: false }),
        );
      });
    });

    // #392 — the 200-char error_message budget was entirely consumed by the
    // Confluence error envelope, truncating the reason mid-class-name.
    it('records the Confluence message, not the envelope, in error_message', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: false,
        status: 400,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({
            statusCode: 400,
            data: { authorized: true, valid: true, errors: [], successful: true },
            message:
              'com.atlassian.confluence.api.service.exceptions.api.BadRequestException: Cannot add a new attachment with same file name as an existing attachment',
          }),
        ),
      });

      await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow();

      const failed = mockTrackEvent.mock.calls.find(
        (c: unknown[]) => c[1] === 'attachment_upload_failed',
      );
      const props = failed?.[3] as Record<string, unknown>;
      expect(props.confluence_error_class).toBe('BadRequestException');
      // The actionable tail survives the 200-char cap now that the ~180-char
      // envelope is gone.
      expect(String(props.error_message)).toContain('same file name as an existing attachment');
      expect(String(props.error_message)).not.toContain('"authorized"');
    });

    // #75 — the existence gate reads v2 but the write is v1. When v2 misses an
    // attachment v1 already holds (visibility lag, or a concurrent upload from
    // another iframe on the same page), the create POST 400s with "same file
    // name". That must recover by re-resolving via v1 and uploading a new version.
    describe('same-file-name 400 recovery (#75)', () => {
      const sameNameBody = JSON.stringify({
        statusCode: 400,
        data: { authorized: true, valid: true, errors: [], successful: true },
        message:
          'com.atlassian.confluence.api.service.exceptions.api.BadRequestException: Cannot add a new attachment with same file name as an existing attachment: zenuml-test-uuid.png',
      });
      const resp = (ok: boolean, status: number, body: string) => ({
        ok,
        status,
        text: vi.fn().mockResolvedValue(body),
      });
      const sameName = () => resp(false, 400, sameNameBody);
      const recoveryMatch = (...results: { id: string; version: { number: number }; comment?: string }[]) =>
        mockApWrapper.getAttachmentsV2.mockResolvedValueOnce([]).mockResolvedValueOnce(results);

      // Attachment-endpoint POSTs answer from a queue (the last entry repeats);
      // every other requestConfluence call (page-property reads) gets an empty 200.
      let uploadResponses: ReturnType<typeof resp>[] = [];
      const uploadUrls = () =>
        mockRequestConfluence.mock.calls.map((c: unknown[]) => c[0] as string).filter((u) => u.includes('/child/attachment'));

      beforeEach(() => {
        uploadResponses = [];
        mockRequestConfluence.mockReset();
        mockRequestConfluence.mockImplementation(async (url: string) => {
          if (!url.includes('/child/attachment')) return resp(true, 200, '{}');
          return uploadResponses.length > 1 ? uploadResponses.shift() : uploadResponses[0];
        });
        mockForgeRequest.mockReset();
        mockForgeRequest.mockResolvedValue({});
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]); // v2 miss
      });

      it('retries once as a new version and reports success with a recovery marker', async () => {
        uploadResponses = [sameName(), resp(true, 200, 'success')]; // create 400s, new-version POST lands
        recoveryMatch({ id: 'att-old', version: { number: 1 } }, { id: 'att-old', version: { number: 4 } });

        await createAttachmentIfContentChanged('test content');

        expect(uploadUrls()).toEqual([
          '/wiki/rest/api/content/page-123/child/attachment',
          '/wiki/rest/api/content/page-123/child/attachment/att-old/data',
        ]);
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'updated',
          'attachment_upload_succeeded',
          'export',
          expect.objectContaining({
            version_number: 5,
            attachment_id: 'att-old',
            recovered_from: 'same_name_400',
          }),
        );
        expect(
          mockTrackEvent.mock.calls.filter((c: unknown[]) => c[1] === 'attachment_upload_failed'),
        ).toHaveLength(0);
      });

      // The recovery POST (a new version) can itself be denied; the app then
      // writes, and the success still says it came from a same-name 400.
      it('keeps the recovery marker when the recovery POST is denied and the app writes', async () => {
        uploadResponses = [sameName(), resp(false, 403, 'Forbidden')];
        recoveryMatch({ id: 'att-old', version: { number: 4 } });
        mockCallRemote.mockResolvedValue({ ok: true, attachmentId: 'att-old', versionNumber: 5 });

        await createAttachmentIfContentChanged('test content');

        expect(mockCallRemote).toHaveBeenCalledWith('/forge-upload-attachment', 'POST',
          expect.objectContaining({ attachmentId: 'att-old', versionNumber: 5 }));
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'updated',
          'attachment_upload_succeeded',
          'export',
          expect.objectContaining({ via_app_fallback: true, recovered_from: 'same_name_400', recovered_read_via: 'v2' }),
        );
      });

      it('skips the retry when the other writer already stored this metaKey (race between iframes)', async () => {
        uploadResponses = [sameName()]; // only the create POST; a retry would be a 2nd POST
        recoveryMatch({ id: 'att-old', version: { number: 3 }, comment: 'hash-test content' });

        await createAttachmentIfContentChanged('test content');

        expect(uploadUrls()).toEqual(['/wiki/rest/api/content/page-123/child/attachment']);
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'updated',
          'attachment_upload_succeeded',
          'export',
          expect.objectContaining({
            attachment_id: 'att-old',
            recovered_from: 'same_name_400',
            skipped_duplicate: true,
          }),
        );
        expect(
          mockTrackEvent.mock.calls.filter((c: unknown[]) => c[1] === 'attachment_upload_failed'),
        ).toHaveLength(0);
      });

      it('still retries when the existing attachment carries a different comment', async () => {
        uploadResponses = [sameName(), resp(true, 200, 'success')];
        recoveryMatch({ id: 'att-old', version: { number: 3 }, comment: 'hash-other' });

        await createAttachmentIfContentChanged('test content');

        expect(uploadUrls()).toHaveLength(2);
      });

      it('does not mark a normal create as recovered', async () => {
        uploadResponses = [resp(true, 200, JSON.stringify({ results: [{ id: 'attachment-123' }] }))];

        await createAttachmentIfContentChanged('test content');

        expect(uploadUrls()).toEqual(['/wiki/rest/api/content/page-123/child/attachment']);
        const succeeded = mockTrackEvent.mock.calls.find(
          (c: unknown[]) => c[1] === 'attachment_upload_succeeded',
        );
        expect(succeeded?.[0]).toBe('created');
        expect(succeeded?.[3]).not.toHaveProperty('recovered_from');
      });

      it('keeps a properties denial after the recovery POST from rerunning the upload as the app', async () => {
        uploadResponses = [sameName(), resp(true, 200, 'success')];
        recoveryMatch({ id: 'att-old', version: { number: 4 } });
        mockForgeRequest.mockImplementation(async (_url: string, method: string) => {
          if (method === 'PUT') return { statusCode: 403, message: 'denied' };
          return {};
        });

        await expect(createAttachmentIfContentChanged('test content')).rejects.toMatchObject({ status: 403 });
        expect(uploadUrls()).toHaveLength(2);
        expect(mockCallRemote).not.toHaveBeenCalled();
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'http_403', 'attachment_upload_failed', 'export', expect.objectContaining({ http_status: 403, via_app_fallback: false }),
        );
      });

      it('passes the resolved update target to the app when the recovery POST is denied', async () => {
        uploadResponses = [sameName(), resp(false, 403, 'denied')];
        recoveryMatch({ id: 'att-old', version: { number: 4 } });
        mockCallRemote.mockResolvedValue({ ok: true, attachmentId: 'att-old', versionNumber: 5 });

        await createAttachmentIfContentChanged('test content');

        expect(mockCallRemote).toHaveBeenCalledWith('/forge-upload-attachment', 'POST', expect.objectContaining({
          attachmentId: 'att-old', versionNumber: 5,
        }));
      });

      const uploadMethods = () =>
        mockRequestConfluence.mock.calls
          .filter((c: unknown[]) => (c[0] as string).includes('/child/attachment'))
          .map((c: unknown[]) => (c[1] as { method?: string })?.method);
      const failedEvents = () =>
        mockTrackEvent.mock.calls.filter((c: unknown[]) => c[1] === 'attachment_upload_failed');

      it('re-reads through v2 and posts a new version without a v1 lookup', async () => {
        uploadResponses = [sameName(), resp(true, 200, 'success')];
        mockApWrapper.getAttachmentsV2
          .mockResolvedValueOnce([]) // existence gate: miss
          .mockResolvedValueOnce([{ id: 'att-v2', title: 'zenuml-test-uuid.png', version: { number: 6 }, comment: 'old' }]);

        await createAttachmentIfContentChanged('test content');

        expect(uploadUrls()).toEqual([
          '/wiki/rest/api/content/page-123/child/attachment',
          '/wiki/rest/api/content/page-123/child/attachment/att-v2/data',
        ]);
        expect(uploadMethods()).toEqual(['POST', 'POST']);
        expect(mockForgeRequest).not.toHaveBeenCalledWith(expect.stringContaining('/child/attachment?'), 'GET');
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'updated',
          'attachment_upload_succeeded',
          'export',
          expect.objectContaining({
            version_number: 7,
            attachment_id: 'att-v2',
            recovered_from: 'same_name_400',
            recovered_read_via: 'v2',
          }),
        );
        expect(failedEvents()).toHaveLength(0);
      });

      it('finds a same-version winner on the delayed v2 re-read after an initial failure', async () => {
        vi.useFakeTimers();
        try {
          uploadResponses = [sameName()];
          mockApWrapper.getAttachmentsV2
            .mockResolvedValueOnce([])
            .mockRejectedValueOnce(new Error('read failed'))
            .mockResolvedValueOnce([{ id: 'att-v2', version: { number: 2 }, comment: 'hash-test content' }]);

          const run = createAttachmentIfContentChanged('test content');
          await vi.runAllTimersAsync();
          await run;

          expect(uploadMethods()).toEqual(['POST']);
          expect(mockTrackEvent).toHaveBeenCalledWith(
            'updated',
            'attachment_upload_succeeded',
            'export',
            expect.objectContaining({ attachment_id: 'att-v2', skipped_duplicate: true, recovered_read_via: 'v2' }),
          );
          expect(failedEvents()).toHaveLength(0);
        } finally {
          vi.useRealTimers();
        }
      });

      it('still fails with the original error when neither v2 read finds the attachment', async () => {
        vi.useFakeTimers();
        try {
          vi.spyOn(console, 'error').mockImplementation(() => {});
          uploadResponses = [sameName()];
          mockApWrapper.getAttachmentsV2.mockResolvedValue([]);

          const run = expect(createAttachmentIfContentChanged('test content')).rejects.toThrow(/same file name/);
          await vi.runAllTimersAsync();
          await run;

          expect(uploadUrls()).toHaveLength(1);
          // gate + immediate v2 re-read + delayed v2 re-read
          expect(mockApWrapper.getAttachmentsV2).toHaveBeenCalledTimes(3);
          expect(mockTrackEvent).toHaveBeenCalledWith('http_400', 'attachment_upload_failed', 'export', expect.anything());
        } finally {
          vi.useRealTimers();
        }
      });

      it('retries only once when the new-version upload also fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        uploadResponses = [sameName()]; // every attachment POST answers same-name
        recoveryMatch({ id: 'att-old', version: { number: 1 } });

        await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow();

        expect(uploadUrls()).toHaveLength(2);
      });
    });

    it('salvages the message from a truncated envelope (backend relays 500 chars)', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: false,
        status: 403,
        text: vi.fn().mockResolvedValue('Forbidden'),
      });
      // Unparseable JSON — cut mid-string, exactly as the backend's 500-char
      // body cap produces.
      mockCallRemote.mockResolvedValue({
        ok: false,
        status: 403,
        body: '{"statusCode":403,"data":{"authorized":true},"message":"com.atlassian.confluence.api.service.exceptions.api.PermissionException: user not permitted to cre',
      });

      await expect(createAttachmentIfContentChanged('test content')).rejects.toThrow();

      const failed = mockTrackEvent.mock.calls.find(
        (c: unknown[]) => c[1] === 'attachment_upload_failed',
      );
      const props = failed?.[3] as Record<string, unknown>;
      expect(props.confluence_error_class).toBe('PermissionException');
      expect(String(props.error_message)).toContain('user not permitted');
    });

    // #392 — content_status was undefined on 100% of skipped events because it
    // came from an extension context that never carries it, so the "a 404 on a
    // published page is a real regression" guard rail could never fire.
    it('resolves content_status from the API on the 404 skip path', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockApWrapper.request.mockResolvedValue({ status: 'current' });
      mockRequestConfluence.mockResolvedValue({
        ok: false,
        status: 404,
        text: vi.fn().mockResolvedValue('not found'),
      });

      await expect(createAttachmentIfContentChanged('test content')).resolves.toBeUndefined();

      expect(mockApWrapper.request).toHaveBeenCalledWith('/api/v2/pages/page-123');
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'unpublished_parent',
        'attachment_upload_skipped',
        'export',
        // 'current' here is the regression signal: the parent IS published, so
        // "unpublished parent" is the wrong explanation for this 404.
        expect.objectContaining({ http_status: 404, content_status: 'current' }),
      );
    });

    it('degrades to unknown when the page-status read fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockApWrapper.request.mockRejectedValue(new Error('network down'));
      mockRequestConfluence.mockResolvedValue({
        ok: false,
        status: 404,
        text: vi.fn().mockResolvedValue('not found'),
      });

      // Diagnostic only — must never turn a skip into a failure.
      await expect(createAttachmentIfContentChanged('test content')).resolves.toBeUndefined();

      expect(mockTrackEvent).toHaveBeenCalledWith(
        'unpublished_parent',
        'attachment_upload_skipped',
        'export',
        expect.objectContaining({ content_status: 'unknown' }),
      );
    });

    it('should skip upload when page is a draft (Option A — context status check)', async () => {
      // Simulate the inline-edit-canvas preview context where isDisplayMode() returns
      // true but the page hasn't been published yet.
      (forgeGlobal as any).forgeContext = {
        extension: {
          content: { status: 'draft' },
          config: { customContentId: 'test-uuid' },
        }
      };

      await createAttachmentIfContentChanged('test content');

      // Must not touch the attachment API at all
      expect(mockRequestConfluence).not.toHaveBeenCalled();
      expect(mockForgeRequest).not.toHaveBeenCalled();
      expect(captureBlob).not.toHaveBeenCalled();
      expect(mockTrackEvent).not.toHaveBeenCalledWith(
        expect.any(String),
        'attachment_upload_skipped',
        expect.any(String),
        expect.anything(),
      );

      // Cleanup
      delete (forgeGlobal as any).forgeContext;
    });

    it('should skip (not fail) on the wrapped draft-page 404 (Option B — "status : draft" body)', async () => {
      // Option A guard won't fire because status is not 'draft' in context
      (forgeGlobal as any).forgeContext = {
        extension: {
          content: { status: 'current' },
          config: { customContentId: 'test-uuid' },
        }
      };

      const mockBlob = new Blob(['test'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(mockBlob);
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      // Confluence v1 wraps the draft 404 inside a 200 body
      mockRequestConfluence.mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({
            statusCode: 404,
            message: 'No content found with id : ContentId{id=123} and status [current], there is a content object with status : draft'
          })
        )
      });

      // Should NOT throw — DraftPageError is caught and treated as non-fatal
      await expect(createAttachmentIfContentChanged('test content')).resolves.toBeUndefined();

      // Reclassified as a benign skip (draft_page), NOT a hard http_404 failure.
      expect(mockTrackEvent).toHaveBeenCalledWith(
        'draft_page',
        'attachment_upload_skipped',
        'export',
        expect.objectContaining({ custom_content_id: 'test-uuid', http_status: 404 }),
      );
      const failedCalls = mockTrackEvent.mock.calls.filter((c: unknown[]) => c[1] === 'attachment_upload_failed');
      expect(failedCalls).toHaveLength(0);
      // The concurrency flag must be released even on the non-fatal path
      expect((window as any).createAttachmentInProgress).toBe(false);

      // Cleanup
      delete (forgeGlobal as any).forgeContext;
    });

    it('should skip (not fail) on the generic wrapped 404 NotFoundException (the production shape)', async () => {
      // This is the body that dominated the http_404 class in production — a
      // 200-wrapped 404 whose message is a bare NotFoundException, NOT the
      // "status : draft" string the old guard matched. It fired against an
      // unpublished parent (in-editor inline preview / pre-view.submit save).
      (forgeGlobal as any).forgeContext = {
        extension: {
          content: { status: 'current', type: 'page' },
          config: { customContentId: 'test-uuid' },
        },
      };

      const mockBlob = new Blob(['test'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(mockBlob);
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(
          JSON.stringify({
            statusCode: 404,
            data: { authorized: true, valid: true, errors: [], successful: true },
            message: 'com.atlassian.confluence.api.service.exceptions.api.NotFoundException: No content found with id',
          }),
        ),
      });

      // Non-fatal: resolves, does NOT throw, does NOT count as a failure.
      await expect(createAttachmentIfContentChanged('test content', 'mermaid')).resolves.toBeUndefined();

      expect(mockTrackEvent).toHaveBeenCalledWith(
        'unpublished_parent',
        'attachment_upload_skipped',
        'export',
        expect.objectContaining({ custom_content_id: 'test-uuid', http_status: 404, content_status: 'current' }),
      );
      const failedCalls = mockTrackEvent.mock.calls.filter((c: unknown[]) => c[1] === 'attachment_upload_failed');
      expect(failedCalls).toHaveLength(0);
      expect((window as any).createAttachmentInProgress).toBe(false);

      delete (forgeGlobal as any).forgeContext;
    });

    it('should skip (not fail) on a real HTTP 404 from the attachment POST', async () => {
      // The non-wrapped path: Confluence answers a genuine HTTP 404 (response.ok
      // false). makeRequest throws AttachmentUploadHttpError(404); the outer
      // catch must treat it as the same benign unpublished-parent skip.
      const mockBlob = new Blob(['test'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(mockBlob);
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: false,
        status: 404,
        text: vi.fn().mockResolvedValue('Not Found'),
      });

      await expect(createAttachmentIfContentChanged('test content', 'mermaid')).resolves.toBeUndefined();

      expect(mockTrackEvent).toHaveBeenCalledWith(
        'unpublished_parent',
        'attachment_upload_skipped',
        'export',
        expect.objectContaining({ http_status: 404 }),
      );
      const failedCalls = mockTrackEvent.mock.calls.filter((c: unknown[]) => c[1] === 'attachment_upload_failed');
      expect(failedCalls).toHaveLength(0);
      // A 404 must never spend the app-fallback remote (only 401/403 do).
      expect(mockCallRemote).not.toHaveBeenCalled();
      expect((window as any).createAttachmentInProgress).toBe(false);
    });

    // the hash comparison happens before any Forge/Connect branching, so behavior should be identical
    it('should work in Forge mode', async () => {
      forgeGlobal.isForge = true;
      mockGetContext.mockResolvedValue({
        extension: {
          config: {
            customContentId: 'forge-content-id'
          }
        }
      });

      const mockBlob = new Blob(['test'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(mockBlob);
      
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      
      const mockResponse = {
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'attachment-123' }] }))
      };
      mockRequestConfluence.mockResolvedValue(mockResponse);
      mockForgeRequest.mockResolvedValue({});

      await createAttachmentIfContentChanged('test content');

      expect(mockGetContext).toHaveBeenCalled();
      expect(mockRequestConfluence).toHaveBeenCalled();
      expect(mockForgeRequest).toHaveBeenCalled(); // updateAttachmentProperties
    });

    // Review item 11 (ADR-0013): a flagged macro's backup PNG is named after
    // the content its draftKey names, so export finds it.
    it('names the backup after the content found by draftKey when the config has no id', async () => {
      forgeGlobal.isForge = true;
      mockGetContext.mockResolvedValue({ extension: { config: { draftKey: 'abcdef0123456789abcd' }, content: { id: 'page-123' } } });
      // The real viewer: the cached Forge context names no content id either.
      (forgeGlobal as any).forgeContext = { extension: { config: { draftKey: 'abcdef0123456789abcd' }, content: { id: 'page-123' } } };
      mockResolveFlagged.mockResolvedValueOnce({ draftKey: 'abcdef0123456789abcd', flagged: true, foundId: 'found-77', lookup: 'found' } as any);
      rememberBackupHome('found-77', { id: 'page-123', kind: 'page' });
      vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({ ok: true, status: 200, text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att' }] })) });
      mockForgeRequest.mockResolvedValue({});
      await createAttachmentIfContentChanged('test content', 'sequence');
      expect(mockTrackEvent).toHaveBeenCalledWith('created', 'attachment_upload_succeeded', 'export', expect.objectContaining({ attachment_name: 'zenuml-found-77.png' }));
    });

    // ── #212: save-path override (opts.customContentId / opts.fromSave) ──────
    // The editor save handler calls this for a JUST-SAVED macro whose id the
    // editor context does NOT yet carry. opts.customContentId supplies that id
    // explicitly and must drive the guard, the lookup filename, the upload name,
    // and the telemetry — independent of getContext()/forgeContext.
    describe('opts.customContentId override (save path)', () => {
      beforeEach(() => {
        for (const id of ['saved-id-999', 'saved-id-1001']) rememberBackupHome(id, { id: 'page-123', kind: 'page' });
        // Simulate the NEW-macro editor: neither getContext() nor forgeContext
        // carries a customContentId yet. Without the override the central guard
        // would short-circuit and nothing would upload.
        mockGetContext.mockResolvedValue({ extension: { config: {} } });
        (forgeGlobal as any).forgeContext = { extension: { config: {} } };
      });

      it('uses the override id for the lookup, upload name, and telemetry even when context has no id', async () => {
        const mockBlob = new Blob(['test'], { type: 'image/png' });
        vi.mocked(captureBlob).mockResolvedValue(mockBlob);
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        mockRequestConfluence.mockResolvedValue({
          ok: true,
          status: 200,
          text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-saved-1' }] })),
        });
        mockForgeRequest.mockResolvedValue({});

        await createAttachmentIfContentChanged('test content', 'sequence', {
          customContentId: 'saved-id-999',
        });

        // Lookup uses the override-derived filename, not zenuml-undefined.png.
        expect(mockApWrapper.getAttachmentsV2).toHaveBeenCalledWith('page-123', {
          filename: 'zenuml-saved-id-999.png',
        }, { throwOnHttpError: true });
        // Success telemetry carries the override id + name.
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'created',
          'attachment_upload_succeeded',
          'export',
          expect.objectContaining({
            custom_content_id: 'saved-id-999',
            attachment_name: 'zenuml-saved-id-999.png',
            attachment_id: 'att-saved-1',
          }),
        );
      });

      it('marks the upload that lands after a remembered 401/403 and says how long after', async () => {
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        mockForgeRequest.mockResolvedValue({});
        const deniedAt = Date.now() - 2 * 3_600_000;
        // Written by a release before lastDenied*: the state alone says denied.
        let property: any = {
          schemaVersion: 1, pageId: 'page-123', customContentId: 'saved-id-999', state: 'upload_denied',
          attemptId: 'attempt-old', startedAt: deniedAt - 1000, updatedAt: deniedAt,
        };
        let version = 1;
        mockRequestConfluence.mockImplementation(async (url: string, opts: any) => {
          if (String(url).includes('/api/v2/pages/') && String(url).includes('/properties')) {
            if (opts.method === 'GET') return {
              ok: true, status: 200, json: async () => ({ results: [{ id: 'property-1', version: { number: version }, value: property }] }),
            };
            property = JSON.parse(opts.body).value;
            version++;
            return { ok: true, status: 200, json: async () => ({}) };
          }
          return { ok: true, status: 200, text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-saved-1' }] })) };
        });

        await createAttachmentIfContentChanged('test content', 'sequence', { customContentId: 'saved-id-999' });

        const succeeded = mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'attachment_upload_succeeded');
        expect(succeeded?.[3]).toMatchObject({ recovered_from_state: 'upload_denied', denied_operation: 'unknown' });
        expect(succeeded?.[3].recovered_after_ms).toBeGreaterThanOrEqual(2 * 3_600_000);
        expect(property).toMatchObject({ state: 'ready' });
        expect(property).not.toHaveProperty('lastDeniedAt');
      });

      it('sends no recovery marker on an ordinary upload', async () => {
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        mockForgeRequest.mockResolvedValue({});
        mockRequestConfluence.mockResolvedValue({
          ok: true, status: 200, text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-saved-1' }] })),
        });

        await createAttachmentIfContentChanged('test content', 'sequence', { customContentId: 'saved-id-999' });

        const succeeded = mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'attachment_upload_succeeded');
        expect(succeeded?.[3]).not.toHaveProperty('recovered_from_state');
      });

      it('routes save-time uploads through the async backend and emits attachment_upload_queued', async () => {
        // perf/publish-async-backup: fromSave no longer blocks on the user-side
        // POST + PUT. It hands the PNG to /forge-upload-attachment in async mode;
        // the backend acks { ok:true, queued:true } and finishes in waitUntil.
        const mockBlob = new Blob(['test'], { type: 'image/png' });
        vi.mocked(captureBlob).mockResolvedValue(mockBlob);
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        mockCallRemote.mockResolvedValue({ ok: true, queued: true });

        await createAttachmentIfContentChanged('test content', 'sequence', {
          customContentId: 'saved-id-1000',
          fromSave: true,
        });

        // Went through the app-async backend with async:true — NOT the user POST.
        expect(mockCallRemote).toHaveBeenCalledWith(
          '/forge-upload-attachment',
          'POST',
          expect.objectContaining({ async: true, attachmentName: 'zenuml-saved-id-1000.png' }),
        );
        // A best-effort page-property read records the PNG generation state;
        // no user-side attachment POST runs on the save path.
        expect(mockRequestConfluence.mock.calls.every(([url]) =>
          String(url).includes('/properties'))).toBe(true);

        // Emits a queued (not succeeded) signal carrying from_save:true.
        const queued = mockTrackEvent.mock.calls.find(
          (c: unknown[]) => c[1] === 'attachment_upload_queued',
        );
        expect(queued).toBeDefined();
        expect(queued![3]).toMatchObject({ from_save: true, custom_content_id: 'saved-id-1000' });
        const succeeded = mockTrackEvent.mock.calls.find(
          (c: unknown[]) => c[1] === 'attachment_upload_succeeded',
        );
        expect(succeeded).toBeUndefined();
      });

      it('records a real guest denial from the async backend as upload_denied and http_403', async () => {
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        mockCallRemote.mockRejectedValue(Object.assign(new Error('HTTP 403: no_user_credential'), { status: 403 }));
        let property: any;
        mockRequestConfluence.mockImplementation(async (_url: string, opts: any) => {
          if (opts.method === 'GET') return {
            ok: true, json: async () => ({ results: property ? [{ id: 'property-1', version: { number: 1 }, value: property }] : [] }),
          };
          property = JSON.parse(opts.body).value;
          return { ok: true };
        });

        await expect(createAttachmentIfContentChanged('test content', 'sequence', {
          customContentId: 'saved-id-1000', fromSave: true,
        })).rejects.toMatchObject({ status: 403 });

        expect(property).toMatchObject({ state: 'upload_denied', customContentId: 'saved-id-1000', lastDeniedKind: 'create' });
        expect(property.lastDeniedAt).toEqual(expect.any(Number));
        expect(mockTrackEvent).toHaveBeenCalledWith(
          'http_403', 'attachment_upload_failed', 'export', expect.objectContaining({ http_status: 403 }),
        );
        expect(mockTrackEvent.mock.calls.some((call: any[]) => call[1] === 'attachment_upload_queued')).toBe(false);
      });

      it('reports how long the save-time PNG capture took as attachment_capture_ms', async () => {
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        mockCallRemote.mockResolvedValue({ ok: true, queued: true });

        await createAttachmentIfContentChanged('test content', 'sequence', {
          customContentId: 'saved-id-1002',
          fromSave: true,
        });

        expect(mockRecordPublishStep).toHaveBeenCalledTimes(1);
        expect(mockRecordPublishStep).toHaveBeenCalledWith('attachment_capture_ms', expect.any(Number));
      });

      it('does NOT report capture timing for a view-time backfill (no fromSave): it is not on the publish path', async () => {
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        mockRequestConfluence.mockResolvedValue({
          ok: true,
          status: 200,
          text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-saved-4' }] })),
        });
        mockForgeRequest.mockResolvedValue({});

        await createAttachmentIfContentChanged('test content', 'sequence', {
          customContentId: 'saved-id-1003',
        });

        expect(mockRecordPublishStep).not.toHaveBeenCalled();
      });

      it('does NOT report capture timing when no PNG was produced', async () => {
        vi.mocked(captureBlob).mockRejectedValue(new Error('Conversion failed'));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);

        await createAttachmentIfContentChanged('test content', 'sequence', {
          customContentId: 'saved-id-1004',
          fromSave: true,
        });

        expect(mockRecordPublishStep).not.toHaveBeenCalled();
      });

      it('does NOT set from_save when opts.fromSave is absent', async () => {
        const mockBlob = new Blob(['test'], { type: 'image/png' });
        vi.mocked(captureBlob).mockResolvedValue(mockBlob);
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        mockRequestConfluence.mockResolvedValue({
          ok: true,
          status: 200,
          text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-saved-3' }] })),
        });
        mockForgeRequest.mockResolvedValue({});

        await createAttachmentIfContentChanged('test content', 'sequence', {
          customContentId: 'saved-id-1001',
        });

        const succeeded = mockTrackEvent.mock.calls.find(
          (c: unknown[]) => c[1] === 'attachment_upload_succeeded',
        );
        expect(succeeded).toBeDefined();
        expect(succeeded![3]).not.toHaveProperty('from_save');
      });

      it('still skips (guard) when no override AND context has no customContentId', async () => {
        const mockBlob = new Blob(['test'], { type: 'image/png' });
        vi.mocked(captureBlob).mockResolvedValue(mockBlob);
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);

        await createAttachmentIfContentChanged('test content', 'sequence');

        // Central guard short-circuits before any lookup/upload.
        expect(mockApWrapper.getAttachmentsV2).not.toHaveBeenCalled();
        expect(mockRequestConfluence).not.toHaveBeenCalled();
        const succeeded = mockTrackEvent.mock.calls.filter(
          (c: unknown[]) => c[1] === 'attachment_upload_succeeded',
        );
        expect(succeeded).toHaveLength(0);
      });
    });

    // A Connect-era macro keeps only {uuid, updatedAt} in its config. The viewer
    // renders it from the legacy content property or the uuid-titled custom
    // content, but PDF/Word/email export had no PNG to show. Its backup PNG is
    // named after the uuid, so export can find it without a customContentId.
    describe('Connect-era uuid-only macro', () => {
      const LEGACY_UUID = '0b7c1f3e-5a2d-4c8e-9f10-2a3b4c5d6e7f';
      beforeEach(() => {
        const config = { uuid: LEGACY_UUID, updatedAt: '2021-06-17T20:16:17Z' };
        mockGetContext.mockResolvedValue({ extension: { config } });
        (forgeGlobal as any).forgeContext = { extension: { config } };
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        mockForgeRequest.mockResolvedValue({});
        resetLegacyRestoredOnThisPage();
        // The viewer restored the diagram from this page's content property.
        reportLegacyContentPropertyRestored('viewer', 'graph', LEGACY_UUID, { pageId: 'page-123' });
      });

      it('uploads the backup PNG as zenuml-<uuid>.png', async () => {
        mockRequestConfluence.mockResolvedValue({
          ok: true, status: 200,
          text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-legacy-1' }] })),
        });

        await createAttachmentIfContentChanged('legacy graph xml', 'graph');

        expect(mockApWrapper.getAttachmentsV2).toHaveBeenCalledWith('page-123', {
          filename: `zenuml-${LEGACY_UUID}.png`,
        }, { throwOnHttpError: true });
        const succeeded = mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'attachment_upload_succeeded');
        expect(succeeded?.[3]).toEqual(expect.objectContaining({
          attachment_name: `zenuml-${LEGACY_UUID}.png`,
          legacy_uuid: LEGACY_UUID,
        }));
        expect(JSON.stringify(mockRequestConfluence.mock.calls)).not.toContain('zenuml-undefined.png');
      });

      it('does not hand a denied upload to the app fallback', async () => {
        mockRequestConfluence.mockResolvedValue({
          ok: false, status: 403, text: vi.fn().mockResolvedValue('Forbidden'),
        });
        mockCallRemote.mockResolvedValue({ ok: true, attachmentId: 'rescued-legacy', versionNumber: 1 });

        await createAttachmentIfContentChanged('legacy graph xml', 'graph').catch(() => undefined);

        expect(mockCallRemote).not.toHaveBeenCalledWith('/forge-upload-attachment', expect.anything(), expect.anything());
      });

      it('skips a legacy macro whose diagram could not be recovered (empty content)', async () => {
        await createAttachmentIfContentChanged('', 'graph');

        expect(mockApWrapper.getAttachmentsV2).not.toHaveBeenCalled();
        expect(captureBlob).not.toHaveBeenCalled();
      });

      it('skips when the diagram was not restored from this page (data missing: a starter example may be showing)', async () => {
        resetLegacyRestoredOnThisPage();

        await createAttachmentIfContentChanged('title Example\nA->B: starter', 'sequence');

        expect(mockApWrapper.getAttachmentsV2).not.toHaveBeenCalled();
        expect(captureBlob).not.toHaveBeenCalled();
      });

      it('skips a cross-page copy restored from another page (source may be more restricted)', async () => {
        resetLegacyRestoredOnThisPage();
        reportLegacyCustomContentByUuidRestored(LEGACY_UUID, 'viewer', 'graph', '999', true, 'page-123');

        await createAttachmentIfContentChanged('legacy graph xml', 'graph');

        expect(mockApWrapper.getAttachmentsV2).not.toHaveBeenCalled();
      });

      it('backs up a uuid-titled custom content that lives on this page', async () => {
        resetLegacyRestoredOnThisPage();
        reportLegacyCustomContentByUuidRestored(LEGACY_UUID, 'viewer', 'graph', '999', false, 'page-123');
        mockRequestConfluence.mockResolvedValue({
          ok: true, status: 200,
          text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-legacy-2' }] })),
        });

        await createAttachmentIfContentChanged('legacy graph xml', 'graph');

        expect(mockApWrapper.getAttachmentsV2).toHaveBeenCalledWith('page-123', { filename: `zenuml-${LEGACY_UUID}.png` }, { throwOnHttpError: true });
      });

      it('keeps the uuid out of custom_content_id in upload telemetry', async () => {
        mockRequestConfluence.mockResolvedValue({
          ok: true, status: 200,
          text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-legacy-3' }] })),
        });

        await createAttachmentIfContentChanged('legacy graph xml', 'graph');

        for (const call of mockTrackEvent.mock.calls) {
          expect((call[3] as Record<string, unknown> | undefined)?.custom_content_id).not.toBe(LEGACY_UUID);
        }
      });

      it('still skips a uuid that is not a UUID', async () => {
        const config = { uuid: 'undefined' };
        mockGetContext.mockResolvedValue({ extension: { config } });
        (forgeGlobal as any).forgeContext = { extension: { config } };

        await createAttachmentIfContentChanged('legacy graph xml', 'graph');

        expect(mockApWrapper.getAttachmentsV2).not.toHaveBeenCalled();
      });
    });

    // A dashboard modal ("My API Documents" → View/Edit) carries the id on
    // extension.modal, not extension.config, and has no page. Before the id
    // read was widened to resolveEffectiveCustomContentId it returned early
    // purely because the config id was empty; the page check keeps that surface
    // silent for its own reason rather than as a side effect.
    describe('page-context guard', () => {
      beforeEach(() => {
        vi.mocked(captureBlob).mockResolvedValue(new Blob(['test'], { type: 'image/png' }));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      });

      it('skips the write in a dashboard modal, which has an id but no page', async () => {
        (forgeGlobal as any).forgeContext = {
          extension: { modal: { customContentId: 'dashboard-doc-1' } },
        };
        mockApWrapper._getCurrentPageId.mockResolvedValue('');

        await createAttachmentIfContentChanged('test content', 'openapi');

        expect(mockApWrapper.getAttachmentsV2).not.toHaveBeenCalled();
        expect(mockRequestConfluence).not.toHaveBeenCalled();
        const failed = mockTrackEvent.mock.calls.filter(
          (c: unknown[]) => c[1] === 'attachment_upload_failed',
        );
        expect(failed).toHaveLength(0);
      });

      it('skips rather than throwing when the page id lookup itself fails', async () => {
        (forgeGlobal as any).forgeContext = {
          extension: { modal: { customContentId: 'dashboard-doc-2' } },
        };
        mockApWrapper._getCurrentPageId.mockRejectedValue(new Error('no page context'));

        await expect(
          createAttachmentIfContentChanged('test content', 'openapi'),
        ).resolves.toBeUndefined();
        expect(mockRequestConfluence).not.toHaveBeenCalled();
      });

      it('still writes when a page IS in context', async () => {
        (forgeGlobal as any).forgeContext = {
          extension: { config: { customContentId: 'test-uuid' }, content: { id: 'page-123' } },
        };
        mockApWrapper._getCurrentPageId.mockResolvedValue('page-123');
        mockRequestConfluence.mockResolvedValue({
          ok: true,
          status: 200,
          text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'attachment-123' }] })),
        });
        mockForgeRequest.mockResolvedValue({});

        await createAttachmentIfContentChanged('test content', 'sequence');

        expect(mockApWrapper.getAttachmentsV2).toHaveBeenCalled();
      });
    });
  });

  describe('createAttachmentIfContentChanged - PNG capture', () => {
    it('should convert iframe to PNG via postMessage', async () => {
      const mockBlob = new Blob(['png data'], { type: 'image/png' });
      const mockIframe = document.createElement('iframe');
      mockIframe.id = 'mainFrame';
      
      // Mock contentWindow using Object.defineProperty since it's read-only
      const mockPostMessage = vi.fn();
      const mockContentWindow = {
        postMessage: mockPostMessage,
        location: { href: 'http://different-origin.com' }
      };
      Object.defineProperty(mockIframe, 'contentWindow', {
        value: mockContentWindow,
        writable: false,
        configurable: true
      });
      
      document.body.appendChild(mockIframe);

      // Set up mocks for the attachment creation flow
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'attachment-123' }] }))
      });
      mockForgeRequest.mockResolvedValue({});

      // Start the function which will wait for the iframe message
      const pngPromise = createAttachmentIfContentChanged('test content');
      
      // Wait a bit for the function to set up the message listener
      await new Promise(resolve => setTimeout(resolve, 10));
      
      // Simulate message from iframe with different origin
      // The code checks: source.location.href !== window.location.href
      const mockSource = {
        location: { href: 'http://different-origin.com' }
      };
      const event = new MessageEvent('message', {
        data: { action: 'export.result', data: mockBlob },
        source: mockSource as any,
        origin: 'http://different-origin.com'
      });
      window.dispatchEvent(event);

      // Wait for the promise to resolve
      await pngPromise;

      // Verify iframe was found and postMessage was called
      expect(document.getElementById('mainFrame')).toBeTruthy();
      // postMessage is called with '*' as targetOrigin for cross-origin compatibility
      expect(mockPostMessage).toHaveBeenCalledWith({ action: 'export' }, '*');
    });

    it('should convert DOM element to PNG via html-to-image', async () => {
      const mockBlob = new Blob(['png data'], { type: 'image/png' });
      vi.mocked(captureBlob).mockResolvedValue(mockBlob);

      const mockElement = document.createElement('div');
      mockElement.className = 'screen-capture-content';
      document.body.appendChild(mockElement);

      // Test through createAttachmentIfContentChanged which calls toPng
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'attachment-123' }] }))
      });
      mockForgeRequest.mockResolvedValue({});

      await createAttachmentIfContentChanged('test content');

      expect(captureBlob).toHaveBeenCalledWith(mockElement, { backgroundColor: 'white', skipFonts: true });
    });

    it('treats a toPng (html-to-image) async rejection as a clean capture skip, not an upload failure', async () => {
      // Remove the iframe so toPng uses the html-to-image path
      document.body.innerHTML = '';
      const mockElement = document.createElement('div');
      mockElement.className = 'screen-capture-content';
      document.body.appendChild(mockElement);

      // html-to-image rejects (its offscreen image throws a DOM `error` Event —
      // the root of the `[object Event]` / non_error_thrown failures).
      vi.mocked(captureBlob).mockRejectedValue(new Error('Conversion failed'));
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);

      // toPng now AWAITs + catches the async rejection -> undefined -> ToPngError,
      // which createAttachment treats as a SKIP. It resolves, does not throw.
      await expect(createAttachmentIfContentChanged('test content')).resolves.toBeUndefined();

      // Recorded as a convert_to_png capture error — NOT a mislabeled
      // attachment_upload_failed / non_error_thrown.
      expect(mockTrackEvent).toHaveBeenCalledWith('toPng_failed', 'convert_to_png', 'error', expect.any(Object));
      expect(mockTrackEvent).toHaveBeenCalledWith('toPng', 'convert_to_png', 'export');
      const failedCalls = mockTrackEvent.mock.calls.filter((c: unknown[]) => c[1] === 'attachment_upload_failed');
      expect(failedCalls).toHaveLength(0);
      expect((window as any).createAttachmentInProgress).toBe(false);
    });

    describe('toPng_failed / toPng_timeout properties (#1061)', () => {
      function mountCaptureNode(width: number, height: number) {
        document.body.innerHTML = '';
        const el = document.createElement('div');
        el.className = 'screen-capture-content';
        Object.defineProperty(el, 'clientWidth', { value: width, configurable: true });
        Object.defineProperty(el, 'clientHeight', { value: height, configurable: true });
        document.body.appendChild(el);
        return el;
      }
      const failureProps = () => {
        const call = mockTrackEvent.mock.calls.find((c: unknown[]) => c[0] === 'toPng_failed');
        expect(call).toBeDefined();
        return call![3] as Record<string, unknown>;
      };

      it('records stage, macro type, node size, visibility and readable error text', async () => {
        mountCaptureNode(640, 0);
        const img = document.createElement('img');
        const ev = new Event('error');
        Object.defineProperty(ev, 'target', { value: img });
        vi.mocked(captureBlob).mockRejectedValue(new CaptureStageError('inline_images', ev));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);

        await createAttachmentIfContentChanged('test content', 'graph');

        expect(mockTrackEvent).toHaveBeenCalledWith('toPng_failed', 'convert_to_png', 'error', {
          capture_failure_stage: 'inline_images',
          capture_error: 'image error event',
          macro_type: 'graph',
          capture_node_width: 640,
          capture_node_height: 0,
          document_visibility: document.visibilityState,
        });
      });

      it('uses stage unknown and a readable text for an untagged raw Event', async () => {
        mountCaptureNode(10, 10);
        vi.mocked(captureBlob).mockRejectedValue(new Event('error'));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);

        await createAttachmentIfContentChanged('test content', 'mermaid');

        expect(failureProps()).toMatchObject({
          capture_failure_stage: 'unknown',
          capture_error: 'error event',
          macro_type: 'mermaid',
        });
      });

      it('never puts a URL, data URL or query string in capture_error', async () => {
        mountCaptureNode(10, 10);
        vi.mocked(captureBlob).mockRejectedValue(new Error('image https://icons.example.com/a.svg?k=v and data:image/png;base64,QUJDREVGRw== failed'));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);

        await createAttachmentIfContentChanged('test content', 'graph');

        const text = String(failureProps().capture_error);
        expect(text).not.toMatch(/example\.com|QUJD|\?|data:/);
        expect(text.length).toBeLessThanOrEqual(120);
      });

      it('reports macro_type none when the diagram type is not passed', async () => {
        mountCaptureNode(10, 10);
        vi.mocked(captureBlob).mockRejectedValue(new Error('x'));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);

        await createAttachmentIfContentChanged('test content');

        expect(failureProps().macro_type).toBe('none');
      });

      it('sends the same fields on toPng_timeout', async () => {
        vi.useFakeTimers();
        try {
          mountCaptureNode(300, 120);
          vi.mocked(captureBlob).mockImplementation(() => new Promise(() => {}));
          mockApWrapper.getAttachmentsV2.mockResolvedValue([]);

          const pending = createAttachmentIfContentChanged('test content', 'openapi');
          const flush = expect(pending).resolves.toBeUndefined();
          await vi.advanceTimersByTimeAsync(15_000);
          await flush;

          const call = mockTrackEvent.mock.calls.find((c: unknown[]) => c[0] === 'toPng_timeout');
          expect(call).toBeDefined();
          expect(call![2]).toBe('error');
          expect(call![3]).toMatchObject({
            capture_failure_stage: 'unknown',
            macro_type: 'openapi',
            capture_node_width: 300,
            capture_node_height: 120,
            document_visibility: document.visibilityState,
          });
          expect(String(call![3].capture_error)).toMatch(/did not settle/);
        } finally {
          vi.useRealTimers();
        }
      });
    });

    it('bounds a hung html-to-image toBlob() with a timeout, so the capture fails instead of hanging forever', async () => {
      vi.useFakeTimers();
      try {
        // Remove the iframe so toPng uses the html-to-image path
        document.body.innerHTML = '';
        const mockElement = document.createElement('div');
        mockElement.className = 'screen-capture-content';
        document.body.appendChild(mockElement);

        // Reproduces the lite-stg hang: toBlob()'s returned promise never
        // settles (neither resolves nor rejects).
        vi.mocked(captureBlob).mockImplementation(() => new Promise(() => {}));
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);

        const pending = createAttachmentIfContentChanged('test content');
        // Let the pending assertions below queue before advancing fake time.
        const flush = expect(pending).resolves.toBeUndefined();

        // Advance past the capture timeout — must resolve, not hang.
        await vi.advanceTimersByTimeAsync(15_000);
        await flush;

        // Timeout is recorded under its own label so it's countable separately
        // from other convert_to_png capture failures (e.g. a DOM error Event).
        expect(mockTrackEvent).toHaveBeenCalledWith('toPng_timeout', 'convert_to_png', 'error', expect.any(Object));
        expect(mockTrackEvent).toHaveBeenCalledWith('toPng', 'convert_to_png', 'export');
        const failedCalls = mockTrackEvent.mock.calls.filter((c: unknown[]) => c[1] === 'attachment_upload_failed');
        expect(failedCalls).toHaveLength(0);
        const genericFailure = mockTrackEvent.mock.calls.filter(
          (c: unknown[]) => c[0] === 'toPng_failed' && c[1] === 'convert_to_png'
        );
        expect(genericFailure).toHaveLength(0);
        // The whole point of the guard: the in-progress flag must not stay
        // stuck true, which would silently block every subsequent save.
        expect((window as any).createAttachmentInProgress).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    // ── PlantUML server-PNG fetch (fixes the ~81% [object Event] capture fail) ──
    it('PlantUML: captures the backup via the server PNG fetch, not html-to-image', async () => {
      const pngBlob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])], { type: 'image/png' });
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, blob: () => Promise.resolve(pngBlob) });
      vi.stubGlobal('fetch', fetchMock);
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: true, status: 200,
        text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-pu-1' }] })),
      });
      mockForgeRequest.mockResolvedValue({});

      await createAttachmentIfContentChanged('@startuml\nA->B\n@enduml', 'plantuml');

      // Backup came from the PlantUML PNG server — html-to-image NOT used.
      expect(fetchMock).toHaveBeenCalled();
      expect(String(fetchMock.mock.calls[0][0])).toContain('plantuml.com/plantuml/png/');
      expect(captureBlob).not.toHaveBeenCalled();
      expect(mockTrackEvent).toHaveBeenCalledWith('plantuml_server_png', 'convert_to_png', 'export');
      expect(mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'attachment_upload_succeeded')).toBeDefined();
      vi.unstubAllGlobals();
    });

    it('PlantUML: falls back to html-to-image when the server returns a non-PNG body', async () => {
      const notPng = new Blob([new Uint8Array([0x3c, 0x73, 0x76, 0x67])], { type: 'image/svg+xml' }); // "<svg"
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, blob: () => Promise.resolve(notPng) }));
      document.body.innerHTML = '';
      const el = document.createElement('div'); el.className = 'screen-capture-content'; document.body.appendChild(el);
      vi.mocked(captureBlob).mockResolvedValue(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }));
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: true, status: 200,
        text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-pu-2' }] })),
      });
      mockForgeRequest.mockResolvedValue({});

      await createAttachmentIfContentChanged('@startuml\nA->B\n@enduml', 'plantuml');

      // Server fetch rejected (non-PNG) -> fell back to the DOM capture, still uploaded.
      expect(captureBlob).toHaveBeenCalled();
      expect(mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'attachment_upload_succeeded')).toBeDefined();
      vi.unstubAllGlobals();
    });

    it('PlantUML: never hits the server when the content is not PlantUML (mismatched content/type pair)', async () => {
      // Regression: a doc converted from the default sequence template keeps
      // its ZenUML `code` field; callers passing that leftover body with
      // diagramType 'plantuml' used to fire a guaranteed-400 request at
      // plantuml.com/plantuml/png/. capturePng must skip the server fetch for
      // any body that doesn't start with @start... and go straight to the DOM
      // capture.
      const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 400, blob: () => Promise.resolve(new Blob()) });
      vi.stubGlobal('fetch', fetchMock);
      document.body.innerHTML = '';
      const el = document.createElement('div'); el.className = 'screen-capture-content'; document.body.appendChild(el);
      vi.mocked(captureBlob).mockResolvedValue(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }));
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: true, status: 200,
        text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-pu-3' }] })),
      });
      mockForgeRequest.mockResolvedValue({});

      const zenumlLeftover = 'title Order Service\nOrderController.post(payload) {\n  OrderService.create(payload)\n}';
      await createAttachmentIfContentChanged(zenumlLeftover, 'plantuml');

      // No request to the PlantUML server at all — mismatch detected up front.
      const plantumlCalls = fetchMock.mock.calls.filter((c: unknown[]) => String(c[0]).includes('plantuml.com'));
      expect(plantumlCalls).toHaveLength(0);
      expect(mockTrackEvent).toHaveBeenCalledWith('plantuml_server_png_skipped_content_mismatch', 'convert_to_png', 'warning');
      // Fell back to the DOM capture and the upload still succeeded.
      expect(captureBlob).toHaveBeenCalled();
      expect(mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'attachment_upload_succeeded')).toBeDefined();
      vi.unstubAllGlobals();
    });

    // ── ADR-0010 step 6: with the local renderer, the backup never reaches plantuml.com ──
    it('PlantUML (local renderer): rasterises the engine SVG at the PDF target width and uploads it, with no plantuml.com request', async () => {
      localStorage.setItem('plantumlRenderer', 'local');
      mockRenderPlantUmlLocally.mockResolvedValue(
        '<svg xmlns="http://www.w3.org/2000/svg" width="100px" height="50px" viewBox="0 0 100 50"><text>A</text></svg>');
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      class StubImage {
        onload: (() => void) | null = null;
        set src(_v: string) { setTimeout(() => this.onload?.(), 0); }
      }
      vi.stubGlobal('Image', StubImage);
      const sizes: number[][] = [];
      const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
        { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
      const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback) {
        sizes.push([this.width, this.height]);
        cb(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }));
      } as HTMLCanvasElement['toBlob']);
      mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
      mockRequestConfluence.mockResolvedValue({
        ok: true, status: 200,
        text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-pu-local' }] })),
      });
      mockForgeRequest.mockResolvedValue({});

      try {
        await createAttachmentIfContentChanged('@startuml\nA->B\n@enduml', 'plantuml');

        expect(fetchMock.mock.calls.filter((c: unknown[]) => String(c[0]).includes('plantuml.com'))).toHaveLength(0);
        expect(captureBlob).not.toHaveBeenCalled();
        expect(sizes).toEqual([[1400, 700]]);
        expect(mockTrackAnalyticsEvent).toHaveBeenCalledWith('plantuml_png_produced', expect.objectContaining({
          surface: 'viewer', plantuml_png_source: 'local', plantuml_png_purpose: 'backup', plantuml_png_upscaled: true,
        }));
        // The legacy server labels stay server-only.
        expect(mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'plantuml_server_png')).toBeUndefined();
        expect(mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'attachment_upload_succeeded')).toBeDefined();
      } finally {
        localStorage.removeItem('plantumlRenderer');
        getContext.mockRestore();
        toBlob.mockRestore();
        vi.unstubAllGlobals();
      }
    });

    // ── PlantUML dpi upscale (fixes pixelated small-diagram exports) ──
    describe('PlantUML dpi upscale', () => {
      /** Header-only fake PNG (not a decodable image) — enough for the IHDR-reading upscale logic. */
      function fakePng(width: number, height: number): Blob {
        const bytes = new Uint8Array(24);
        bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
        const view = new DataView(bytes.buffer);
        view.setUint32(8, 13, false);
        bytes.set([73, 72, 68, 82], 12); // 'IHDR'
        view.setUint32(16, width, false);
        view.setUint32(20, height, false);
        return new Blob([bytes], { type: 'image/png' });
      }

      beforeEach(() => {
        mockApWrapper.getAttachmentsV2.mockResolvedValue([]);
        mockRequestConfluence.mockResolvedValue({
          ok: true, status: 200,
          text: vi.fn().mockResolvedValue(JSON.stringify({ results: [{ id: 'att-pu-dpi' }] })),
        });
        mockForgeRequest.mockResolvedValue({});
      });

      it('re-fetches at a higher dpi when the natural PNG is under the target width, and uploads the upscaled result', async () => {
        // Real staging sample: a tiny 3-line diagram renders 95x129 at 96 dpi.
        const natural = fakePng(95, 129);
        const upscaled = fakePng(1400, 1900);
        const fetchMock = vi.fn()
          .mockResolvedValueOnce({ ok: true, blob: () => Promise.resolve(natural) })
          .mockResolvedValueOnce({ ok: true, blob: () => Promise.resolve(upscaled) });
        vi.stubGlobal('fetch', fetchMock);

        await createAttachmentIfContentChanged('@startuml\nA->B\n@enduml', 'plantuml');

        expect(fetchMock).toHaveBeenCalledTimes(2);
        // Second request's encoded payload differs from the first (dpi directive injected).
        expect(fetchMock.mock.calls[1][0]).not.toBe(fetchMock.mock.calls[0][0]);
        expect(mockTrackEvent).toHaveBeenCalledWith('plantuml_server_png_upscaled', 'convert_to_png', 'export');
        expect(mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'attachment_upload_succeeded')).toBeDefined();
        vi.unstubAllGlobals();
      });

      it('skips the upscale re-fetch when the natural PNG already meets the target width', async () => {
        const natural = fakePng(1500, 400); // already >= TARGET_WIDTH_PX
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, blob: () => Promise.resolve(natural) });
        vi.stubGlobal('fetch', fetchMock);

        await createAttachmentIfContentChanged('@startuml\nA->B\n@enduml', 'plantuml');

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'plantuml_server_png_upscaled')).toBeUndefined();
        vi.unstubAllGlobals();
      });

      it('skips the upscale re-fetch when the source has leading whitespace so the dpi directive would not match (no false "upscaled" event)', async () => {
        // validate.ts trims before checking @startuml, so leading whitespace
        // is storable content. withDpiDirective's regex is anchored to the
        // very first character — this content never gets the directive.
        const natural = fakePng(95, 129);
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, blob: () => Promise.resolve(natural) });
        vi.stubGlobal('fetch', fetchMock);

        await createAttachmentIfContentChanged('  @startuml\nA->B\n@enduml', 'plantuml');

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'plantuml_server_png_upscaled')).toBeUndefined();
        vi.unstubAllGlobals();
      });

      it('treats a re-fetch that comes back no wider than natural as a failed upscale, not a false success', async () => {
        const natural = fakePng(95, 129);
        // Server ignored/rejected the injected dpi directive — same size back.
        const sameSize = fakePng(95, 129);
        const fetchMock = vi.fn()
          .mockResolvedValueOnce({ ok: true, blob: () => Promise.resolve(natural) })
          .mockResolvedValueOnce({ ok: true, blob: () => Promise.resolve(sameSize) });
        vi.stubGlobal('fetch', fetchMock);

        await createAttachmentIfContentChanged('@startuml\nA->B\n@enduml', 'plantuml');

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(mockTrackEvent).toHaveBeenCalledWith('plantuml_server_png_upscale_failed', 'convert_to_png', 'warning');
        expect(mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'plantuml_server_png_upscaled')).toBeUndefined();
        expect(mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'attachment_upload_succeeded')).toBeDefined();
        vi.unstubAllGlobals();
      });

      it('falls back to the natural-size PNG when the upscale re-fetch fails, without failing the upload', async () => {
        const natural = fakePng(95, 129);
        const fetchMock = vi.fn()
          .mockResolvedValueOnce({ ok: true, blob: () => Promise.resolve(natural) })
          .mockResolvedValueOnce({ ok: false, status: 500, blob: () => Promise.resolve(new Blob()) });
        vi.stubGlobal('fetch', fetchMock);

        await createAttachmentIfContentChanged('@startuml\nA->B\n@enduml', 'plantuml');

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(mockTrackEvent).toHaveBeenCalledWith('plantuml_server_png_upscale_failed', 'convert_to_png', 'warning');
        expect(captureBlob).not.toHaveBeenCalled();
        expect(mockTrackEvent.mock.calls.find((c: unknown[]) => c[1] === 'attachment_upload_succeeded')).toBeDefined();
        vi.unstubAllGlobals();
      });
    });
  });

});
