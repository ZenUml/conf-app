import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadedBackupHome, recoveredContentId } from '@/utils/pageBackup';
import ApWrapper2, { customContentNextUrl, SEARCH_CUSTOM_CONTENT_MAX_ITEMS } from './ApWrapper2';
import { trackEvent, connectKeyOverride } from '@/utils/window';
import { forgeRequest } from '@/utils/requestUtil';
import { withResponseMeta } from '@/utils/responseMeta';
import { requestConfluence } from '@forge/bridge';

vi.mock('@/utils/window', () => ({
  trackEvent: vi.fn(),
  addonKey: 'test-addon',
  connectKeyOverride: vi.fn(() => ''),
}));

vi.mock('@/utils/requestUtil', () => ({
  forgeRequest: vi.fn(),
  loadAllPaginatedData: vi.fn(),
}));

vi.mock('@/model/globals/forgeGlobal', () => ({
  default: {
    isForge: true,
    forgeContext: null,
    zenumlRemoteBaseUrl: 'https://example.com',
  },
}));

vi.mock('@forge/bridge', () => ({
  requestConfluence: vi.fn(),
}));

const assertCanEditPageForWrite = vi.hoisted(() => vi.fn());
vi.mock('@/features/titleDraft/canEdit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/titleDraft/canEdit')>()),
  assertCanEditPageForWrite,
}));

vi.mock('@/model/page/AtlasPage', () => ({
  AtlasPage: vi.fn().mockImplementation(() => ({
    getPageId: vi.fn().mockResolvedValue('456'),
    countMacros: vi.fn().mockResolvedValue(1),
    // Failure-aware variant behind countMacrosReferencing: `undefined` = the
    // page ADF could not be read (see AtlasPage.macrosOrNull).
    countMacrosOrUnknown: vi.fn().mockResolvedValue(1),
  })),
}));

function buildContent(versionNumber = 5) {
  return {
    id: '123',
    type: 'ac:com.zenuml.confluence-addon:zenuml-content-sequence',
    status: 'current',
    pageId: '456',
    title: 'Test Diagram',
    body: { raw: { value: '{}' } },
    spaceId: '789',
    authorId: 'user1',
    createdAt: '2026-01-01',
    version: { number: versionNumber, createdAt: '2026-01-01', authorId: 'user1' },
    value: { code: 'A.method', diagramType: 'sequence' } as any,
  };
}

function buildDiagram() {
  return {
    code: 'A.method',
    diagramType: 'sequence',
    title: 'Test',
  } as any;
}

describe('ApWrapper2', () => {
  let wrapper: ApWrapper2;

  beforeEach(() => {
    vi.clearAllMocks();
    // orphanRecoveryMemo remembers probe outcomes in localStorage; start each
    // test without one so a memo from an earlier test does not skip a probe.
    localStorage.clear();
    wrapper = new ApWrapper2();
  });

  describe('getCurrentSpace in the page-banner iframe', () => {
    afterEach(async () => {
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).forgeContext = null;
    });

    it('does not hand out the previous space after an SPA navigation', async () => {
      // The admin probe feeds this to SpaceAdminResolver, which prefers `id`. A
      // stale id would list the previous space's admins and record the verdict
      // under the new space's key.
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).forgeContext = {
        extension: {
          type: 'confluence:pageBanner',
          space: { key: 'SD', id: '65802' },
          content: { id: '200' },
          location: 'https://example-tenant.atlassian.net/wiki/spaces/~abc/pages/200/Title',
        },
      };
      await expect(wrapper.getCurrentSpace()).resolves.toEqual({ key: '~abc' });
    });
  });

  describe('getMacroContentTypes', () => {
    it('returns the fully-qualified custom-content types for both diagram macros', () => {
      const types = wrapper.getMacroContentTypes();
      expect(types).toHaveLength(2);
      expect(types[0].endsWith(':zenuml-content-sequence')).toBe(true);
      expect(types[1].endsWith(':zenuml-content-graph')).toBe(true);
    });

    it('returns the actual Diagramly storage type', async () => {
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).isDiagramly = true;
      try {
        expect(wrapper.getMacroContentTypes()).toEqual([
          'ac:gptdock-confluence:gpt-custom-content-key',
        ]);
      } finally {
        (forgeGlobalMod.default as any).isDiagramly = false;
      }
    });

    // Regression (#403): the AsyncAPI variant registers only `async-api-doc`.
    // getMacroContentTypes() fell through to the lite/full pair, so MacroMetrics
    // asked the V2 space endpoint for ac:my-api:zenuml-content-sequence/-graph
    // and Confluence answered 400 "Unsupported value for type".
    it('returns only the registered async-api-doc type on the AsyncAPI variant', async () => {
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).isAsyncApi = true;
      try {
        expect(wrapper.getMacroContentTypes()).toEqual(['ac:my-api:async-api-doc']);
      } finally {
        (forgeGlobalMod.default as any).isAsyncApi = false;
      }
    });

    // A development environment deployed with its own Connect key registers
    // its types under that key; the variant's fixed key would name types this
    // install does not own (docs/reference/dev-connect-key.md).
    it('uses the build-time Connect key override for every type when one is set', async () => {
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).isLite = true;
      vi.mocked(connectKeyOverride).mockReturnValue('com.zenuml.confluence-addon-lite-alt');
      try {
        expect(wrapper.getMacroContentTypes()).toEqual([
          'ac:com.zenuml.confluence-addon-lite-alt:zenuml-content-sequence',
          'ac:com.zenuml.confluence-addon-lite-alt:zenuml-content-graph',
        ]);
        expect(wrapper.getCustomContentType()).toBe('ac:com.zenuml.confluence-addon-lite-alt:zenuml-content-sequence');
      } finally {
        vi.mocked(connectKeyOverride).mockReset();
        vi.mocked(connectKeyOverride).mockReturnValue('');
        (forgeGlobalMod.default as any).isLite = false;
      }
    });

    it('keeps the lite prefix with the sequence + graph pair on Lite', async () => {
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).isLite = true;
      try {
        expect(wrapper.getMacroContentTypes()).toEqual([
          'ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence',
          'ac:com.zenuml.confluence-addon-lite:zenuml-content-graph',
        ]);
      } finally {
        (forgeGlobalMod.default as any).isLite = false;
      }
    });
  });

  describe('every diagram write — page edit permission', () => {
    const setAccount = async (ctx: any) => {
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).forgeContext = ctx;
    };
    beforeEach(() => assertCanEditPageForWrite.mockReset());
    afterEach(() => setAccount(null));

    it('an update asks about the page that holds the diagram, before the write', async () => {
      await setAccount({ accountId: 'acct-1' });
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: '123', version: { number: 6 } });
      await wrapper.updateCustomContentV2(buildContent(5), buildDiagram());
      expect(assertCanEditPageForWrite).toHaveBeenCalledWith('456', 'acct-1');
      expect(assertCanEditPageForWrite.mock.invocationCallOrder[0])
        .toBeLessThan(vi.mocked(forgeRequest).mock.invocationCallOrder[0]);
    });

    it('writes nothing when the user cannot edit the page', async () => {
      const { NoPageEditPermissionError } = await import('@/features/titleDraft/canEdit');
      assertCanEditPageForWrite.mockRejectedValueOnce(new NoPageEditPermissionError());
      await expect(wrapper.updateCustomContentV2(buildContent(5), buildDiagram()))
        .rejects.toBeInstanceOf(NoPageEditPermissionError);
      expect(forgeRequest).not.toHaveBeenCalled();
    });

    it('does not fall back to creating a new diagram when the update is refused', async () => {
      const { NoPageEditPermissionError } = await import('@/features/titleDraft/canEdit');
      vi.mocked(forgeRequest).mockResolvedValueOnce(buildContent(5)); // existence check
      assertCanEditPageForWrite.mockRejectedValueOnce(new NoPageEditPermissionError());
      await expect(wrapper.saveCustomContentV2('123', buildDiagram()))
        .rejects.toBeInstanceOf(NoPageEditPermissionError);
      const writes = vi.mocked(forgeRequest).mock.calls.filter(([, method]) => method === 'PUT' || method === 'POST');
      expect(writes).toEqual([]);
    });

    it('a background-sync write (putCustomContentAtVersion) is gated too', async () => {
      await setAccount({ accountId: 'acct-1' });
      const { NoPageEditPermissionError } = await import('@/features/titleDraft/canEdit');
      assertCanEditPageForWrite.mockRejectedValueOnce(new NoPageEditPermissionError());
      await expect(wrapper.putCustomContentAtVersion(buildContent(5) as any, buildDiagram(), 6))
        .rejects.toBeInstanceOf(NoPageEditPermissionError);
      expect(assertCanEditPageForWrite).toHaveBeenCalledWith('456', 'acct-1');
      expect(forgeRequest).not.toHaveBeenCalled();
    });

    it('a create asks about the page it creates under, and creates nothing on "no"', async () => {
      await setAccount({ accountId: 'acct-1', extension: { content: { id: '777', type: 'page' } } });
      const { NoPageEditPermissionError } = await import('@/features/titleDraft/canEdit');
      assertCanEditPageForWrite.mockRejectedValueOnce(new NoPageEditPermissionError());
      vi.spyOn(wrapper as any, '_getCurrentPageId').mockResolvedValue('777');
      await expect(wrapper.createCustomContentV2(buildDiagram()))
        .rejects.toBeInstanceOf(NoPageEditPermissionError);
      expect(assertCanEditPageForWrite).toHaveBeenCalledWith('777', 'acct-1');
      const writes = vi.mocked(forgeRequest).mock.calls.filter(([, method]) => method === 'POST');
      expect(writes).toEqual([]);
    });

    it('a create drops the Lite record, so a copy of a converted diagram is credited to whoever made it', async () => {
      await setAccount({ accountId: 'acct-1' });
      vi.spyOn(wrapper as any, '_getCurrentPageId').mockResolvedValue('777');
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: 'new', version: { number: 1 } });
      await wrapper.createCustomContentV2({ ...buildDiagram(), liteSource: { authorId: 'maker' } } as any);
      const post = vi.mocked(forgeRequest).mock.calls.find(([, method]) => method === 'POST')!;
      expect(JSON.parse((post[2] as any).body.value)).not.toHaveProperty('liteSource');
    });

    it('a read is never gated', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: '123' });
      await wrapper.request('/api/v2/custom-content/123?body-format=raw');
      expect(assertCanEditPageForWrite).not.toHaveBeenCalled();
    });
  });

  it('writes the restore comment in the new custom content version', async () => {
    vi.mocked(forgeRequest).mockResolvedValueOnce({ id: '123', version: { number: 6 } });
    await wrapper.putCustomContentAtVersion(buildContent(5) as any, buildDiagram(), 6, 'Restore note');
    expect(forgeRequest).toHaveBeenCalledWith('/wiki/api/v2/custom-content/123', 'PUT',
      expect.objectContaining({ version: { number: 6, message: 'Restore note' } }));
  });

  describe('updateCustomContentV2', () => {
    it('should succeed on first attempt and track update event', async () => {
      const content = buildContent(5);
      const diagram = buildDiagram();
      const mockResponse = { id: '123', version: { number: 6 } };

      vi.mocked(forgeRequest).mockResolvedValueOnce(mockResponse);

      const result = await wrapper.updateCustomContentV2(content, diagram);

      expect(result).toEqual(mockResponse);
      expect(forgeRequest).toHaveBeenCalledTimes(1);
      expect(forgeRequest).toHaveBeenCalledWith(
        '/wiki/api/v2/custom-content/123',
        'PUT',
        expect.objectContaining({ version: { number: 6 } })
      );
      expect(trackEvent).toHaveBeenCalledWith('"123"', 'update_custom_content', 'info');
    });

    it('normalises pasted non-breaking spaces in mermaidCode before persisting', async () => {
      // U+00A0 arrives via rich-text paste and makes mermaid's Langium
      // grammars unparseable, so the stored body must not carry it forward.
      const content = buildContent(5);
      const diagram = {
        id: '123',
        title: 'Pets',
        diagramType: 'mermaid',
        mermaidCode: `pie title Pets\n\u00A0\u00A0"Dogs" : 386`,
      } as any;
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: '123', version: { number: 6 } });

      await wrapper.updateCustomContentV2(content, diagram);

      const payload = vi.mocked(forgeRequest).mock.calls[0][2] as any;
      const serializedBody = JSON.parse(payload.body.value);
      expect(serializedBody.mermaidCode).toBe('pie title Pets\n  "Dogs" : 386');
    });

    it('strips stale compressed flag when updating a graph body with plain XML', async () => {
      const content = buildContent(5);
      const diagram = {
        id: '123',
        title: 'Graph',
        diagramType: 'graph',
        graphXml: '<mxfile><diagram /></mxfile>',
        compressed: true,
      } as any;
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: '123', version: { number: 6 } });

      await wrapper.updateCustomContentV2(content, diagram);

      const payload = vi.mocked(forgeRequest).mock.calls[0][2] as any;
      const serializedBody = JSON.parse(payload.body.value);
      expect(serializedBody.graphXml).toBe('<mxfile><diagram /></mxfile>');
      expect(serializedBody.compressed).toBeUndefined();
    });

    it('persists the independent Board XML alongside the legacy Diagram XML', async () => {
      const content = buildContent(5);
      const diagram = {
        id: '123',
        title: 'Graph',
        diagramType: 'graph',
        graphXml: '<mxfile><diagram name="Diagram" /></mxfile>',
        boardGraphXml: '<mxfile><diagram name="Board" /></mxfile>',
      } as any;
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: '123', version: { number: 6 } });

      await wrapper.updateCustomContentV2(content, diagram);

      const payload = vi.mocked(forgeRequest).mock.calls[0][2] as any;
      const serializedBody = JSON.parse(payload.body.value);
      expect(serializedBody.graphXml).toContain('Diagram');
      expect(serializedBody.boardGraphXml).toContain('Board');
    });

    it('should retry on version conflict and succeed', async () => {
      const content = buildContent(5);
      const diagram = buildDiagram();
      const versionConflictError = new Error(
        'BAD_REQUEST: Version must be incremented when updating a ac:com.zenuml.confluence-addon:zenuml-content-sequence. Current Version: 5. Provided version: 5'
      );
      const freshContent = { version: { number: 5 } };
      const mockRetryResponse = { id: '123', version: { number: 6 } };

      vi.mocked(forgeRequest)
        .mockRejectedValueOnce(versionConflictError) // first PUT fails
        .mockResolvedValueOnce(freshContent)           // GET fresh version
        .mockResolvedValueOnce(mockRetryResponse);    // retry PUT succeeds

      const result = await wrapper.updateCustomContentV2(content, diagram);

      expect(result).toEqual(mockRetryResponse);
      expect(forgeRequest).toHaveBeenCalledTimes(3);

      // Verify retry PUT uses fresh version (5 + 1 = 6)
      expect(forgeRequest).toHaveBeenNthCalledWith(3,
        '/wiki/api/v2/custom-content/123',
        'PUT',
        expect.objectContaining({ version: { number: 6 } })
      );

      // Verify conflict retry event was tracked
      expect(trackEvent).toHaveBeenCalledWith(
        'save_conflict_retry', 'save_conflict_retry', 'info',
        expect.objectContaining({ content_id: '123' })
      );
    });

    it('should track structured error event on non-version-conflict failure', async () => {
      const content = buildContent(5);
      const diagram = buildDiagram();
      const httpError = Object.assign(new Error('Permission denied'), { status: 403 });

      vi.mocked(forgeRequest).mockRejectedValueOnce(httpError);

      await expect(wrapper.updateCustomContentV2(content, diagram)).rejects.toThrow('Permission denied');

      expect(trackEvent).toHaveBeenCalledWith(
        'update_custom_content_error', 'update_custom_content_error', 'error',
        expect.objectContaining({ error_message: expect.any(String), http_status: 403 })
      );
    });

    it('should track structured error event when retry also fails', async () => {
      const content = buildContent(5);
      const diagram = buildDiagram();
      const versionConflictError = new Error('Version must be incremented');
      const retryError = Object.assign(new Error('Server error'), { status: 500 });
      const freshContent = { version: { number: 7 } };

      vi.mocked(forgeRequest)
        .mockRejectedValueOnce(versionConflictError) // first PUT fails
        .mockResolvedValueOnce(freshContent)           // GET fresh version
        .mockRejectedValueOnce(retryError);            // retry PUT also fails

      await expect(wrapper.updateCustomContentV2(content, diagram)).rejects.toThrow('Server error');

      expect(trackEvent).toHaveBeenCalledWith(
        'update_custom_content_error', 'update_custom_content_error', 'error',
        expect.objectContaining({ error_message: 'Server error', http_status: 500 })
      );
    });

    it('omits http_status when the error has no status (rule N8: never the string unknown)', async () => {
      const content = buildContent(5);
      const diagram = buildDiagram();
      const errorWithoutStatus = new Error('Something went wrong');

      vi.mocked(forgeRequest).mockRejectedValueOnce(errorWithoutStatus);

      await expect(wrapper.updateCustomContentV2(content, diagram)).rejects.toThrow();

      expect(trackEvent).toHaveBeenCalledWith(
        'update_custom_content_error', 'update_custom_content_error', 'error',
        expect.objectContaining({ error_message: 'Something went wrong' })
      );
      const props = vi.mocked(trackEvent).mock.calls.find(([, action]) => action === 'update_custom_content_error')![3] as Record<string, unknown>;
      expect(props).not.toHaveProperty('http_status');
    });

    // docs/analytics/property-naming.md G4: free-text error is error_message, not detail.
    it('create_custom_content_no_id sends the cause as error_message', () => {
      expect(() => (wrapper as any).assertSavedCustomContent({ errors: [{ status: 400 }] }, 'create')).toThrow();
      const call = vi.mocked(trackEvent).mock.calls.find(([, action]) => action === 'create_custom_content_no_id')!;
      const props = call[3] as Record<string, unknown>;
      expect(typeof props.error_message).toBe('string');
      expect(props.error_message).toContain('"status":400');
      expect(props).not.toHaveProperty('detail');
    });

    it('save_existence_check_failed sends the fetch detail as error_message', async () => {
      vi.spyOn(wrapper as any, 'fetchCustomContentByIdV2WithStatus').mockResolvedValueOnce({ status: 'other_error', errorDetail: 'HTTP 429' });
      await expect(wrapper.saveCustomContentV2('cc-1', buildDiagram())).rejects.toThrow(/existence check/);
      const call = vi.mocked(trackEvent).mock.calls.find(([, action]) => action === 'save_existence_check_failed')!;
      expect(call[3]).toEqual({ custom_content_id: 'cc-1', error_message: 'HTTP 429' });
    });

    // Regression: 2026-08 update_custom_content_error incident (issue #500). A macro
    // whose backing custom content is in Confluence trash reports status
    // 'trashed'; echoing that into the PUT triggered 400 INVALID_REQUEST_BODY and
    // the user's edit could never persist. The update must coerce it to 'current'.
    it('coerces a trashed backing-content status to current on the update PUT', async () => {
      const content = { ...buildContent(5), status: 'trashed' } as any;
      const diagram = buildDiagram();
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: '123', version: { number: 6 } });

      await wrapper.updateCustomContentV2(content, diagram);

      const payload = vi.mocked(forgeRequest).mock.calls[0][2] as any;
      expect(payload.status).toBe('current'); // never 'trashed'
    });

    // Verified live on staging: the update endpoint accepts ONLY 'current'
    // ("CustomContentUpdateAllowedStatus is one of [CURRENT]"), so 'draft' must
    // be coerced too — not preserved.
    it('coerces a draft status to current on the update PUT', async () => {
      const content = { ...buildContent(5), status: 'draft' } as any;
      const diagram = buildDiagram();
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: '123', version: { number: 6 } });

      await wrapper.updateCustomContentV2(content, diagram);

      const payload = vi.mocked(forgeRequest).mock.calls[0][2] as any;
      expect(payload.status).toBe('current');
    });

    it('sends current for an already-current record (unchanged path)', async () => {
      const content = { ...buildContent(5), status: 'current' } as any;
      const diagram = buildDiagram();
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: '123', version: { number: 6 } });

      await wrapper.updateCustomContentV2(content, diagram);

      const payload = vi.mocked(forgeRequest).mock.calls[0][2] as any;
      expect(payload.status).toBe('current');
    });

    // The failure class the incident dashboard could not segment: the API returns
    // HTTP-200 with an { errors: [...] } envelope, so the status/code live in the
    // body, not on an HTTP error. They must reach the tracked event.
    it('surfaces the Atlassian error envelope status/code on the tracked error', async () => {
      const content = buildContent(5);
      const diagram = buildDiagram();
      vi.mocked(forgeRequest).mockResolvedValueOnce({
        errors: [{ status: 400, code: 'INVALID_REQUEST_BODY', title: "Provided value {trashed} for 'status' is not the correct type" }],
      });

      await expect(wrapper.updateCustomContentV2(content, diagram)).rejects.toThrow(/no usable customContentId/);

      expect(trackEvent).toHaveBeenCalledWith(
        'update_custom_content_error', 'update_custom_content_error', 'error',
        expect.objectContaining({ http_status: 400, error_code: 'INVALID_REQUEST_BODY' })
      );
    });
  });

  describe('getCustomContentByIdV2', () => {
    // ZEN-1170 regression. Reproduced on lite-dev 2026-05-22 by creating a
    // page whose graph macro pointed at customContentId 999999999998 (which
    // does not exist). Direct evidence (private/zen-1170/repro-defect-2.mjs):
    //   GET /api/v2/custom-content/<id>?body-format=raw → HTTP 404
    //   Response body: {"errors":[{"status":404,"code":"NOT_FOUND", ...}]}
    //   Forge bridge parses .json() regardless of status, so the wrapper
    //   received the truthy { errors: [...] } object and crashed with
    //   "TypeError: Cannot read properties of undefined (reading 'raw')" at
    //   getCustomContentByIdV2 → iframe height collapsed to 0 px.
    it('returns the parsed diagram value on success', async () => {
      const apiResponse = {
        id: '321',
        body: { raw: { value: JSON.stringify({ code: 'A.method', diagramType: 'sequence' }) } },
      };
      vi.mocked(forgeRequest).mockResolvedValueOnce(apiResponse);

      const result = await wrapper.getCustomContentByIdV2('321');

      expect(result?.id).toBe('321');
      expect(result?.value?.code).toBe('A.method');
      expect(forgeRequest).toHaveBeenCalledWith(
        '/wiki/api/v2/custom-content/321?body-format=raw',
        'GET',
        undefined,
      );
    });

    // Who edited the diagram is extra information. Confluence refusing it must
    // not be able to stop the diagram, so the read does not ask for it.
    it('reads the diagram without its versions, so a refusal of those cannot block it', async () => {
      vi.mocked(forgeRequest).mockImplementation(async (url: string) => url.includes('include-versions')
        ? { errors: [{ status: 400, code: 'INVALID_REQUEST_PARAMETER', title: 'include-versions' }] }
        : { id: '321', body: { raw: { value: JSON.stringify({ code: 'A.method', diagramType: 'sequence' }) } } });

      expect((await wrapper.getCustomContentByIdV2('321'))?.value?.code).toBe('A.method');
      expect((await (wrapper as any).fetchCustomContentByIdV2WithStatus('321')).status).toBe('ok');
      expect(await wrapper.getCustomContentRawById('321')).toHaveProperty('body');
      for (const [url] of vi.mocked(forgeRequest).mock.calls) expect(url).not.toContain('include-versions');
    });

    it('returns undefined when the v2 API responds 404 with an errors array', async () => {
      // Exact body shape captured from lite-dev on 2026-05-22.
      vi.mocked(forgeRequest).mockResolvedValueOnce({
        errors: [{ status: 404, code: 'NOT_FOUND', title: 'Custom content with id not found: [999999999998]', detail: null }],
      });

      const result = await wrapper.getCustomContentByIdV2('999999999998');

      expect(result).toBeUndefined();
    });

    it('returns undefined when body.raw.value is missing (any non-success shape)', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: '999' });

      const result = await wrapper.getCustomContentByIdV2('999');

      expect(result).toBeUndefined();
    });

    // load_custom_content_v2_missing used to carry only the content id, so
    // the stream could not be split into "really gone" vs "Confluence failed".
    it('records not_found with the structured status and code on a strict 404', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({
        errors: [{ status: 404, code: 'NOT_FOUND', title: 'Not Found' }],
      });

      await wrapper.getCustomContentByIdV2('77');

      expect(trackEvent).toHaveBeenCalledWith('77', 'load_custom_content_v2_missing', 'warning', {
        load_status: 'not_found',
        error_class: 'structured',
        instance_nonce: expect.any(String),
        http_status: 404,
        error_code: 'NOT_FOUND',
      });
    });

    // A 404 on a copied page (the macro still points at the source page's
    // custom content) could not be told from any other 404: the event had no
    // host page. `page_id` is the page the macro is rendered on.
    it('adds the host page id to the missing event when the Forge context has one', async () => {
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).forgeContext = { extension: { content: { id: 4242 } } };
      try {
        vi.mocked(forgeRequest).mockResolvedValueOnce({
          errors: [{ status: 404, code: 'NOT_FOUND', title: 'Not Found' }],
        });

        await wrapper.getCustomContentByIdV2('80');

        expect(trackEvent).toHaveBeenCalledWith('80', 'load_custom_content_v2_missing', 'warning', {
          load_status: 'not_found',
          error_class: 'structured',
          instance_nonce: expect.any(String),
          http_status: 404,
          error_code: 'NOT_FOUND',
          page_id: '4242',
        });
      } finally {
        (forgeGlobalMod.default as any).forgeContext = null;
      }
    });

    it('records the owner page of a loaded custom content for macro_viewed', async () => {
      const renderPerf = await import('@/utils/analytics/renderPerf');
      renderPerf._resetForTesting();
      vi.mocked(forgeRequest).mockResolvedValueOnce({
        id: '81',
        pageId: 9001,
        body: { raw: { value: JSON.stringify({ diagramType: 'mermaid', mermaidCode: 'graph TD; A-->B' }) } },
      });

      await wrapper.getCustomContentByIdV2('81', { copyCheckMode: 'cross-page-only' });

      expect(renderPerf.getTimings().content_page_id).toBe('9001');
    });

    it('records other_error for a structured non-404 error', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({
        errors: [{ status: 403, code: 'PERMISSION_DENIED', title: 'Forbidden' }],
      });

      await wrapper.getCustomContentByIdV2('78');

      expect(trackEvent).toHaveBeenCalledWith('78', 'load_custom_content_v2_missing', 'warning', {
        load_status: 'other_error',
        error_class: 'structured',
        instance_nonce: expect.any(String),
        http_status: 403,
        error_code: 'PERMISSION_DENIED',
      });
    });

    it('records other_error / malformed for a body without body.raw.value', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: '79' });

      await wrapper.getCustomContentByIdV2('79');

      expect(trackEvent).toHaveBeenCalledWith('79', 'load_custom_content_v2_missing', 'warning', {
        load_status: 'other_error',
        error_class: 'malformed',
        instance_nonce: expect.any(String),
      });
    });
  });

  // ZEN-1170 telemetry. When getCustomContentByIdV2 returns undefined the
  // viewer falls through to NULL_DIAGRAM (PR #115); we probe the page's
  // own custom-content children for a body whose embedded `id` matches the
  // orphan id, so we can report fleet-wide recoverability *before* shipping
  // any auto-repair logic. Read-only — no writes, no recovery yet.
  describe('probeOrphanRecovery', () => {
    const orphanId = '3916300417';
    const pageId = '5553291265';
    // Mirrors getCustomContentTypePrefix() under the spec's forgeGlobal mock
    // (isDiagramly=false, isLite=false). The probe queries BOTH types so a
    // Connect-era graph orphan (saved under zenuml-content-graph) is found
    // even when the current entry is the sequence path.
    const sequenceType = 'ac:com.zenuml.confluence-addon:zenuml-content-sequence';
    const graphType = 'ac:com.zenuml.confluence-addon:zenuml-content-graph';

    function childWith(id: string, bodyId: string) {
      return {
        id,
        body: { raw: { value: JSON.stringify({ id: bodyId, code: 'A.method', diagramType: 'sequence' }) } },
      };
    }

    const emptyPage = { results: [] };

    it('reports recoverable when a sequence-type child body.id matches the orphan id', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({
          results: [
            childWith('5553291584', 'unrelated-id'),
            childWith('5553291585', orphanId),
          ],
        })
        .mockResolvedValueOnce(emptyPage);

      const result = await wrapper.probeOrphanRecovery(pageId, orphanId);

      expect(result.recoverable).toBe(true);
      expect(result.candidateCount).toBe(1);
      expect(result.pageChildrenTotal).toBe(2);
      expect(result.probeError).toBeUndefined();
      expect(forgeRequest).toHaveBeenCalledWith(
        `/wiki/api/v2/pages/${pageId}/custom-content?type=${encodeURIComponent(sequenceType)}&body-format=raw&limit=250`,
        'GET',
        undefined,
      );
      expect(forgeRequest).toHaveBeenCalledWith(
        `/wiki/api/v2/pages/${pageId}/custom-content?type=${encodeURIComponent(graphType)}&body-format=raw&limit=250`,
        'GET',
        undefined,
      );
    });

    // Customer ZEN-1170: example-tenant page 5553291265 had orphan child CC
    // 5553291585 stored under the legacy `zenuml-content-graph` type. A
    // sequence-only probe would have reported recoverable=false on the
    // single case we already know is fixable. This test guards against
    // that regression.
    it('reports recoverable for a Connect-era graph-type orphan (customer scenario)', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(emptyPage)
        .mockResolvedValueOnce({
          results: [childWith('5553291585', orphanId)],
        });

      const result = await wrapper.probeOrphanRecovery(pageId, orphanId);

      expect(result.recoverable).toBe(true);
      expect(result.candidateCount).toBe(1);
      expect(result.pageChildrenTotal).toBe(1);
    });

    it('reports not recoverable when no child body.id matches across either type', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({
          results: [
            childWith('a', 'x'),
            childWith('b', 'y'),
            childWith('c', 'z'),
          ],
        })
        .mockResolvedValueOnce(emptyPage);

      const result = await wrapper.probeOrphanRecovery(pageId, orphanId);

      expect(result.recoverable).toBe(false);
      expect(result.candidateCount).toBe(0);
      expect(result.pageChildrenTotal).toBe(3);
    });

    it('reports not recoverable with zero children for an empty page', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(emptyPage)
        .mockResolvedValueOnce(emptyPage);

      const result = await wrapper.probeOrphanRecovery(pageId, orphanId);

      expect(result.recoverable).toBe(false);
      expect(result.candidateCount).toBe(0);
      expect(result.pageChildrenTotal).toBe(0);
    });

    it('reports probe_failed when any listing API responds with an errors array', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(emptyPage)
        .mockResolvedValueOnce({
          errors: [{ status: 403, code: 'FORBIDDEN', title: 'Access denied', detail: null }],
        });

      const result = await wrapper.probeOrphanRecovery(pageId, orphanId);

      expect(result.recoverable).toBe('probe_failed');
      expect(result.probeError).toContain('FORBIDDEN');
    });

    it('reports probe_failed when forgeRequest throws', async () => {
      vi.mocked(forgeRequest).mockRejectedValueOnce(new Error('network down'));

      const result = await wrapper.probeOrphanRecovery(pageId, orphanId);

      expect(result.recoverable).toBe('probe_failed');
      expect(result.probeError).toContain('network down');
    });

    it('counts but does not match children with malformed body JSON', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({
          results: [
            { id: 'a', body: { raw: { value: 'not-json' } } },
            childWith('b', orphanId),
          ],
        })
        .mockResolvedValueOnce(emptyPage);

      const result = await wrapper.probeOrphanRecovery(pageId, orphanId);

      expect(result.recoverable).toBe(true);
      expect(result.candidateCount).toBe(1);
      expect(result.pageChildrenTotal).toBe(2);
    });

    it('flags truncated when results hit the limit and a next link exists', async () => {
      const results = Array.from({ length: 250 }, (_, i) => childWith(`c${i}`, 'noop'));
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({
          results,
          _links: { next: '/wiki/api/v2/pages/.../custom-content?cursor=...' },
        })
        .mockResolvedValueOnce(emptyPage);

      const result = await wrapper.probeOrphanRecovery(pageId, orphanId);

      expect(result.truncated).toBe(true);
      expect(result.pageChildrenTotal).toBe(250);
    });
  });

  // ZEN-1170 Defect 2b. The viewer's referenced customContentId is dead
  // (404, deleted, restricted) but a sibling custom content on the same page
  // has `body.id` matching the orphan id — the surviving copy from a
  // historical cross-page-copy → dedupe flow. loadCustomContentWithOrphanRecovery
  // composes direct fetch + probe + recovery-fetch into one call.
  describe('loadCustomContentWithOrphanRecovery', () => {
    const orphanId = '3916300417';
    const recoveredId = '5553291585';
    const pageId = '5553291265';

    function childWith(id: string, bodyId: string) {
      return {
        id,
        body: { raw: { value: JSON.stringify({ id: bodyId, code: 'A.method', diagramType: 'sequence' }) } },
      };
    }

    function happyCustomContent(id: string) {
      return {
        id,
        pageId,
        body: { raw: { value: JSON.stringify({ code: 'B.method', diagramType: 'sequence' }) } },
      };
    }

    // 404 investigation: a 404 that does not persist. The page has no sibling, so
    // "no candidate" is remembered, but the next load must still ask by id.
    it('serves the diagram on the next load when a 404 did not persist', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
        .mockResolvedValueOnce({ results: [] })
        .mockResolvedValueOnce({ results: [] })
        .mockResolvedValueOnce(happyCustomContent('123'));

      const first = await wrapper.loadCustomContentWithOrphanRecovery(pageId, '123');
      const second = await wrapper.loadCustomContentWithOrphanRecovery(pageId, '123');

      expect(first.customContent).toBeUndefined();
      expect(first.directFetchStatus).toBe('not_found');
      expect(second.customContent?.id).toBe('123');
    });

    it('returns the requested CC directly on happy path (no recovery)', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce(happyCustomContent('123'));

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, '123');

      expect(result.customContent?.id).toBe('123');
      expect(result.recoveredFromOrphanId).toBeUndefined();
      expect(result.probeResult).toBeUndefined();
      expect(vi.mocked(forgeRequest).mock.calls.length).toBe(1);
    });

    // conf-app#320: a macro whose stored customContentId is the string
    // "undefined" (broken save writeback) must NOT trigger a doomed
    // GET /custom-content/undefined — short-circuit to not_found so the caller
    // falls through to the uuid legacy fallback.
    it.each(['undefined', 'null', ''])(
      'short-circuits an invalid stored id %j without any network call',
      async (badId) => {
        const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, badId);

        expect(result.customContent).toBeUndefined();
        expect(result.directFetchStatus).toBe('not_found');
        expect(result.probeResult).toBeUndefined();
        expect(vi.mocked(forgeRequest)).not.toHaveBeenCalled();
      },
    );

    it('recovers a single page-child whose body.id matches the orphan id', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
        .mockResolvedValueOnce({ results: [childWith(recoveredId, orphanId)] })
        .mockResolvedValueOnce({ results: [] })
        .mockResolvedValueOnce(happyCustomContent(recoveredId));

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.customContent?.id).toBe(recoveredId);
      expect(result.recoveredFromOrphanId).toBe(orphanId);
      // Its backups are named after the lost id but follow the page of the copy.
      expect(loadedBackupHome(orphanId)).toEqual({ id: String(result.customContent!.pageId), kind: 'page' });
      expect(recoveredContentId(orphanId)).toBe(String(result.customContent!.id));
      expect(result.probeResult?.recoverable).toBe(true);
      expect(result.probeResult?.candidateCount).toBe(1);
    });

    it('does not recover when probe finds multiple matching candidates (ambiguous)', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
        .mockResolvedValueOnce({ results: [childWith('aaa', orphanId), childWith('bbb', orphanId)] })
        .mockResolvedValueOnce({ results: [] });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.customContent).toBeUndefined();
      expect(result.recoveredFromOrphanId).toBeUndefined();
      expect(result.probeResult?.candidateCount).toBe(2);
    });

    it('returns undefined when probe finds no candidates', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
        .mockResolvedValueOnce({ results: [] })
        .mockResolvedValueOnce({ results: [] });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.customContent).toBeUndefined();
      expect(result.recoveredFromOrphanId).toBeUndefined();
      expect(result.probeResult?.recoverable).toBe(false);
    });

    it('returns undefined and surfaces the probe error when the listing API fails', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
        .mockResolvedValueOnce({ errors: [{ status: 403, code: 'FORBIDDEN' }] })
        .mockResolvedValueOnce({ results: [] });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.customContent).toBeUndefined();
      expect(result.recoveredFromOrphanId).toBeUndefined();
      expect(result.probeResult?.recoverable).toBe('probe_failed');
    });

    it('returns undefined when the recovered-CC fetch itself fails (race/permission edge)', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
        .mockResolvedValueOnce({ results: [childWith(recoveredId, orphanId)] })
        .mockResolvedValueOnce({ results: [] })
        .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.customContent).toBeUndefined();
      expect(result.recoveredFromOrphanId).toBeUndefined();
      expect(result.probeResult?.candidateCount).toBe(1);
    });

    it('returns undefined without probing when pageId is undefined', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(undefined, orphanId);

      expect(result.customContent).toBeUndefined();
      expect(result.probeResult).toBeUndefined();
      expect(result.directFetchStatus).toBe('not_found');
      expect(vi.mocked(forgeRequest).mock.calls.length).toBe(1);
    });

    // ZEN-1170 Defect 2b safety: recovery must NOT trigger on transient
    // failures (403 / 5xx / malformed). Probing a sibling and (in config
    // surface) rewriting the macro XML on top of a brief outage would
    // cause incorrect repairs.
    it('does not probe or recover on a 403 direct-fetch (transient permission failure)', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ errors: [{ status: 403, code: 'FORBIDDEN' }] });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.customContent).toBeUndefined();
      expect(result.recoveredFromOrphanId).toBeUndefined();
      expect(result.probeResult).toBeUndefined();
      expect(result.directFetchStatus).toBe('other_error');
      // No probe, no recovered fetch — only the direct fetch.
      expect(vi.mocked(forgeRequest).mock.calls.length).toBe(1);
    });

    it('does not probe or recover on a 500 direct-fetch (transient server error)', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ errors: [{ status: 500, code: 'INTERNAL_SERVER_ERROR' }] });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.customContent).toBeUndefined();
      expect(result.directFetchStatus).toBe('other_error');
      expect(vi.mocked(forgeRequest).mock.calls.length).toBe(1);
    });

    it('does not probe or recover when the direct fetch throws (network error)', async () => {
      vi.mocked(forgeRequest).mockRejectedValueOnce(new Error('network down'));

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.customContent).toBeUndefined();
      expect(result.directFetchStatus).toBe('other_error');
      expect(vi.mocked(forgeRequest).mock.calls.length).toBe(1);
    });

    it('does not probe or recover when the direct fetch returns a malformed body', async () => {
      // Truthy response but no errors AND no body.raw.value → unexpected shape.
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: 'whatever', someUnexpected: 'shape' });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.customContent).toBeUndefined();
      expect(result.directFetchStatus).toBe('other_error');
      expect(vi.mocked(forgeRequest).mock.calls.length).toBe(1);
    });

    // Strict 404 detection — guard against mismatched / mixed error payloads
    // looking like a 404 when they aren't.
    it('treats {status: 403, code: NOT_FOUND} as other_error (status/code mismatch)', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ errors: [{ status: 403, code: 'NOT_FOUND' }] });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.directFetchStatus).toBe('other_error');
      expect(vi.mocked(forgeRequest).mock.calls.length).toBe(1);
    });

    it('treats {status: 404, code: FORBIDDEN} as other_error (status/code mismatch)', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ errors: [{ status: 404, code: 'FORBIDDEN' }] });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.directFetchStatus).toBe('other_error');
      expect(vi.mocked(forgeRequest).mock.calls.length).toBe(1);
    });

    it('treats {status: 429, code: RATE_LIMITED} as other_error', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ errors: [{ status: 429, code: 'RATE_LIMITED' }] });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.directFetchStatus).toBe('other_error');
      expect(vi.mocked(forgeRequest).mock.calls.length).toBe(1);
    });

    // Diagnostics surfaced for the load-failed support payload. These fields
    // feed viewerLoadOutcome.mapCustomContentLoadError → the Contact-support
    // bundle; before, only directFetchStatus was carried and HTTP status /
    // code / class always rendered "(unknown)".
    it('surfaces httpStatus/errorCode/errorClass for a 404 NOT_FOUND', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
        .mockResolvedValueOnce({ results: [], _links: {} })
        .mockResolvedValueOnce({ results: [], _links: {} });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.directFetchStatus).toBe('not_found');
      expect(result.directFetchHttpStatus).toBe(404);
      expect(result.directFetchErrorCode).toBe('NOT_FOUND');
      expect(result.directFetchErrorClass).toBe('structured');
    });

    it('keeps the strict-404 diagnostics on a successful sibling recovery (#148)', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
        .mockResolvedValueOnce({ results: [childWith(recoveredId, orphanId)] })
        .mockResolvedValueOnce({ results: [] })
        .mockResolvedValueOnce(happyCustomContent(recoveredId));

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.recoveredFromOrphanId).toBe(orphanId);
      expect(result.directFetchStatus).toBe('not_found');
      expect(result.directFetchHttpStatus).toBe(404);
      expect(result.directFetchErrorCode).toBe('NOT_FOUND');
      expect(result.directFetchErrorClass).toBe('structured');
    });

    it('surfaces httpStatus/errorCode/errorClass for a 403 FORBIDDEN', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ errors: [{ status: 403, code: 'FORBIDDEN' }] });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.directFetchStatus).toBe('other_error');
      expect(result.directFetchHttpStatus).toBe(403);
      expect(result.directFetchErrorCode).toBe('FORBIDDEN');
      expect(result.directFetchErrorClass).toBe('structured');
    });

    it('carries the error name and message of a thrown direct fetch with no HTTP status', async () => {
      vi.mocked(forgeRequest).mockRejectedValueOnce(new TypeError('Load failed'));

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.directFetchErrorClass).toBe('thrown');
      expect(result.directFetchHttpStatus).toBeUndefined();
      expect(result.directFetchErrorName).toBe('TypeError');
      expect(result.directFetchErrorMessage).toBe('Load failed');
    });

    it('classifies a thrown direct fetch as errorClass "thrown"', async () => {
      vi.mocked(forgeRequest).mockRejectedValueOnce(Object.assign(new Error('network down'), { status: 503 }));

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.directFetchStatus).toBe('other_error');
      expect(result.directFetchErrorClass).toBe('thrown');
      expect(result.directFetchHttpStatus).toBe(503);
    });

    it('classifies a malformed direct fetch body as errorClass "malformed"', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: 'whatever', someUnexpected: 'shape' });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.directFetchStatus).toBe('other_error');
      expect(result.directFetchErrorClass).toBe('malformed');
    });

    it('treats a mixed errors array (one strict 404 + one transient) as other_error', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({
        errors: [
          { status: 404, code: 'NOT_FOUND' },
          { status: 500, code: 'INTERNAL_SERVER_ERROR' },
        ],
      });

      const result = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

      expect(result.directFetchStatus).toBe('other_error');
      expect(vi.mocked(forgeRequest).mock.calls.length).toBe(1);
    });

    // An orphan on a busy page was re-probed (two listings) on every load,
    // because a viewer cannot persist the recovery. orphanRecoveryMemo keeps
    // the outcome per page x orphan id in this browser.
    describe('remembered probe outcome', () => {
      const listingUrls = () =>
        vi.mocked(forgeRequest).mock.calls.map(c => String(c[0])).filter(u => u.includes('/custom-content?type='));

      it('reuses a recovered sibling on the next load without listing the page again', async () => {
        vi.mocked(forgeRequest)
          .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
          .mockResolvedValueOnce({ results: [childWith(recoveredId, orphanId)] })
          .mockResolvedValueOnce({ results: [] })
          .mockResolvedValueOnce(happyCustomContent(recoveredId));
        await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);
        vi.mocked(forgeRequest).mockClear();

        vi.mocked(forgeRequest)
          .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
          .mockResolvedValueOnce(happyCustomContent(recoveredId));
        const second = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

        expect(second.customContent?.id).toBe(recoveredId);
        expect(second.recoveredFromOrphanId).toBe(orphanId);
        expect(second.probeResult).toMatchObject({ recoverable: true, candidateCount: 1, fromMemo: true });
        expect(listingUrls()).toEqual([]);
        expect(vi.mocked(forgeRequest).mock.calls.length).toBe(2);
      });

      it('still fetches the stored id first, so a restored original wins over the memo', async () => {
        vi.mocked(forgeRequest)
          .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
          .mockResolvedValueOnce({ results: [childWith(recoveredId, orphanId)] })
          .mockResolvedValueOnce({ results: [] })
          .mockResolvedValueOnce(happyCustomContent(recoveredId));
        await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);
        vi.mocked(forgeRequest).mockClear();

        vi.mocked(forgeRequest).mockResolvedValueOnce(happyCustomContent(orphanId));
        const second = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

        expect(second.customContent?.id).toBe(orphanId);
        expect(second.recoveredFromOrphanId).toBeUndefined();
      });

      it('forgets a remembered sibling that no longer loads and probes again on the same load', async () => {
        vi.mocked(forgeRequest)
          .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
          .mockResolvedValueOnce({ results: [childWith(recoveredId, orphanId)] })
          .mockResolvedValueOnce({ results: [] })
          .mockResolvedValueOnce(happyCustomContent(recoveredId));
        await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);
        vi.mocked(forgeRequest).mockClear();

        vi.mocked(forgeRequest)
          .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
          .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
          .mockResolvedValueOnce({ results: [] })
          .mockResolvedValueOnce({ results: [] });
        const second = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

        expect(second.customContent).toBeUndefined();
        expect(second.probeResult).toMatchObject({ recoverable: false });
        expect(second.probeResult?.fromMemo).toBeUndefined();
        expect(listingUrls()).toHaveLength(2);
      });

      it('reuses "no candidate" without listing the page again', async () => {
        vi.mocked(forgeRequest)
          .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
          .mockResolvedValueOnce({ results: [] })
          .mockResolvedValueOnce({ results: [] });
        await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);
        vi.mocked(forgeRequest).mockClear();

        vi.mocked(forgeRequest).mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] });
        const second = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

        expect(second.customContent).toBeUndefined();
        expect(second.directFetchStatus).toBe('not_found');
        expect(second.probeResult).toMatchObject({ recoverable: false, fromMemo: true });
        expect(vi.mocked(forgeRequest).mock.calls.length).toBe(1);
      });

      it('does not remember a failed probe', async () => {
        vi.mocked(forgeRequest)
          .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
          .mockResolvedValueOnce({ errors: [{ status: 403, code: 'FORBIDDEN' }] })
          .mockResolvedValueOnce({ results: [] });
        await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);
        vi.mocked(forgeRequest).mockClear();

        vi.mocked(forgeRequest)
          .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
          .mockResolvedValueOnce({ results: [] })
          .mockResolvedValueOnce({ results: [] });
        const second = await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);

        expect(second.probeResult?.fromMemo).toBeUndefined();
        expect(listingUrls()).toHaveLength(2);
      });

      it('keeps outcomes per host page', async () => {
        vi.mocked(forgeRequest)
          .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
          .mockResolvedValueOnce({ results: [] })
          .mockResolvedValueOnce({ results: [] });
        await wrapper.loadCustomContentWithOrphanRecovery(pageId, orphanId);
        vi.mocked(forgeRequest).mockClear();

        vi.mocked(forgeRequest)
          .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
          .mockResolvedValueOnce({ results: [childWith(recoveredId, orphanId)] })
          .mockResolvedValueOnce({ results: [] })
          .mockResolvedValueOnce(happyCustomContent(recoveredId));
        const other = await wrapper.loadCustomContentWithOrphanRecovery('999', orphanId);

        expect(other.customContent?.id).toBe(recoveredId);
        expect(listingUrls()).toHaveLength(2);
      });
    });
  });

  // Viewer surfaces pass copyCheckMode 'cross-page-only': the verdict comes
  // from the zero-network pageId comparison (detectCrossPageCopy) and the
  // full-page ADF GET (countMacros) is never issued. Same-page duplicates are
  // invisible to that mode by construction — edit/config surfaces keep the
  // full blocking detectCopy, which guards the save-fork path.
  describe('viewer copy check (cross-page-only mode)', () => {
    function happyDirectFetch(id: string, pageId = '456') {
      return {
        id,
        pageId,
        body: { raw: { value: JSON.stringify({ code: 'A.method', diagramType: 'sequence' }) } },
      };
    }

    it('flags a cross-page copy via the free check without fetching the page ADF', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce(happyDirectFetch('cc-1', '456'));
      const countSpy = vi.spyOn(wrapper._page, 'countMacrosOrUnknown');
      vi.spyOn(wrapper._page, 'getPageId').mockResolvedValue('page-1');

      const result = await wrapper.loadCustomContentWithOrphanRecovery(
        'page-1', 'cc-1', { copyCheckMode: 'cross-page-only' });

      expect(countSpy).not.toHaveBeenCalled();
      expect(result.customContent?.value.isCopy).toBe(true);
      expect(result.customContent?.value.copyReason).toBe('cross-page');
      expect(trackEvent).toHaveBeenCalledWith('cross_page', 'duplication_detect', 'warning');
    });

    it('does not flag a same-page duplicate in cross-page-only mode (no ADF consulted)', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce(happyDirectFetch('cc-1', '456'));
      // Would report a duplicate if the scan ran — proves the mode never asks.
      const countSpy = vi.spyOn(wrapper._page, 'countMacrosOrUnknown').mockResolvedValue(2);
      vi.spyOn(wrapper._page, 'getPageId').mockResolvedValue('456');

      const result = await wrapper.loadCustomContentWithOrphanRecovery(
        'page-1', 'cc-1', { copyCheckMode: 'cross-page-only' });

      expect(countSpy).not.toHaveBeenCalled();
      expect(result.customContent?.value.isCopy).toBe(false);
      expect(result.customContent?.value.copyReason).toBeUndefined();
    });

    it('keeps blocking copy detection when option is absent', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce(happyDirectFetch('cc-1'));

      const result = await wrapper.loadCustomContentWithOrphanRecovery('page-1', 'cc-1');

      expect(typeof result.customContent?.value.isCopy).toBe('boolean');
    });

    it('detectCopy reports same-page-duplicate when count > 1', async () => {
      vi.spyOn(wrapper._page, 'countMacrosOrUnknown').mockResolvedValue(2);
      vi.spyOn(wrapper._page, 'getPageId').mockResolvedValue('page-1');

      const verdict = await wrapper.detectCopy('cc-1', 'page-1');

      expect(verdict).toEqual({ isCopy: true, copyReason: 'same-page-duplicate' });
      expect(trackEvent).toHaveBeenCalledWith('same_page', 'duplication_detect', 'warning');
      expect(trackEvent).not.toHaveBeenCalledWith('cross_page', 'duplication_detect', 'warning');
    });

    it('detectCopy matches the string customContentId used by current Forge ADF', async () => {
      vi.spyOn(wrapper._page, 'countMacrosOrUnknown').mockImplementation(async matcher => {
        const liveForgeMacroParams = [
          { customContentId: 'cc-1' },
          { customContentId: 'cc-1' },
        ];
        return liveForgeMacroParams.filter(matcher).length;
      });
      vi.spyOn(wrapper._page, 'getPageId').mockResolvedValue('page-1');

      const verdict = await wrapper.detectCopy('cc-1', 'page-1');

      expect(verdict).toEqual({ isCopy: true, copyReason: 'same-page-duplicate' });
    });

    it('detectCopy reports cross-page when CC pageId differs', async () => {
      vi.spyOn(wrapper._page, 'countMacrosOrUnknown').mockResolvedValue(1);
      vi.spyOn(wrapper._page, 'getPageId').mockResolvedValue('page-2');

      const verdict = await wrapper.detectCopy('cc-1', 'page-1');

      expect(verdict).toEqual({ isCopy: true, copyReason: 'cross-page' });
      expect(trackEvent).toHaveBeenCalledWith('cross_page', 'duplication_detect', 'warning');
      expect(trackEvent).not.toHaveBeenCalledWith('same_page', 'duplication_detect', 'warning');
    });

    // Tie-break: a macro can simultaneously be a same-page duplicate (count>1)
    // AND live on a different page than the CC's stored pageId. The extracted
    // detectCopy must keep the original inline code's precedence — cross-page
    // wins the reported copyReason — while still firing BOTH telemetry events
    // (the original code's two `if`s are independent, not if/else-if).
    it('detectCopy prefers cross-page as the reported reason when both conditions hold simultaneously', async () => {
      vi.spyOn(wrapper._page, 'countMacrosOrUnknown').mockResolvedValue(2);
      vi.spyOn(wrapper._page, 'getPageId').mockResolvedValue('page-2');

      const verdict = await wrapper.detectCopy('cc-1', 'page-1');

      expect(verdict).toEqual({ isCopy: true, copyReason: 'cross-page' });
      expect(trackEvent).toHaveBeenCalledWith('cross_page', 'duplication_detect', 'warning');
      expect(trackEvent).toHaveBeenCalledWith('same_page', 'duplication_detect', 'warning');
    });

    it('detectCopy reports no copy and fires neither telemetry event when same page and count <= 1', async () => {
      vi.spyOn(wrapper._page, 'countMacrosOrUnknown').mockResolvedValue(1);
      vi.spyOn(wrapper._page, 'getPageId').mockResolvedValue('page-1');

      const verdict = await wrapper.detectCopy('cc-1', 'page-1');

      expect(verdict).toEqual({ isCopy: false });
      expect(trackEvent).not.toHaveBeenCalledWith('cross_page', 'duplication_detect', 'warning');
      expect(trackEvent).not.toHaveBeenCalledWith('same_page', 'duplication_detect', 'warning');
    });
  });

  // ZEN-1170 Defect 1 sibling: cross-page-paste recovery via uuid → CC title.
  // Connect-era macros stored only {uuid, updatedAt} in macro params. When
  // copy-pasted, the macro params travel but content properties do not — so
  // both the customContentId path and the Defect 1 content-property fallback
  // miss. The diagram however survives as a CustomContent on the SOURCE
  // page, titled with the uuid. This fallback finds it.
  //
  // Real-world verification 2026-05-25 against a customer tenant: 27 distinct
  // CC records shared the same uuid title (a Connect-era save flow created a
  // new record each save instead of versioning); limit=250 fetches them all
  // in one page and version.createdAt sort picks the most recent.
  describe('findLegacyCustomContentByUuid', () => {
    const uuid = '6a0a1be1-8d41-47cc-a710-934e9d19480b';
    const sequenceType = 'ac:com.zenuml.confluence-addon:zenuml-content-sequence';
    const graphType = 'ac:com.zenuml.confluence-addon:zenuml-content-graph';

    function cqlResults(ids: string[]) {
      return { results: ids.map(id => ({ content: { id } })) };
    }

    function ccBody(opts: { id: string; pageId: string; title?: string; diagramType?: string; createdAt?: string; extra?: any }) {
      const body = {
        diagramType: opts.diagramType ?? 'graph',
        graphXml: '<mxGraphModel/>',
        ...(opts.extra || {}),
      };
      return {
        id: opts.id,
        type: graphType,
        title: opts.title ?? uuid,
        pageId: opts.pageId,
        body: { raw: { value: JSON.stringify(body) } },
        version: { number: 2, createdAt: opts.createdAt ?? '2024-09-10T00:00:00Z' },
      };
    }

    it('returns undefined for an empty uuid (no API calls)', async () => {
      const result = await wrapper.findLegacyCustomContentByUuid('');
      expect(result).toBeUndefined();
      expect(forgeRequest).not.toHaveBeenCalled();
    });

    // CQL is used instead of /api/v2/custom-content?title=... because the V2
    // title= filter is silently ignored — verified on whimet4 2026-05-27
    // (1000+ CCs, matching record buried beyond limit=250). CQL with exact
    // `title = "<uuid>"` matching is reliable and permission-scoped.
    // Regression (#403): the AsyncAPI variant registers only `async-api-doc`;
    // naming sequence/graph in the CQL type clause is an unsupported type there.
    it('limits the CQL type clause to async-api-doc on the AsyncAPI variant', async () => {
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).isAsyncApi = true;
      try {
        vi.mocked(forgeRequest).mockResolvedValueOnce({ results: [] });

        await wrapper.findLegacyCustomContentByUuid(uuid);

        const expectedCql = `(type = "ac:my-api:async-api-doc") AND title = "${uuid}"`;
        expect(forgeRequest).toHaveBeenCalledWith(
          `/wiki/rest/api/search?cql=${encodeURIComponent(expectedCql)}&limit=250`,
        );
      } finally {
        (forgeGlobalMod.default as any).isAsyncApi = false;
      }
    });

    it('uses the single Diagramly storage type on the Diagramly variant', async () => {
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).isDiagramly = true;
      try {
        vi.mocked(forgeRequest).mockResolvedValueOnce({ results: [] });

        await wrapper.findLegacyCustomContentByUuid(uuid);

        const expectedCql = `(type = "ac:gptdock-confluence:gpt-custom-content-key") AND title = "${uuid}"`;
        expect(forgeRequest).toHaveBeenCalledWith(
          `/wiki/rest/api/search?cql=${encodeURIComponent(expectedCql)}&limit=250`,
        );
      } finally {
        (forgeGlobalMod.default as any).isDiagramly = false;
      }
    });

    it('runs a CQL exact-title search across both legacy CC types', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ results: [] });

      await wrapper.findLegacyCustomContentByUuid(uuid);

      const expectedCql = `(type = "${sequenceType}" OR type = "${graphType}") AND title = "${uuid}"`;
      expect(forgeRequest).toHaveBeenCalledWith(
        `/wiki/rest/api/search?cql=${encodeURIComponent(expectedCql)}&limit=250`,
      );
    });

    it('flags isCopy=true when the resolved content lives on a different page (customer scenario)', async () => {
      // Customer macro on page 456 (spec's default getPageId mock) is a paste
      // of a Connect-era macro whose data lives on page 999. Viewer should
      // render the recovered diagram with the cross-page marker.
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(cqlResults(['3681484960']))
        .mockResolvedValueOnce(ccBody({ id: '3681484960', pageId: '999' }));

      const result = await wrapper.findLegacyCustomContentByUuid(uuid);

      expect(result?.id).toBe('3681484960');
      expect((result?.value as any)?.isCopy).toBe(true);
      expect((result?.value as any)?.copyReason).toBe('cross-page');
      expect((result?.value as any)?.diagramType).toBe('graph');
      expect((result?.value as any)?.source).toBe('custom-content');
      expect((result?.value as any)?.id).toBe('3681484960');
    });

    it('does not flag isCopy when the resolved content lives on the current page', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(cqlResults(['cc1']))
        .mockResolvedValueOnce(ccBody({ id: 'cc1', pageId: '456' }));

      const result = await wrapper.findLegacyCustomContentByUuid(uuid);

      expect((result?.value as any)?.isCopy).toBe(false);
      expect((result?.value as any)?.copyReason).toBeUndefined();
    });

    it('picks the most recently versioned match when several exist (customer 27-CC case)', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(cqlResults(['older', 'newest', 'middle']))
        .mockResolvedValueOnce(ccBody({ id: 'older', pageId: '456', createdAt: '2021-08-01T00:00:00Z' }))
        .mockResolvedValueOnce(ccBody({ id: 'newest', pageId: '456', createdAt: '2024-09-10T00:00:00Z' }))
        .mockResolvedValueOnce(ccBody({ id: 'middle', pageId: '456', createdAt: '2021-12-13T00:00:00Z' }));

      const result = await wrapper.findLegacyCustomContentByUuid(uuid);

      expect(result?.id).toBe('newest');
    });

    it('resolves a sequence-typed match too (CQL covers both legacy types)', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(cqlResults(['seq1']))
        .mockResolvedValueOnce(ccBody({ id: 'seq1', pageId: '456', diagramType: 'sequence' }));

      const result = await wrapper.findLegacyCustomContentByUuid(uuid);

      expect(result?.id).toBe('seq1');
      expect((result?.value as any)?.diagramType).toBe('sequence');
    });

    it('returns undefined when CQL yields zero matches', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ results: [] });

      const result = await wrapper.findLegacyCustomContentByUuid(uuid);

      expect(result).toBeUndefined();
      // Single API call — no per-id fetches when CQL is empty.
      expect(vi.mocked(forgeRequest).mock.calls.length).toBe(1);
    });

    // Defensive: server should return only exact-title matches, but if a
    // race / cache anomaly returns a wrong-title body, skip it.
    it('defensively skips fetched bodies whose title does not match the uuid', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(cqlResults(['wrong']))
        .mockResolvedValueOnce(ccBody({ id: 'wrong', pageId: '456', title: 'something-else' }));

      const result = await wrapper.findLegacyCustomContentByUuid(uuid);

      expect(result).toBeUndefined();
    });

    it('ignores fetched bodies that fail to parse or lack diagramType', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(cqlResults(['malformed', 'no-type']))
        .mockResolvedValueOnce({ id: 'malformed', title: uuid, pageId: '456', body: { raw: { value: 'not-json' } }, version: { createdAt: '2024-01-01' } })
        .mockResolvedValueOnce({ id: 'no-type', title: uuid, pageId: '456', body: { raw: { value: JSON.stringify({ noDiagramType: true }) } }, version: { createdAt: '2024-01-01' } });

      const result = await wrapper.findLegacyCustomContentByUuid(uuid);

      expect(result).toBeUndefined();
    });

    // One bad per-id fetch (403, network blip, etc.) must not poison the
    // whole recovery — the helper should still return a good neighbour.
    it('tolerates a per-id fetch failure when other candidates remain valid', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(cqlResults(['busted', 'good']))
        .mockRejectedValueOnce(new Error('403 forbidden'))
        .mockResolvedValueOnce(ccBody({ id: 'good', pageId: '456' }));

      const result = await wrapper.findLegacyCustomContentByUuid(uuid);

      expect(result?.id).toBe('good');
    });

    it('returns undefined and tracks an error event when the CQL search itself throws', async () => {
      vi.mocked(forgeRequest).mockRejectedValue(new Error('network down'));

      const result = await wrapper.findLegacyCustomContentByUuid(uuid);

      expect(result).toBeUndefined();
      expect(trackEvent).toHaveBeenCalledWith(
        expect.stringContaining('network down'),
        'find_legacy_custom_content_by_uuid',
        'error',
      );
    });
  });

  // ZEN-1170 Defect 2b: when a diagram was loaded via orphan-sibling
  // recovery (diagram.recoveredFromOrphanId set), saveCustomContentV2 must
  // update the recovered CC in-place rather than creating a third record,
  // AND preserve body.id = orphanId so future probes still find this CC
  // even if the macro-config repair via view.submit doesn't land.
  describe('saveCustomContentV2 — orphan recovery save path', () => {
    const orphanId = '3916300417';
    const recoveredId = '5553291585';

    it('updates the recovered CC in-place when recoveredFromOrphanId is set and macro count is 0', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({
          id: recoveredId,
          pageId: '456',
          type: 'ac:com.zenuml.confluence-addon:zenuml-content-sequence',
          status: 'current',
          version: { number: 2 },
          body: { raw: { value: JSON.stringify({ code: 'old-code', diagramType: 'sequence', id: orphanId }) } },
        })
        .mockResolvedValueOnce({ id: recoveredId, version: { number: 3 } });

      const valueWithRecovery: any = {
        id: recoveredId,
        recoveredFromOrphanId: orphanId,
        code: 'new-code',
        diagramType: 'sequence',
        source: 'custom-content',
      };

      const result = await wrapper.saveCustomContentV2(recoveredId, valueWithRecovery);

      expect(result?.id).toBe(recoveredId);
      const updateCall = vi.mocked(forgeRequest).mock.calls[1];
      expect(updateCall[0]).toBe(`/wiki/api/v2/custom-content/${recoveredId}`);
      expect(updateCall[1]).toBe('PUT');
      // The serialized body must carry id = orphanId (preserved), not recoveredId.
      // This is the marker future probe-based recovery uses to find this CC
      // if the macro-config repair via view.submit hasn't landed.
      const putPayload = updateCall[2] as any;
      const serializedBody = JSON.parse(putPayload.body.value);
      expect(serializedBody.id).toBe(orphanId);
      expect(serializedBody.code).toBe('new-code');
    });

    it('falls through to create when recoveredFromOrphanId is set but existing fetch returns not_found', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] })
        .mockResolvedValueOnce({ id: 'new-id', version: { number: 1 } });

      const valueWithRecovery: any = {
        id: recoveredId,
        recoveredFromOrphanId: orphanId,
        code: 'edits',
        diagramType: 'sequence',
        source: 'custom-content',
      };

      const result = await wrapper.saveCustomContentV2(recoveredId, valueWithRecovery);

      expect(result?.id).toBe('new-id');
      const createCall = vi.mocked(forgeRequest).mock.calls[1];
      expect(createCall[0]).toBe('/wiki/api/v2/custom-content');
      expect(createCall[1]).toBe('POST');
      // Even on create, the body preserves id = orphanId so the newly-created
      // CC is recoverable via probe on future visits.
      const serializedBody = JSON.parse((createCall[2] as any).body.value);
      expect(serializedBody.id).toBe(orphanId);
    });

    it('throws when existence check returns other_error (transient failure must not silently create)', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ errors: [{ status: 500, code: 'INTERNAL_SERVER_ERROR' }] });

      const value: any = {
        id: recoveredId,
        code: 'edits',
        diagramType: 'sequence',
        source: 'custom-content',
      };

      await expect(wrapper.saveCustomContentV2(recoveredId, value)).rejects.toThrow(/existence check/);
      expect(vi.mocked(forgeRequest).mock.calls.length).toBe(1);
    });

    // ZEN-1170 Defect 2b regression: the UI/control-plane flags
    // (recoveredFromOrphan, recoveredFromOrphanId) must NOT be persisted in
    // the CC body. Otherwise every future direct fetch would parse them
    // out and treat the (now-repaired) CC as still-recovered indefinitely
    // — the viewer would keep disabling Edit, the save path would keep
    // overriding body.id to the old orphan id, and the macro would never
    // exit the "recovered" UX state.
    it('strips recoveredFromOrphan and recoveredFromOrphanId from the persisted body', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({
          id: recoveredId,
          pageId: '456',
          type: 'ac:com.zenuml.confluence-addon:zenuml-content-sequence',
          status: 'current',
          version: { number: 2 },
          body: { raw: { value: JSON.stringify({ code: 'old', diagramType: 'sequence', id: orphanId }) } },
        })
        .mockResolvedValueOnce({ id: recoveredId, version: { number: 3 } });

      const valueWithFlags: any = {
        id: recoveredId,
        recoveredFromOrphan: true,
        recoveredFromOrphanId: orphanId,
        code: 'new',
        diagramType: 'sequence',
        source: 'custom-content',
      };

      await wrapper.saveCustomContentV2(recoveredId, valueWithFlags);

      const updateCall = vi.mocked(forgeRequest).mock.calls[1];
      const serializedBody = JSON.parse((updateCall[2] as any).body.value);
      // body.id is preserved as the orphan id (the recovery marker)
      expect(serializedBody.id).toBe(orphanId);
      // But the control-plane flags themselves are stripped — they're a
      // load-time UI state, not part of the diagram's persisted identity.
      expect(serializedBody.recoveredFromOrphan).toBeUndefined();
      expect(serializedBody.recoveredFromOrphanId).toBeUndefined();
    });
  });

  // ZEN-#169 / Fix 1a — the create-vs-update guard in saveCustomContentV2.
  //
  // `count` here is AtlasPage.countMacros(), which reads the PUBLISHED page
  // body (the Forge iframe can't see the editor's draft). The guard decides
  // whether to UPDATE the existing custom content in place or CREATE (fork) a
  // new one. The bug: it forked whenever count !== 1, so a macro whose
  // customContentId binding lives only in an unpublished draft (count === 0,
  // because the published body has no macro referencing it) forked a fresh cc
  // on every save — orphaning the edit and, in the non-submittable in-viewer
  // modal, throwing on the config writeback.
  //
  // Fix 1a: treat count <= 1 as "safe to update in place" (0 = draft-only
  // binding / orphan, 1 = the normal single macro). count > 1 still forks —
  // that is a genuine same-page duplicate (copy). These tests lock that
  // truth table so the fork can never silently come back for count === 0.
  describe('saveCustomContentV2 — draft-only binding update guard (ZEN-#169 / 1a)', () => {
    const ccId = '5690394053';

    // GET existence-check response: a healthy cc that lives on the current page
    // (pageId 456 — the AtlasPage mock's getPageId, so samePage === true).
    function mockExistence() {
      return {
        id: ccId,
        pageId: '456',
        type: 'ac:com.zenuml.confluence-addon:zenuml-content-sequence',
        status: 'current',
        version: { number: 2 },
        body: { raw: { value: JSON.stringify({ code: 'old', diagramType: 'sequence' }) } },
      };
    }

    function diagramToSave() {
      return { id: ccId, code: 'edited', diagramType: 'sequence', source: 'custom-content' } as any;
    }

    // The lock: count === 0 means the binding is only in the draft, NOT a copy.
    // Pre-1a this forked (the incident). It MUST update the existing cc in place.
    it('count === 0 (draft-only binding) → UPDATES in place, does not fork', async () => {
      (wrapper as any)._page.countMacros = vi.fn().mockResolvedValue(0);
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(mockExistence())                       // existence GET
        .mockResolvedValueOnce({ id: ccId, version: { number: 3 } }); // update PUT

      const result = await wrapper.saveCustomContentV2(ccId, diagramToSave());

      const writeCall = vi.mocked(forgeRequest).mock.calls[1];
      expect(writeCall[0]).toBe(`/wiki/api/v2/custom-content/${ccId}`); // same id → in-place
      expect(writeCall[1]).toBe('PUT');                                 // UPDATE, not POST/create
      expect(result?.id).toBe(ccId);                                    // id unchanged → no fork
    });

    // The normal healthy case — exactly one macro references the cc.
    it('count === 1 (single macro) → UPDATES in place', async () => {
      (wrapper as any)._page.countMacros = vi.fn().mockResolvedValue(1);
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(mockExistence())
        .mockResolvedValueOnce({ id: ccId, version: { number: 3 } });

      await wrapper.saveCustomContentV2(ccId, diagramToSave());

      const writeCall = vi.mocked(forgeRequest).mock.calls[1];
      expect(writeCall[0]).toBe(`/wiki/api/v2/custom-content/${ccId}`);
      expect(writeCall[1]).toBe('PUT');
    });

    it('strips stale compressed flag when saving edited graph XML in place', async () => {
      (wrapper as any)._page.countMacros = vi.fn().mockResolvedValue(1);
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({
          ...mockExistence(),
          type: 'ac:com.zenuml.confluence-addon:zenuml-content-graph',
          body: { raw: { value: JSON.stringify({ graphXml: 'legacy-compressed', diagramType: 'graph', compressed: true }) } },
        })
        .mockResolvedValueOnce({ id: ccId, version: { number: 3 } });

      await wrapper.saveCustomContentV2(ccId, {
        id: ccId,
        title: 'Edited graph',
        diagramType: 'graph',
        source: 'custom-content',
        graphXml: '<mxfile><diagram /></mxfile>',
        compressed: true,
      } as any);

      const writeCall = vi.mocked(forgeRequest).mock.calls[1];
      const serializedBody = JSON.parse((writeCall[2] as any).body.value);
      expect(serializedBody.graphXml).toBe('<mxfile><diagram /></mxfile>');
      expect(serializedBody.compressed).toBeUndefined();
    });

    // The copy case MUST still fork — two macros on the page share the cc, so a
    // save needs its own record. 1a must not regress this.
    it('count > 1 (same-page duplicate / copy) → CREATES a new cc (forks)', async () => {
      (wrapper as any)._page.countMacros = vi.fn().mockResolvedValue(2);
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(mockExistence())                          // existence GET
        .mockResolvedValueOnce({ id: 'new-forked-id', version: { number: 1 } }); // create POST

      const result = await wrapper.saveCustomContentV2(ccId, diagramToSave());

      const writeCall = vi.mocked(forgeRequest).mock.calls[1];
      expect(writeCall[0]).toBe('/wiki/api/v2/custom-content'); // collection endpoint → create
      expect(writeCall[1]).toBe('POST');
      expect(result?.id).toBe('new-forked-id');                 // forked to a new id
    });
  });

  // conf-app#320: forgeRequest returns the parsed body regardless of HTTP
  // status, so a failed save surfaces as an id-less / error body. That must
  // never be treated as a successful save (which previously produced a
  // customContentId of the literal string "undefined").
  describe('saveCustomContentV2 — save response must carry a usable id (conf-app#320)', () => {
    const ccId = '5690394053';
    function mockExistence() {
      return {
        id: ccId,
        pageId: '456',
        type: 'ac:com.zenuml.confluence-addon:zenuml-content-sequence',
        status: 'current',
        version: { number: 2 },
        body: { raw: { value: JSON.stringify({ code: 'old', diagramType: 'sequence' }) } },
      };
    }
    const diagramToSave = () =>
      ({ id: ccId, code: 'edited', diagramType: 'sequence', source: 'custom-content' } as any);

    it('throws when the update PUT returns an error body with no id', async () => {
      (wrapper as any)._page.countMacros = vi.fn().mockResolvedValue(1);
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(mockExistence())                                  // existence GET (ok)
        .mockResolvedValueOnce({ errors: [{ status: 400, code: 'BAD_REQUEST' }] }); // update PUT fails

      await expect(wrapper.saveCustomContentV2(ccId, diagramToSave()))
        .rejects.toThrow(/no usable customContentId/);
    });

    it('throws when the create POST returns a body with no id (fork path)', async () => {
      (wrapper as any)._page.countMacros = vi.fn().mockResolvedValue(2); // count>1 forces create/fork
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(mockExistence()) // existence GET
        .mockResolvedValueOnce({});             // create POST returns id-less body

      await expect(wrapper.saveCustomContentV2(ccId, diagramToSave()))
        .rejects.toThrow(/no usable customContentId/);
    });

    // Orphan-recovery routing: the existence check passed, but the record
    // vanished (404 NOT_FOUND) before the PUT landed. Rather than dead-ending
    // the save, recreate the content on the page so the edit is not lost.
    it('recreates on the page when the in-place update 404s (record vanished mid-edit)', async () => {
      (wrapper as any)._page.countMacros = vi.fn().mockResolvedValue(1);
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(mockExistence())                                 // existence GET (ok)
        .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND' }] }) // update PUT → gone
        .mockResolvedValueOnce({ id: 'recreated-id', version: { number: 1 } });  // create POST

      const result = await wrapper.saveCustomContentV2(ccId, diagramToSave());

      const createCall = vi.mocked(forgeRequest).mock.calls[2];
      expect(createCall[0]).toBe('/wiki/api/v2/custom-content'); // collection endpoint → create
      expect(createCall[1]).toBe('POST');
      expect(result?.id).toBe('recreated-id');
      expect(trackEvent).toHaveBeenCalledWith(
        'update_recreate_fallback', 'update_recreate_fallback', 'info',
        expect.objectContaining({ content_id: ccId })
      );
    });

    // A non-404 update failure (e.g. 400) must still throw — no speculative
    // recreate that could mint a duplicate of a record that still exists.
    it('does not recreate on a non-404 update failure', async () => {
      (wrapper as any)._page.countMacros = vi.fn().mockResolvedValue(1);
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(mockExistence())
        .mockResolvedValueOnce({ errors: [{ status: 400, code: 'INVALID_REQUEST_BODY' }] });

      await expect(wrapper.saveCustomContentV2(ccId, diagramToSave()))
        .rejects.toThrow(/no usable customContentId/);
      expect(forgeRequest).toHaveBeenCalledTimes(2); // no third (create) call
    });
  });

  // conf-app#523: Confluence reports an unpublished (draft) page's id as the
  // sentinel "0". It is truthy, so it used to be sent as the custom-content
  // `pageId` parent and Confluence answered 404 "parent page 0 not found".
  describe('createCustomContentV2 parent selection (#523)', () => {
    const created = { id: 'new-cc-1', version: { number: 1 } };

    function stubParents(pageId: unknown, space: unknown) {
      (wrapper as any)._getCurrentPageId = vi.fn().mockResolvedValue(pageId);
      (wrapper as any).getCurrentSpace = vi.fn().mockResolvedValue(space);
    }

    function postedBody() {
      const call = vi.mocked(forgeRequest).mock.calls.find(
        (c) => c[0] === '/wiki/api/v2/custom-content' && c[1] === 'POST',
      );
      expect(call).toBeDefined();
      return call![2] as Record<string, unknown>;
    }

    it('keeps using pageId for a valid persisted page id', async () => {
      stubParents('456', { id: '789', key: 'S' });
      vi.mocked(forgeRequest).mockResolvedValueOnce(created);

      await wrapper.createCustomContentV2(buildDiagram());

      const body = postedBody();
      expect(body.pageId).toBe('456');
      expect(body).not.toHaveProperty('spaceId');
    });

    it.each([
      ['"0"', '0'],
      ['0', 0],
      ['""', ''],
      ['null', null],
      ['undefined', undefined],
    ])('sends exactly spaceId and no pageId when the page id is %s', async (_label, invalid) => {
      stubParents(invalid, { id: '789', key: 'S' });
      vi.mocked(forgeRequest).mockResolvedValueOnce(created);

      const result = await wrapper.createCustomContentV2(buildDiagram());

      const body = postedBody();
      expect(body.spaceId).toBe('789');
      expect(body).not.toHaveProperty('pageId');
      expect(result.id).toBe('new-cc-1');
    });

    it('falls back to the space when forgeContext reports the draft sentinel "0"', async () => {
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).forgeContext = {
        extension: { content: { id: '0' }, space: { id: '789', key: 'S' } },
      };
      try {
        vi.mocked(forgeRequest).mockResolvedValueOnce(created);

        await wrapper.createCustomContentV2(buildDiagram());

        const body = postedBody();
        expect(body.spaceId).toBe('789');
        expect(body).not.toHaveProperty('pageId');
      } finally {
        (forgeGlobalMod.default as any).forgeContext = null;
      }
    });

    it.each([
      ['"0"', '0'],
      ['undefined', undefined],
    ])('throws without calling Confluence when the page id is %s and no space id is available', async (_label, invalid) => {
      stubParents(invalid, { key: 'S' });

      await expect(wrapper.createCustomContentV2(buildDiagram()))
        .rejects.toThrow(/no page or space context available/);
      expect(forgeRequest).not.toHaveBeenCalled();
    });
  });

  // Create-time 404 diagnosis (2026-08-29 incident: 47 bare-404 create failures
  // at one Lite tenant, cause only recoverable by hand). The thrown error must
  // carry the envelope classification, and the wrapper must be able to ask
  // Confluence — read-only — what the caller may create on the host page.
  describe('create 404 diagnosis', () => {
    const bareNotFound = { errors: [{ status: 404, code: 'NOT_FOUND', title: 'Not Found', detail: null }] };
    const ourType = 'ac:com.zenuml.confluence-addon:zenuml-content-sequence';

    it('stamps errorShape=bare_not_found on the error thrown for the bare 404 envelope', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce(bareNotFound); // create POST
      let thrown: any;
      try {
        await wrapper.createCustomContentV2(buildDiagram());
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(Error);
      expect(thrown.status).toBe(404);
      expect(thrown.errorShape).toBe('bare_not_found');
    });

    it('stamps errorShape=container_not_found for the descriptive container envelope', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ errors: [{
        status: 404, code: 'NOT_FOUND', detail: null,
        title: 'Unable to find container content. Container content type is page. Container content ID is [456].',
      }] });
      await expect(wrapper.createCustomContentV2(buildDiagram()))
        .rejects.toMatchObject({ errorShape: 'container_not_found' });
    });

    it('leaves errorShape unset on a non-404 failure', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ errors: [{ status: 400, code: 'BAD_REQUEST', title: 'Invalid content type' }] });
      let thrown: any;
      try { await wrapper.createCustomContentV2(buildDiagram()); } catch (e) { thrown = e; }
      expect(thrown.errorShape).toBeUndefined();
    });

    it('probes the host page operations and reports what the caller may create', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({
        id: '456', status: 'current',
        operations: { results: [
          { operation: 'read', targetType: 'page' },
          { operation: 'create', targetType: 'page' },
        ] },
      });

      const diagnosis = await wrapper.diagnoseCreateNotFound();

      expect(forgeRequest).toHaveBeenCalledWith('/wiki/api/v2/pages/456?include-operations=true', 'GET', undefined);
      expect(diagnosis).toEqual({
        probe_status: 'ok',
        page_reachable: true,
        page_status: 'current',
        can_create_cc_type: false,
        can_create_attachment: false,
        can_create_page: true,
        can_update_page: false,
      });
    });

    it('recognises create permission for the wrapper\'s own custom-content type', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({
        id: '456', status: 'current',
        operations: [
          { operation: 'create', targetType: 'attachment' },
          { operation: 'create', targetType: ourType },
        ],
      });
      const diagnosis = await wrapper.diagnoseCreateNotFound();
      expect(diagnosis.can_create_cc_type).toBe(true);
      expect(diagnosis.can_create_attachment).toBe(true);
    });

    it('never throws: a failed probe request reports probe_status=failed', async () => {
      vi.mocked(forgeRequest).mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await expect(wrapper.diagnoseCreateNotFound()).resolves.toEqual({ probe_status: 'failed' });
    });
  });

  describe('isVersionConflict (via updateCustomContentV2 behavior)', () => {
    it('should detect version conflict from error message', async () => {
      const content = buildContent(3);
      const diagram = buildDiagram();
      const conflictError = new Error('Version must be incremented when updating content');
      const freshContent = { version: { number: 3 } };
      const retryResponse = { id: '123', version: { number: 4 } };

      vi.mocked(forgeRequest)
        .mockRejectedValueOnce(conflictError)
        .mockResolvedValueOnce(freshContent)
        .mockResolvedValueOnce(retryResponse);

      await wrapper.updateCustomContentV2(content, diagram);

      // Should have made 3 calls (initial PUT, GET fresh, retry PUT)
      expect(forgeRequest).toHaveBeenCalledTimes(3);
      // The GET for fresh version
      expect(forgeRequest).toHaveBeenNthCalledWith(2,
        '/wiki/api/v2/custom-content/123?body-format=raw',
        'GET',
        undefined
      );
    });
  });

  // ZEN-1170 Defect 1
  describe('getContentPropertyV2', () => {
    const reqMock = vi.mocked(requestConfluence);

    function mockResponse(init: { status: number; ok: boolean; json?: () => Promise<unknown> }) {
      return Promise.resolve({
        status: init.status,
        ok: init.ok,
        json: init.json ?? (() => Promise.resolve({})),
      } as any);
    }

    beforeEach(() => {
      reqMock.mockReset();
      wrapper.currentPageId = 'page-123';
    });

    it('returns ok with the object value on 200 (V2 results array, first entry)', async () => {
      const value = { code: 'A.method', diagramType: 'sequence' };
      reqMock.mockImplementation(() => mockResponse({
        status: 200, ok: true,
        json: () => Promise.resolve({ results: [{ value, version: { number: 7 } }] }),
      }));
      const result = await wrapper.getContentPropertyV2('zenuml-sequence-macro-abc-body');
      expect(result.status).toBe('ok');
      expect(result.status === 'ok' && result.property.value).toEqual(value);
      expect(result.status === 'ok' && result.property.version?.number).toBe(7);
    });

    it('returns ok with the string value on 200 (very-old format, wrapped in V2 results)', async () => {
      reqMock.mockImplementation(() => mockResponse({
        status: 200, ok: true,
        json: () => Promise.resolve({ results: [{ value: 'A.method', version: { number: 1 } }] }),
      }));
      const result = await wrapper.getContentPropertyV2('zenuml-sequence-macro-abc-body');
      expect(result.status).toBe('ok');
      expect(result.status === 'ok' && result.property.value).toBe('A.method');
    });

    it('returns not_found when V2 returns 200 with empty results (key not present)', async () => {
      reqMock.mockImplementation(() => mockResponse({
        status: 200, ok: true,
        json: () => Promise.resolve({ results: [] }),
      }));
      const result = await wrapper.getContentPropertyV2('zenuml-graph-macro-abc-body');
      expect(result.status).toBe('not_found');
    });

    // ZEN-1170 Defect 1 regression: V2 404 means PAGE not reachable, NOT
    // "key absent on this page". Editor callers must fail closed on this so
    // a transient page-lookup failure can't be misread as "safe to save
    // fresh" and destroy legacy data on a different (real) page.
    it('returns page_not_found on 404 (page itself not reachable) — distinct from not_found', async () => {
      reqMock.mockImplementation(() => mockResponse({ status: 404, ok: false }));
      const result = await wrapper.getContentPropertyV2('zenuml-graph-macro-abc-body');
      expect(result.status).toBe('page_not_found');
    });

    it('returns forbidden on 403 (must NOT be treated as absence)', async () => {
      reqMock.mockImplementation(() => mockResponse({ status: 403, ok: false }));
      const result = await wrapper.getContentPropertyV2('zenuml-graph-macro-abc-body');
      expect(result.status).toBe('forbidden');
    });

    it('returns error with http reason on 5xx', async () => {
      reqMock.mockImplementation(() => mockResponse({ status: 503, ok: false }));
      const result = await wrapper.getContentPropertyV2('zenuml-graph-macro-abc-body');
      expect(result.status).toBe('error');
      expect(result.status === 'error' && result.reason).toBe('http');
      expect(result.status === 'error' && result.httpStatus).toBe(503);
    });

    it('returns error with parse reason on malformed JSON', async () => {
      reqMock.mockImplementation(() => mockResponse({
        status: 200, ok: true,
        json: () => Promise.reject(new Error('Unexpected token')),
      }));
      const result = await wrapper.getContentPropertyV2('zenuml-graph-macro-abc-body');
      expect(result.status).toBe('error');
      expect(result.status === 'error' && result.reason).toBe('parse');
    });

    it('returns error with thrown reason when requestConfluence throws', async () => {
      reqMock.mockImplementation(() => Promise.reject(new Error('network')));
      const result = await wrapper.getContentPropertyV2('zenuml-graph-macro-abc-body');
      expect(result.status).toBe('error');
      expect(result.status === 'error' && result.reason).toBe('thrown');
    });

    it('falls back via _page.getPageId when currentPageId and Forge context are absent (mock returns 456)', async () => {
      wrapper.currentPageId = undefined;
      // Use 200 + empty results so the call goes through pageId-fallback and
      // returns the genuine no-key case (not the new 'page_not_found' for 404).
      reqMock.mockImplementation(() => mockResponse({
        status: 200, ok: true,
        json: () => Promise.resolve({ results: [] }),
      }));
      const result = await wrapper.getContentPropertyV2('zenuml-graph-macro-abc-body');
      expect(result.status).toBe('not_found');
      expect(reqMock).toHaveBeenCalled();
    });

    // ZEN-1170 Defect 1 regression: graph editor doesn't call initializeContext()
    // before invoking this method, so currentPageId is undefined. Without the
    // pageId-fallback chain, every editor legacy load would falsely return
    // status='error' and falsely set legacyLoadBlocked=true, blocking save AND
    // failing to restore the legacy graph body.
    it('regression: derives pageId from forgeGlobal context when currentPageId is unset', async () => {
      wrapper.currentPageId = undefined;
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).forgeContext = {
        extension: { content: { id: 'context-page-789' } },
      };
      reqMock.mockImplementation(() => mockResponse({
        status: 200, ok: true,
        json: () => Promise.resolve({ results: [] }),
      }));
      await wrapper.getContentPropertyV2('zenuml-graph-macro-abc-body');
      expect(reqMock).toHaveBeenCalledWith(expect.stringContaining('/wiki/api/v2/pages/context-page-789/properties?key='));
      (forgeGlobalMod.default as any).forgeContext = null;
    });

    // ZEN-1170 Defect 1 regression: stored DiagramType.Unknown is a valid
    // enum string ('unknown') so a naive `restored.diagramType ?? ...`
    // passes it through, the renderer mounts nothing, and a downstream
    // save would persist CC with type='unknown' that hides the legacy
    // body. The forgeIndex.ts validity-gate treats Unknown the same as
    // missing and infers from populated content fields. This test pins
    // the discriminated-result contract that supports that flow.
    it('regression: returns ok for stored value with DiagramType.Unknown + mermaidCode (caller infers, not us)', async () => {
      const value = { diagramType: 'unknown', mermaidCode: 'graph TD; A-->B' };
      reqMock.mockImplementation(() => mockResponse({
        status: 200, ok: true,
        json: () => Promise.resolve({ results: [{ value, version: { number: 1 } }] }),
      }));
      const result = await wrapper.getContentPropertyV2('zenuml-sequence-macro-abc-body');
      expect(result.status).toBe('ok');
      // We return what was stored; the validity-gate at the caller is
      // responsible for normalising Unknown → inferred type.
      expect(result.status === 'ok' && (result.property.value as any).diagramType).toBe('unknown');
      expect(result.status === 'ok' && (result.property.value as any).mermaidCode).toBe('graph TD; A-->B');
    });

    it('URL-encodes both pageId and key (V2 endpoint)', async () => {
      wrapper.currentPageId = 'page/with space';
      reqMock.mockImplementation(() => mockResponse({
        status: 200, ok: true,
        json: () => Promise.resolve({ results: [] }),
      }));
      await wrapper.getContentPropertyV2('zenuml-graph-macro-with/slash-body');
      expect(reqMock).toHaveBeenCalledWith(expect.stringMatching(/\/wiki\/api\/v2\/pages\/page%2Fwith%20space\/properties\?key=zenuml-graph-macro-with%2Fslash-body/));
    });
  });

  // --- Agent Link discovery (design §S3/S4) --------------------------------
  // Under the spec's forgeGlobal mock (isDiagramly=false, isLite=false), the
  // variant content types resolve to ac:com.zenuml.confluence-addon:*.
  describe('buildDiagramSearchTypesClause', () => {
    it('defaults to all variant content types when no types are given', () => {
      const clause = wrapper.buildDiagramSearchTypesClause();
      expect(clause).toBe(
        'type="ac:com.zenuml.confluence-addon:zenuml-content-sequence" or type="ac:com.zenuml.confluence-addon:zenuml-content-graph"',
      );
    });

    it('narrows to graph only when types=[graph]', () => {
      const clause = wrapper.buildDiagramSearchTypesClause(['graph']);
      expect(clause).toBe('type="ac:com.zenuml.confluence-addon:zenuml-content-graph"');
    });

    it('maps sequence-family types to the shared sequence content type', () => {
      // openapi lives under zenuml-content-sequence (not its own type).
      const clause = wrapper.buildDiagramSearchTypesClause(['openapi']);
      expect(clause).toBe('type="ac:com.zenuml.confluence-addon:zenuml-content-sequence"');
    });

    it('falls back to all variant types when the requested types map to nothing (never emits an empty clause)', () => {
      const clause = wrapper.buildDiagramSearchTypesClause(['flowchart']);
      expect(clause).toContain('zenuml-content-sequence');
      expect(clause).toContain('zenuml-content-graph');
    });

    // Regression (#524): Diagramly stores every diagram under ONE key,
    // `gpt-custom-content-key` (package.json `forge:deploy:diagramly:*`), while
    // lite/full use zenuml-content-sequence/-graph. The clause used to hardcode
    // the lite/full pair for every non-asyncapi variant, so on Diagramly the CQL
    // asked for two types the variant never writes and matched nothing: the
    // homepage feed card showed only example rows, and Agent Link's
    // search_diagrams / list_diagrams returned empty. getMacroContentTypes()
    // already branched on isDiagramly; this clause must agree with it.
    it('asks for the Diagramly storage type on the Diagramly variant', async () => {
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).isDiagramly = true;
      try {
        expect(wrapper.buildDiagramSearchTypesClause()).toBe(
          'type="ac:gptdock-confluence:gpt-custom-content-key"',
        );
      } finally {
        (forgeGlobalMod.default as any).isDiagramly = false;
      }
    });

    // Diagramly has no separate graph type, so a graph-only filter cannot narrow
    // any further — it must still emit the single real type rather than an empty
    // clause (an empty `type=` clause 400s at the search API).
    it('keeps the single Diagramly type even when a narrower filter is requested', async () => {
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).isDiagramly = true;
      try {
        expect(wrapper.buildDiagramSearchTypesClause(['graph'])).toBe(
          'type="ac:gptdock-confluence:gpt-custom-content-key"',
        );
      } finally {
        (forgeGlobalMod.default as any).isDiagramly = false;
      }
    });
  });

  describe('buildDiagramSearchCql', () => {
    it('composes type clause + body text~ + space, recency-ordered', () => {
      const cql = wrapper.buildDiagramSearchCql({ query: 'payment', spaceKey: 'ENG' });
      expect(cql).toContain('text ~ "payment"');
      expect(cql).toContain('space="ENG"');
      expect(cql).toMatch(/order by lastmodified desc$/);
    });

    it('omits the text~ clause when there is no query (list mode)', () => {
      const cql = wrapper.buildDiagramSearchCql({});
      expect(cql).not.toContain('text ~');
      expect(cql).toMatch(/order by lastmodified desc$/);
    });

    it('narrows to the viewer\'s own diagrams with mine', () => {
      expect(wrapper.buildDiagramSearchCql({ mine: true })).toContain(' and contributor = currentUser()');
      expect(wrapper.buildDiagramSearchCql({})).not.toContain('contributor');
    });

    it('neutralizes the closing quote so a query cannot break out of the text ~ "..." value', () => {
      const cql = wrapper.buildDiagramSearchCql({ query: 'a" or type="x' });
      // The query survives only as a single quoted literal — the injected `"`
      // is defused, so it never closes the value early to open a new clause.
      const textMatch = cql.match(/text ~ "([^"]*)"/);
      expect(textMatch).not.toBeNull();
      expect(cql.includes('a"')).toBe(false);
      // ` and ` only joins the type clause to the text clause (the injected
      // `type="x` did NOT become its own top-level clause).
      expect((cql.match(/ and /g) ?? []).length).toBe(1);
    });
  });

  describe('searchCustomContent pagination', () => {
    // A site with more than 250 docs: the v2 endpoint returns one page of 250
    // and a cursor in `_links.next`. Reading only the first page hid every
    // newer doc from the AsyncAPI dashboard and the embed picker.
    const record = (id: number) => ({
      id: String(id),
      title: `Doc ${id}`,
      body: { raw: { value: JSON.stringify({ diagramType: 'AsyncAPI', code: 'asyncapi: 3.0.0' }) } },
    });
    const page = (ids: number[], next?: string) => ({
      results: ids.map(record),
      _links: next ? { next } : {},
    });
    const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);

    // clearAllMocks keeps queued Once values; an unread page from one test
    // must not leak into the next.
    beforeEach(() => vi.mocked(forgeRequest).mockReset());
    afterEach(() => vi.mocked(forgeRequest).mockReset());

    it('asks for the newest-modified first, 250 per call, with raw bodies', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce(page([1]));
      await wrapper.searchCustomContent();
      const url = new URL(String(vi.mocked(forgeRequest).mock.calls[0][0]), 'https://x');
      expect(url.pathname).toBe('/wiki/api/v2/custom-content');
      expect(url.searchParams.get('sort')).toBe('-modified-date');
      expect(url.searchParams.get('limit')).toBe('250');
      expect(url.searchParams.get('body-format')).toBe('raw');
      expect(url.searchParams.getAll('type').length).toBeGreaterThan(0);
    });

    it('follows _links.next until the last page', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(page(range(1, 250), '/wiki/api/v2/custom-content?cursor=a'))
        .mockResolvedValueOnce(page(range(251, 250), '/wiki/api/v2/custom-content?cursor=b'))
        .mockResolvedValueOnce(page([501, 502]));

      const results = await wrapper.searchCustomContent();

      expect(forgeRequest).toHaveBeenCalledTimes(3);
      expect(vi.mocked(forgeRequest).mock.calls[1][0]).toBe('/wiki/api/v2/custom-content?cursor=a');
      expect(vi.mocked(forgeRequest).mock.calls[2][0]).toBe('/wiki/api/v2/custom-content?cursor=b');
      expect(results).toHaveLength(502);
      expect(results.map(r => r.id)).toContain('502');
      expect(trackEvent).toHaveBeenCalledWith(
        'found 502 content in Forge mode', 'searchCustomContent', 'info',
        { search_record_count: 502, search_page_count: 3, is_search_truncated: false, is_search_partial: false },
      );
    });

    it('stops at the cap and reports the read as truncated', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(page(range(1, 2), '/wiki/api/v2/custom-content?cursor=a'))
        .mockResolvedValueOnce(page(range(3, 2), '/wiki/api/v2/custom-content?cursor=b'))
        .mockResolvedValueOnce(page(range(5, 2)));

      const results = await wrapper.searchCustomContent(3);

      expect(forgeRequest).toHaveBeenCalledTimes(2);
      expect(new URL(String(vi.mocked(forgeRequest).mock.calls[0][0]), 'https://x').searchParams.get('limit')).toBe('3');
      expect(results.map(r => r.id)).toEqual(['1', '2', '3']);
      expect(trackEvent).toHaveBeenCalledWith(
        'found 3 content in Forge mode', 'searchCustomContent', 'info',
        { search_record_count: 3, search_page_count: 2, is_search_truncated: true, is_search_partial: false },
      );
    });

    it('defaults to a cap of 2000 records (8 calls)', async () => {
      expect(SEARCH_CUSTOM_CONTENT_MAX_ITEMS).toBe(2000);
      let n = 0;
      vi.mocked(forgeRequest).mockImplementation(async () => {
        n += 1;
        return page(range((n - 1) * 250 + 1, 250), `/wiki/api/v2/custom-content?cursor=${n}`);
      });
      const results = await wrapper.searchCustomContent();
      expect(forgeRequest).toHaveBeenCalledTimes(8);
      expect(results).toHaveLength(2000);
    });

    it('keeps the pages already read when a later page fails', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(page([1, 2], '/wiki/api/v2/custom-content?cursor=a'))
        .mockRejectedValueOnce(new Error('429'));

      const results = await wrapper.searchCustomContent();

      expect(results.map(r => r.id)).toEqual(['1', '2']);
      expect(trackEvent).toHaveBeenCalledWith(
        'found 2 content in Forge mode', 'searchCustomContent', 'info',
        { search_record_count: 2, search_page_count: 1, is_search_truncated: false, is_search_partial: true },
      );
    });

    it('returns an empty list when the first page fails', async () => {
      vi.mocked(forgeRequest).mockRejectedValueOnce(new Error('boom'));
      await expect(wrapper.searchCustomContent()).resolves.toEqual([]);
      expect(trackEvent).toHaveBeenCalledWith(expect.any(String), 'searchCustomContent', 'error');
    });

    it('drops a record repeated across pages and stops on a repeated cursor', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(page([1, 2], '/wiki/api/v2/custom-content?cursor=a'))
        .mockResolvedValueOnce(page([2, 3], '/wiki/api/v2/custom-content?cursor=a'));

      const results = await wrapper.searchCustomContent();

      expect(forgeRequest).toHaveBeenCalledTimes(2);
      expect(results.map(r => r.id)).toEqual(['1', '2', '3']);
    });
  });

  describe('customContentNextUrl', () => {
    it('keeps a /wiki-relative next link', () => {
      expect(customContentNextUrl('/wiki/api/v2/custom-content?cursor=a')).toBe('/wiki/api/v2/custom-content?cursor=a');
    });
    it('adds /wiki to an /api/v2 link', () => {
      expect(customContentNextUrl('/api/v2/custom-content?cursor=a')).toBe('/wiki/api/v2/custom-content?cursor=a');
    });
    it('reduces an absolute link to its path', () => {
      expect(customContentNextUrl('https://example.atlassian.net/wiki/api/v2/custom-content?cursor=a'))
        .toBe('/wiki/api/v2/custom-content?cursor=a');
    });
    it('rejects missing or foreign links', () => {
      expect(customContentNextUrl(undefined)).toBeUndefined();
      expect(customContentNextUrl('')).toBeUndefined();
      expect(customContentNextUrl('/rest/api/content')).toBeUndefined();
    });
  });

  describe('searchDiagramsForge', () => {
    it('runs the CQL search then body-enriches each hit with the exact diagramType + pageId', async () => {
      vi.mocked(forgeRequest).mockImplementation(async (url: string) => {
        if (url.startsWith('/wiki/rest/api/search')) {
          return {
            results: [
              {
                content: { id: '501', space: { key: 'ENG' } },
                excerpt: 'group @@@hl@@@Payment@@@endhl@@@Service',
                lastModified: '2026-07-01T00:00:00Z',
              },
            ],
          };
        }
        if (url === '/wiki/api/v2/custom-content/501?body-format=raw') {
          return {
            id: '501',
            title: 'Checkout flow',
            pageId: '900',
            body: { raw: { value: JSON.stringify({ diagramType: 'OpenAPI', code: 'x' }) } },
            version: { number: 4 },
          };
        }
        throw new Error(`Unexpected forgeRequest url: ${url}`);
      });

      const hits = await wrapper.searchDiagramsForge({ query: 'payment' });

      expect(hits).toEqual([
        {
          contentId: '501',
          title: 'Checkout flow',
          diagramType: 'OpenAPI',
          spaceKey: 'ENG',
          pageId: '900',
          excerpt: 'group PaymentService', // @@@hl@@@ markers stripped
          lastModified: '2026-07-01T00:00:00Z',
        },
      ]);
    });

    it('withLastUpdater expands the history and returns who saved last and when', async () => {
      let requestedUrl = '';
      vi.mocked(forgeRequest).mockImplementation(async (url: string) => {
        if (url.startsWith('/wiki/rest/api/search')) {
          requestedUrl = url;
          return {
            results: [{
              content: { id: '502', space: { key: 'OPS' }, history: { lastUpdated: { by: { displayName: 'Jordan Lee' } } } },
              lastModified: '2026-12-17T00:00:00Z',
              friendlyLastModified: 'Yesterday',
            }],
          };
        }
        return { id: '502', title: 'Release flowchart', pageId: '901', body: { raw: { value: JSON.stringify({ diagramType: 'mermaid' }) } } };
      });

      const hits = await wrapper.searchDiagramsForge({ mine: true, withLastUpdater: true });

      expect(requestedUrl).toContain('expand=content.space,content.history.lastUpdated');
      expect(decodeURIComponent(requestedUrl)).toContain('contributor = currentUser()');
      expect(hits[0]).toMatchObject({ contentId: '502', lastUpdatedBy: 'Jordan Lee', friendlyLastModified: 'Yesterday' });
    });

    it('returns [] and swallows the error when the search call fails', async () => {
      vi.mocked(forgeRequest).mockRejectedValueOnce(new Error('search boom'));
      const hits = await wrapper.searchDiagramsForge({ query: 'x' });
      expect(hits).toEqual([]);
    });

    // Regression for spot-check #3, bug 1: the v1 search endpoint omits
    // content.space from the response unless the caller passes
    // expand=content.space — without it every row's spaceKey comes back "".
    // A mocked response that hand-supplies content.space (as the tests above
    // do) can't catch that; this asserts the actual request shape instead.
    it('requests expand=content.space so the live endpoint populates content.space', async () => {
      let requestedUrl = '';
      vi.mocked(forgeRequest).mockImplementation(async (url: string) => {
        requestedUrl = url;
        return { results: [] };
      });

      await wrapper.searchDiagramsForge({ query: 'payment' });

      expect(requestedUrl).toContain('expand=content.space');
    });

    it('maps content.space.key into spaceKey when the search response includes it', async () => {
      vi.mocked(forgeRequest).mockImplementation(async (url: string) => {
        if (url.startsWith('/wiki/rest/api/search')) {
          return {
            results: [
              {
                content: { id: '777', space: { key: 'MKT' } },
                excerpt: 'plain excerpt',
                lastModified: '2026-07-09T00:00:00Z',
              },
            ],
          };
        }
        if (url === '/wiki/api/v2/custom-content/777?body-format=raw') {
          return {
            id: '777',
            title: 'Marketing flow',
            pageId: '901',
            body: { raw: { value: JSON.stringify({ diagramType: 'sequence', code: 'x' }) } },
            version: { number: 1 },
          };
        }
        throw new Error(`Unexpected forgeRequest url: ${url}`);
      });

      const hits = await wrapper.searchDiagramsForge({ query: 'x' });

      expect(hits).toHaveLength(1);
      expect(hits[0].spaceKey).toBe('MKT');
    });
  });

  // conf-app#368: the native macro-config surface (Confluence's own insert /
  // edit-params dialog) has NO extension.modal but sets
  // extension.macro.isConfiguring / isInserting. Classifying it as display
  // mode stamped every authoring preview render as surface:'viewer' with no
  // custom_content_id — ~3% of all Lite "viewer" macro_viewed events were
  // authoring sessions, which is what #368 misread as ids intermittently
  // going missing at view time.
  describe('isDisplayMode', () => {
    async function withContext(extension: any, fn: () => void) {
      const forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      (forgeGlobalMod.default as any).forgeContext = extension === null ? null : { extension };
      try {
        fn();
      } finally {
        (forgeGlobalMod.default as any).forgeContext = null;
      }
    }

    it('plain page view (no modal, no macro flags) is display mode', async () => {
      await withContext({ type: 'macro', content: { id: '1' } }, () => {
        expect(wrapper.isDisplayMode()).toBe(true);
      });
    });

    it('macro flags present but false is still display mode', async () => {
      await withContext(
        { type: 'macro', macro: { isConfiguring: false, isInserting: false } },
        () => {
          expect(wrapper.isDisplayMode()).toBe(true);
        },
      );
    });

    it('native config surface (isConfiguring, no modal) is NOT display mode', async () => {
      await withContext(
        { type: 'macro', macro: { isConfiguring: true, isInserting: false } },
        () => {
          expect(wrapper.isDisplayMode()).toBe(false);
        },
      );
    });

    it('native insert surface (isInserting, no modal) is NOT display mode', async () => {
      await withContext(
        { type: 'macro', macro: { isConfiguring: false, isInserting: true } },
        () => {
          expect(wrapper.isDisplayMode()).toBe(false);
        },
      );
    });

    it('bridge editor modal is NOT display mode', async () => {
      await withContext(
        { type: 'macro', modal: { macroMode: 'editor' } },
        () => {
          expect(wrapper.isDisplayMode()).toBe(false);
        },
      );
    });

    it('fullscreen viewer modal is display mode, even with inherited macro flags', async () => {
      // Bridge modals inherit the parent extension; an explicit modal
      // macroMode must win over any inherited macro flags.
      await withContext(
        { type: 'macro', modal: { macroMode: 'fullscreen' }, macro: { isConfiguring: true } },
        () => {
          expect(wrapper.isDisplayMode()).toBe(true);
        },
      );
    });
  });

  describe('diagnoseCreateNotFound', () => {
    // Verbatim v2 shapes from lite-stg, 2026-09-11, read as robot1yanhui:
    // - page 999999999999 (no such page): the v2 404 envelope
    // - page 275349583 in an "Add pages"-only space: create/page listed,
    //   create/attachment and our type absent — the population that gets the
    //   bare 404 on POST /api/v2/custom-content
    // - page 275415139, a never-published draft: 404 without get-draft=true,
    //   200 with it, and the draft lists the same create operations
    const notFound = {
      errors: [{ status: 404, code: 'NOT_FOUND', title: 'Cannot find a page with id [456]', detail: null }],
    };
    const pageOnlyBody = {
      id: '456', status: 'current', spaceId: '241762739',
      operations: { results: [
        { operation: 'read', targetType: 'page' },
        { operation: 'update', targetType: 'page' },
        { operation: 'create', targetType: 'page' },
        { operation: 'create', targetType: 'whiteboard' },
      ] },
    };
    const draftBody = {
      id: '456', status: 'draft',
      operations: { results: [
        { operation: 'read', targetType: 'page' },
        { operation: 'update', targetType: 'page' },
        { operation: 'create', targetType: 'attachment' },
        { operation: 'create', targetType: 'ac:test-addon:zenuml-content-sequence' },
      ] },
    };

    it('probes the v2 page operations and reads the Add-pages-only verdict', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce(pageOnlyBody);

      const diagnosis = await wrapper.diagnoseCreateNotFound();

      expect(forgeRequest).toHaveBeenCalledTimes(1);
      expect(forgeRequest).toHaveBeenCalledWith('/wiki/api/v2/pages/456?include-operations=true', 'GET', undefined);
      expect(diagnosis).toMatchObject({
        probe_status: 'ok',
        page_reachable: true,
        page_status: 'current',
        can_create_cc_type: false,
        can_create_attachment: false,
        can_create_page: true,
      });
    });

    it('retries with get-draft=true when the plain probe 404s, and reads the draft operations', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(notFound)
        .mockResolvedValueOnce(draftBody);

      const diagnosis = await wrapper.diagnoseCreateNotFound();

      expect(forgeRequest).toHaveBeenNthCalledWith(1, '/wiki/api/v2/pages/456?include-operations=true', 'GET', undefined);
      expect(forgeRequest).toHaveBeenNthCalledWith(2, '/wiki/api/v2/pages/456?include-operations=true&get-draft=true', 'GET', undefined);
      expect(diagnosis).toMatchObject({
        probe_status: 'ok',
        page_reachable: true,
        page_status: 'draft',
        can_create_attachment: true,
      });
    });

    it('reports page_unreachable with the HTTP status only when the draft probe 404s too', async () => {
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce(notFound)
        .mockResolvedValueOnce(notFound);

      const diagnosis = await wrapper.diagnoseCreateNotFound();

      // Two page reads; a third (space control read) follows only when the
      // context names a space — covered in the describe block below.
      expect(forgeRequest).toHaveBeenNthCalledWith(1, '/wiki/api/v2/pages/456?include-operations=true', 'GET', undefined);
      expect(forgeRequest).toHaveBeenNthCalledWith(2, '/wiki/api/v2/pages/456?include-operations=true&get-draft=true', 'GET', undefined);
      expect(diagnosis).toMatchObject({ probe_status: 'page_unreachable', page_reachable: false, probe_http_status: 404 });
    });

    it('records the real HTTP status and trace id of both probe GETs', async () => {
      const page = withResponseMeta(structuredClone(notFound), { http_status: 404, trace_id: 'p-1', trace_header: 'atl-traceid' });
      const draft = withResponseMeta(structuredClone(notFound), { http_status: 404, trace_id: 'd-2', trace_header: 'atl-traceid' });
      vi.mocked(forgeRequest).mockResolvedValueOnce(page).mockResolvedValueOnce(draft);

      const diagnosis = await wrapper.diagnoseCreateNotFound();

      expect(diagnosis).toMatchObject({
        probe_response_status: 404, probe_trace_id: 'p-1',
        draft_probe_response_status: 404, draft_probe_trace_id: 'd-2',
      });
    });

    it('records the HTTP status and trace id of the failed create on the thrown error and on create_custom_content_no_id', async () => {
      const body = withResponseMeta({ errors: [{ status: 404, code: 'NOT_FOUND', title: 'Not Found', detail: null }] },
        { http_status: 200, trace_id: 'c-9', trace_header: 'x-trace-id' });
      vi.mocked(forgeRequest).mockResolvedValueOnce(body);
      let thrown: any;
      try { await wrapper.createCustomContentV2(buildDiagram()); } catch (e) { thrown = e; }
      expect(thrown).toMatchObject({ errorShape: 'bare_not_found', responseHttpStatus: 200, traceId: 'c-9', traceHeader: 'x-trace-id' });
      const { trackEvent } = await import('@/utils/window');
      expect(trackEvent).toHaveBeenCalledWith('create_custom_content_no_id', 'create_custom_content_no_id', 'error',
        expect.objectContaining({ response_http_status: 200, trace_id: 'c-9', trace_header: 'x-trace-id' }));
    });

    describe('space-level control read when the host page is unreachable', () => {
      let forgeGlobalMod: any;
      beforeEach(async () => {
        forgeGlobalMod = await import('@/model/globals/forgeGlobal');
      });
      afterEach(() => {
        (forgeGlobalMod.default as any).forgeContext = null;
        (wrapper as any).currentSpace = undefined;
        (wrapper as any).currentPageId = undefined;
      });
      function setSpace(space: Record<string, unknown>) {
        (forgeGlobalMod.default as any).forgeContext = {
          extension: { content: { id: '456', type: 'page' }, space },
        };
        (wrapper as any).currentSpace = undefined;
        (wrapper as any).currentPageId = undefined;
      }

      it('reads the space by id and records ok when the caller can still see the space', async () => {
        setSpace({ id: '789', key: 'S' });
        vi.mocked(forgeRequest)
          .mockResolvedValueOnce(notFound)
          .mockResolvedValueOnce(notFound)
          .mockResolvedValueOnce({ id: '789', key: 'S', type: 'global' });

        const diagnosis = await wrapper.diagnoseCreateNotFound();

        expect(forgeRequest).toHaveBeenNthCalledWith(3, '/wiki/api/v2/spaces/789', 'GET', undefined);
        expect(diagnosis).toEqual({
          probe_status: 'page_unreachable', page_reachable: false, probe_http_status: 404,
          space_probe_status: 'ok',
        });
      });

      it('records not_visible with the status when the space read 404s too', async () => {
        setSpace({ id: '789', key: 'S' });
        vi.mocked(forgeRequest)
          .mockResolvedValueOnce(notFound)
          .mockResolvedValueOnce(notFound)
          .mockResolvedValueOnce({ errors: [{ status: 404, code: 'NOT_FOUND', title: 'Not Found', detail: null }] });

        const diagnosis = await wrapper.diagnoseCreateNotFound();

        expect(diagnosis).toMatchObject({ space_probe_status: 'not_visible', space_probe_http_status: 404 });
      });

      it('falls back to a ?keys= listing when the context has only the space key', async () => {
        setSpace({ key: 'S K' });
        vi.mocked(forgeRequest)
          .mockResolvedValueOnce(notFound)
          .mockResolvedValueOnce(notFound)
          .mockResolvedValueOnce({ results: [] });

        const diagnosis = await wrapper.diagnoseCreateNotFound();

        expect(forgeRequest).toHaveBeenNthCalledWith(3, '/wiki/api/v2/spaces?keys=S%20K&limit=1', 'GET', undefined);
        expect(diagnosis).toMatchObject({ space_probe_status: 'not_visible' });
      });

      it('does not read the space when the page probe succeeded', async () => {
        setSpace({ id: '789', key: 'S' });
        vi.mocked(forgeRequest).mockResolvedValueOnce(pageOnlyBody);
        const diagnosis = await wrapper.diagnoseCreateNotFound();
        expect(forgeRequest).toHaveBeenCalledTimes(1);
        expect(diagnosis.space_probe_status).toBeUndefined();
      });

      it('keeps the page verdict and records failed when the space read throws', async () => {
        setSpace({ id: '789', key: 'S' });
        vi.mocked(forgeRequest)
          .mockResolvedValueOnce(notFound)
          .mockResolvedValueOnce(notFound)
          .mockRejectedValueOnce(new TypeError('Failed to fetch'));
        const diagnosis = await wrapper.diagnoseCreateNotFound();
        expect(diagnosis).toMatchObject({ probe_status: 'page_unreachable', space_probe_status: 'failed' });
      });
    });

    it('does not retry on a non-404 error envelope and keeps its status (the v1 route answered 410 Gone)', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({ statusCode: 410, message: 'Gone' });

      const diagnosis = await wrapper.diagnoseCreateNotFound();

      expect(forgeRequest).toHaveBeenCalledTimes(1);
      expect(diagnosis).toEqual({ probe_status: 'page_unreachable', page_reachable: false, probe_http_status: 410 });
    });
  });
  // A macro hosted in a Confluence BLOG POST: the Forge context reports
  // extension.content = { id, type: 'blogpost' }. The v2 custom-content POST
  // must name the blog post as `blogPostId` — `pageId` with a blog post id
  // answers 404 "Unable to find container content. Container content type is
  // page" (lite-stg, 2026-12-04), so no diagram could ever be created in a
  // blog post. Blog-hosted custom content comes back with `blogPostId` and no
  // `pageId`, which the same-page and copy checks must treat as the container.
  describe('blog post host', () => {
    let forgeGlobalMod: any;
    beforeEach(async () => {
      forgeGlobalMod = await import('@/model/globals/forgeGlobal');
    });
    afterEach(() => {
      (forgeGlobalMod.default as any).forgeContext = null;
    });

    function setHost(content: Record<string, unknown>) {
      (forgeGlobalMod.default as any).forgeContext = {
        extension: { content, space: { id: '789', key: 'S' } },
      };
    }

    function postedBody() {
      const call = vi.mocked(forgeRequest).mock.calls.find(
        (c) => c[0] === '/wiki/api/v2/custom-content' && c[1] === 'POST',
      );
      expect(call).toBeDefined();
      return call![2] as Record<string, unknown>;
    }

    // Production spot check (zenuml, 2026-12-04, blog post 3210150070): the
    // backup PNG existed, but every later view POSTed it again and got the v1
    // "same file name" 400, because the existence read went to
    // /api/v2/pages/{blogId}/attachments, which answers 404 for a blog post.
    // /api/v2/blogposts/{id}/attachments returns it.
    it('reads attachments from /blogposts/ when the host is a blog post', async () => {
      setHost({ id: '901', type: 'blogpost' });
      (forgeGlobalMod.default as any).forgeContext.extension.location = 'https://site.atlassian.net/wiki/spaces/S/blog/1';
      vi.mocked(forgeRequest).mockResolvedValue({ results: [{ id: 'att1', downloadLink: '/d' }] });

      const found = await wrapper.getAttachmentsV2('901', { filename: 'zenuml-1.png' });

      expect(vi.mocked(forgeRequest).mock.calls.map((c) => c[0])).toContain(
        '/wiki/api/v2/blogposts/901/attachments?filename=zenuml-1.png',
      );
      expect(found.map((a: any) => a.id)).toEqual(['att1']);
    });

    // Orphans on blog posts all read as probe_failed with
    // "Could not find page with id ...": the probe listed /pages/{blogId}.
    it('probes orphan recovery under /blogposts/ when the host is a blog post', async () => {
      setHost({ id: '901', type: 'blogpost' });
      vi.mocked(forgeRequest).mockResolvedValue({ results: [] });

      const result = await wrapper.probeOrphanRecovery('901', '3916300417');

      const urls = vi.mocked(forgeRequest).mock.calls.map((c) => String(c[0]));
      expect(urls.filter((u) => u.startsWith('/wiki/api/v2/blogposts/901/custom-content?type='))).toHaveLength(2);
      expect(urls.some((u) => u.includes('/api/v2/pages/901/'))).toBe(false);
      expect(result.recoverable).toBe(false);
    });

    it('still probes /pages/ for another content id than the blog-post host', async () => {
      setHost({ id: '901', type: 'blogpost' });
      vi.mocked(forgeRequest).mockResolvedValue({ results: [] });

      await wrapper.probeOrphanRecovery('555', '3916300417');

      const urls = vi.mocked(forgeRequest).mock.calls.map((c) => String(c[0]));
      expect(urls.filter((u) => u.startsWith('/wiki/api/v2/pages/555/custom-content?type='))).toHaveLength(2);
    });

    it('still reads /pages/ for another content id than the blog-post host', async () => {
      setHost({ id: '901', type: 'blogpost' });
      (forgeGlobalMod.default as any).forgeContext.extension.location = 'https://site.atlassian.net/wiki/spaces/S/blog/1';
      vi.mocked(forgeRequest).mockResolvedValue({ results: [] });

      await wrapper.getAttachmentsV2('555', { filename: 'zenuml-1.png' });

      expect(vi.mocked(forgeRequest).mock.calls.map((c) => c[0])).toContain(
        '/wiki/api/v2/pages/555/attachments?filename=zenuml-1.png',
      );
    });

    it('can distinguish a JSON HTTP error from an empty v2 attachment list', async () => {
      setHost({ id: '901', type: 'blogpost' });
      const error = new Error('HTTP 403');
      vi.mocked(forgeRequest).mockImplementation(async (_url, _method, _data, options) => {
        if (options?.throwOnHttpError) throw error;
        return { errors: [{ status: 403 }] };
      });

      await expect(wrapper.getAttachmentsV2('901', { filename: 'zenuml-1.json' }, {
        throwOnHttpError: true,
      })).rejects.toBe(error);
    });

    it('creates under blogPostId, not pageId, when the host is a blog post', async () => {
      setHost({ id: '901', type: 'blogpost' });
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: 'new-cc-1', version: { number: 1 } });

      await wrapper.createCustomContentV2(buildDiagram());

      const body = postedBody();
      expect(body.blogPostId).toBe('901');
      expect(body).not.toHaveProperty('pageId');
      expect(body).not.toHaveProperty('spaceId');
    });

    it('still creates under pageId when the host is a page', async () => {
      setHost({ id: '902', type: 'page' });
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: 'new-cc-1', version: { number: 1 } });

      await wrapper.createCustomContentV2(buildDiagram());

      const body = postedBody();
      expect(body.pageId).toBe('902');
      expect(body).not.toHaveProperty('blogPostId');
    });

    it('falls back to the space for a blog post reporting the draft sentinel "0"', async () => {
      setHost({ id: '0', type: 'blogpost' });
      vi.mocked(forgeRequest).mockResolvedValueOnce({ id: 'new-cc-1', version: { number: 1 } });

      await wrapper.createCustomContentV2(buildDiagram());

      const body = postedBody();
      expect(body.spaceId).toBe('789');
      expect(body).not.toHaveProperty('blogPostId');
      expect(body).not.toHaveProperty('pageId');
    });

    it('updates blog-hosted content in place instead of forking it on every save', async () => {
      const ccId = 'blog-cc-1';
      (wrapper as any)._page.countMacros = vi.fn().mockResolvedValue(1);
      vi.mocked(forgeRequest)
        .mockResolvedValueOnce({
          id: ccId,
          blogPostId: '456', // the AtlasPage mock's host id
          type: 'ac:com.zenuml.confluence-addon:zenuml-content-sequence',
          status: 'current',
          version: { number: 2 },
          body: { raw: { value: JSON.stringify({ code: 'old', diagramType: 'sequence' }) } },
        })
        .mockResolvedValueOnce({ id: ccId, version: { number: 3 } });

      const result = await wrapper.saveCustomContentV2(ccId, {
        id: ccId, code: 'edited', diagramType: 'sequence', source: 'custom-content',
      } as any);

      const writeCall = vi.mocked(forgeRequest).mock.calls[1];
      expect(writeCall[0]).toBe(`/wiki/api/v2/custom-content/${ccId}`);
      expect(writeCall[1]).toBe('PUT');
      expect(result?.id).toBe(ccId);
    });

    it('flags blog-hosted content shown on another page as a cross-page copy', async () => {
      vi.mocked(forgeRequest).mockResolvedValueOnce({
        id: 'cc-1',
        blogPostId: '456',
        body: { raw: { value: JSON.stringify({ code: 'A.method', diagramType: 'sequence' }) } },
      });
      vi.spyOn(wrapper._page, 'getPageId').mockResolvedValue('page-1');

      const result = await wrapper.loadCustomContentWithOrphanRecovery(
        'page-1', 'cc-1', { copyCheckMode: 'cross-page-only' });

      expect(result.customContent?.value.isCopy).toBe(true);
      expect(result.customContent?.value.copyReason).toBe('cross-page');
    });

    it('probes the blog post operations, not the page endpoint, after a failed create', async () => {
      setHost({ id: '901', type: 'blogpost' });
      vi.mocked(forgeRequest).mockResolvedValueOnce({
        id: '901', status: 'current',
        operations: { results: [
          { operation: 'read', targetType: 'blogpost' },
          { operation: 'create', targetType: 'blogpost' },
        ] },
      });

      const diagnosis = await wrapper.diagnoseCreateNotFound();

      expect(forgeRequest).toHaveBeenCalledWith('/wiki/api/v2/blogposts/901?include-operations=true', 'GET', undefined);
      expect(diagnosis).toMatchObject({ probe_status: 'ok', page_reachable: true, can_create_cc_type: false });
    });
  });
});
