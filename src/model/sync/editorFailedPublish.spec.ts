import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  view: { submit: vi.fn(async () => undefined), close: vi.fn(async () => undefined) },
  isInserting: vi.fn(async () => true),
  isConfiguring: vi.fn(async () => false),
}));
vi.mock('@/model/globals/forgeGlobal', () => ({
  getView: vi.fn(async () => h.view),
  isInserting: h.isInserting,
  isConfiguring: h.isConfiguring,
}));
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }));
vi.mock('@/EventBus', () => ({ default: { $emit: vi.fn(), $on: vi.fn(), $off: vi.fn() } }));

import { commitEditorPublishAfterFailedWrite } from './editorFailedPublish';

const KEY = 'abcdef0123456789abcd';
const context = { cloudId: 'c1', accountId: 'me' };

// Shared by the Diagram (code) editor and the Graph editor.
describe('commitEditorPublishAfterFailedWrite', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    h.isInserting.mockResolvedValue(true);
    h.isConfiguring.mockResolvedValue(false);
  });

  it('Graph insert: submits a flagged config that keeps the editor mode, no id, no uuid', async () => {
    const r = await commitEditorPublishAfterFailedWrite({
      diagram: { diagramType: 'graph', graphXml: '<mxGraphModel/>', title: 'Flow', draftKey: KEY },
      context, macroType: 'graph', draftKey: KEY, boundByDraftKey: false, pageId: '100',
      extraConfig: { graphEditorMode: 'board' }, configReferencesContent: false, error: new Error('x'),
    });
    expect(r).toBe('committed');
    expect(h.view.submit).toHaveBeenCalledWith({ config: { graphEditorMode: 'board', draftKey: KEY, updatedAt: expect.any(String) } });
    expect(localStorage.getItem(`zenuml.sync.c1.dk:${KEY}`)).not.toBeNull();
  });

  it('binds a macro found by draftKey when its edit fails on a submittable surface', async () => {
    h.isInserting.mockResolvedValue(false);
    h.isConfiguring.mockResolvedValue(true);
    await commitEditorPublishAfterFailedWrite({
      diagram: { id: '55', source: 'custom-content', diagramType: 'graph', graphXml: '<x/>', draftKey: KEY },
      context, macroType: 'graph', draftKey: KEY, boundByDraftKey: true, pageId: '100', baseVersion: 2,
      configReferencesContent: false, error: new Error('x'),
    });
    expect(h.view.submit).toHaveBeenCalledWith({ config: expect.objectContaining({ customContentId: '55', draftKey: KEY }) });
  });

  it('closes (no submit) for a failed edit in the in-viewer Edit modal', async () => {
    h.isInserting.mockResolvedValue(false);
    await commitEditorPublishAfterFailedWrite({
      diagram: { id: '55', source: 'custom-content', diagramType: 'sequence', code: 'A->B' },
      context, macroType: 'sequence', boundByDraftKey: false, pageId: '100', baseVersion: 2,
      configReferencesContent: true, error: new Error('x'),
    });
    expect(h.view.close).toHaveBeenCalledTimes(1);
    expect(h.view.submit).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('zenuml.sync.c1.cc:55')!).baseVersion).toBe(2);
  });

  it('refuses to flag a macro whose config already names content (copy / legacy uuid)', async () => {
    const r = await commitEditorPublishAfterFailedWrite({
      diagram: { diagramType: 'graph', graphXml: '<x/>' },
      context, macroType: 'graph', draftKey: KEY, boundByDraftKey: false, pageId: '100',
      configReferencesContent: true, error: new Error('x'),
    });
    expect(r).toBe('not-committable');
    expect(h.view.submit).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });
});
