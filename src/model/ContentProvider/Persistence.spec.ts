import {saveToPlatform, LegacyLoadBlockedSaveError, InvalidSavedContentIdError} from "@/model/ContentProvider/Persistence";
import {NULL_DIAGRAM, DiagramType} from "@/model/Diagram/Diagram";
import {vi} from "vitest";
import ApWrapper2 from "../ApWrapper2";
import { trackAnalyticsEvent } from "@/utils/analytics/trackAnalyticsEvent";
import { captureMacroDashboardEvent } from "@/utils/analytics/captureMacroDashboardEvent";
import { syncCustomContent } from "@/services/CustomContent";
import { activateEditRecoveryAfterSave } from "@/utils/paywall/editRecoveryActivation";
import forgeGlobal from "@/model/globals/forgeGlobal";
import { _resetCreationFlowForTesting, getCreationFlowProps } from "@/utils/analytics/creationFlow";
import macroMetrics from "@/services/MacroMetrics";
import { markCsatPending } from "@/utils/csat";
import { armTeamShareIfEligible } from "@/utils/teamShare";
import { EditorState, Transaction } from '@codemirror/state';
import {
  recordEditorTransaction,
  resetEditorMutationSession,
  startEditorMutationSession,
} from '@/utils/analytics/editorMutationTelemetry';

global.fetch = () => Promise.resolve(new Response("mock fetch success"));

// mockSave = apWrapper.createCustomContentV2; mockUpdate = apWrapper.saveCustomContentV2
const mockSave = vi.fn((_d?: any): any => ({id: "mocked_custom_content_id"}));
const mockUpdate = vi.fn((_id?: string, _d?: any): any => ({id: "mocked_custom_content_id"}));
const mockGetMacroData = async () => {
  return {
    "uuid": "uuid_from_macro_data"
  }
};

//@ts-ignore
const mockApWrapper: ApWrapper2 = {
  getMacroData: mockGetMacroData,
  createCustomContentV2: mockSave,
  saveCustomContentV2: mockUpdate,
};

vi.mock("@/utils/analytics/captureMacroDashboardEvent", () => ({ captureMacroDashboardEvent: vi.fn() }));

vi.mock("@/utils/analytics/trackAnalyticsEvent", () => ({
  trackAnalyticsEvent: vi.fn(),
  trackBeforeCommit: vi.fn(async () => undefined),
}));

vi.mock("@/utils/csat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/csat")>()),
  markCsatPending: vi.fn(),
}));

vi.mock("@/utils/teamShare", () => ({ armTeamShareIfEligible: vi.fn() }));

vi.mock("@/utils/paywall/editRecoveryActivation", () => ({ activateEditRecoveryAfterSave: vi.fn() }));

vi.mock("@/services/CustomContent", () => ({
  syncCustomContent: vi.fn(),
}));

vi.mock("@/services/MacroMetrics", () => ({
  default: {
    reportMacroMetrics: vi.fn(() => Promise.resolve()),
    getMacroMetrics: vi.fn(() => Promise.resolve()),
  },
}));

describe('Persistence', function () {

  beforeEach(() => {
    mockSave.mockClear();
    mockUpdate.mockClear();
    vi.mocked(trackAnalyticsEvent).mockClear();
    vi.mocked(captureMacroDashboardEvent).mockClear();
    vi.mocked(syncCustomContent).mockClear();
    vi.mocked(markCsatPending).mockReset();
    vi.mocked(armTeamShareIfEligible).mockReset();
    vi.mocked(armTeamShareIfEligible).mockResolvedValue(false);
    // Reset Forge context so each test starts from a known baseline.
    (forgeGlobal as any).forgeContext = undefined;
    _resetCreationFlowForTesting();
    resetEditorMutationSession();
  });

  describe('edit recovery activation (first successful save)', () => {
    const diagram = () => ({ ...NULL_DIAGRAM, id: 'existing-id', source: 'custom-content', diagramType: DiagramType.Sequence }) as any;
    it('runs after the content write succeeded, and its failure never fails the save', async () => {
      vi.mocked(activateEditRecoveryAfterSave).mockClear();
      vi.mocked(activateEditRecoveryAfterSave).mockRejectedValueOnce(new Error('offline'));
      await expect(saveToPlatform(diagram(), mockApWrapper)).resolves.toBe('mocked_custom_content_id');
      expect(activateEditRecoveryAfterSave).toHaveBeenCalledTimes(1);
    });
    it('does not run when the save itself failed', async () => {
      vi.mocked(activateEditRecoveryAfterSave).mockClear();
      mockUpdate.mockReturnValueOnce({ id: undefined } as any);
      await expect(saveToPlatform(diagram(), mockApWrapper)).rejects.toBeInstanceOf(InvalidSavedContentIdError);
      expect(activateEditRecoveryAfterSave).not.toHaveBeenCalled();
      expect(captureMacroDashboardEvent).not.toHaveBeenCalled();
    });
  });

  describe('create vs update routing', () => {
    it('updates in place via saveCustomContentV2 for an existing custom-content diagram', async () => {
      const diagram = { ...NULL_DIAGRAM, id: 'existing-id', source: 'custom-content', diagramType: DiagramType.Sequence } as any;
      await saveToPlatform(diagram, mockApWrapper);
      expect(mockUpdate).toHaveBeenCalledWith('existing-id', diagram);
      expect(mockSave).not.toHaveBeenCalled();
    });

    it.each([
      ['existing-id', 'macro_save_succeeded'],
      ['forked-id', 'macro_create_succeeded'],
    ])('records the D1 event for the content ID that was actually saved (%s)', async (savedId, event) => {
      mockUpdate.mockReturnValueOnce({ id: savedId });
      await saveToPlatform({ ...NULL_DIAGRAM, id: 'existing-id', source: 'custom-content', diagramType: DiagramType.Sequence }, mockApWrapper);
      expect(captureMacroDashboardEvent).toHaveBeenCalledExactlyOnceWith(event);
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('macro_save_succeeded', expect.any(Object));
    });

    it('creates via createCustomContentV2 for a new diagram (no id)', async () => {
      const diagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Sequence } as any;
      await saveToPlatform(diagram, mockApWrapper);
      expect(mockSave).toHaveBeenCalledWith(diagram);
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('creates (never updates the source) for a copied diagram that still carries the source id', async () => {
      const diagram = { ...NULL_DIAGRAM, id: 'source-id', source: 'custom-content', isCopy: true, diagramType: DiagramType.Sequence } as any;
      await saveToPlatform(diagram, mockApWrapper);
      expect(mockSave).toHaveBeenCalledWith(diagram);
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('creates when the diagram has an id but a non-custom-content source', async () => {
      const diagram = { ...NULL_DIAGRAM, id: 'legacy-id', source: 'content-property', diagramType: DiagramType.Sequence } as any;
      await saveToPlatform(diagram, mockApWrapper);
      expect(mockSave).toHaveBeenCalledWith(diagram);
      expect(mockUpdate).not.toHaveBeenCalled();
    });
  });

  it('does NOT report macro metrics on save — the editor iframe is torn down on submit/close, which would kill a long enumeration; reporting is moved to editor-open', async () => {
    vi.mocked(macroMetrics.reportMacroMetrics).mockClear();
    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence }, mockApWrapper);
    expect(macroMetrics.reportMacroMetrics).not.toHaveBeenCalled();
  })

  it('forwards forgeContext.localId to syncCustomContent as the macroUuid', async () => {
    (forgeGlobal as any).forgeContext = { localId: 'forge-local-id' };
    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence }, mockApWrapper);
    expect(syncCustomContent).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'mocked_custom_content_id' }),
      DiagramType.Sequence,
      'forge-local-id',
    );
  })

  it('falls back to legacy guestParams.uuid when forge localId is absent', async () => {
    (forgeGlobal as any).forgeContext = { localId: undefined };
    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence }, mockApWrapper);
    expect(syncCustomContent).toHaveBeenCalledWith(
      expect.anything(),
      DiagramType.Sequence,
      'uuid_from_macro_data',
    );
  })

  it('falls back to empty string when neither localId nor legacy uuid is set', async () => {
    (forgeGlobal as any).forgeContext = { localId: undefined };
    const wrapperWithoutLegacyUuid = {
      ...mockApWrapper,
      getMacroData: async () => ({}),
    } as ApWrapper2;
    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence }, wrapperWithoutLegacyUuid);
    expect(syncCustomContent).toHaveBeenCalledWith(
      expect.anything(),
      DiagramType.Sequence,
      '',
    );
  })

  it('should fire macro_create_succeeded for a new diagram', async () => {
    // NULL_DIAGRAM has id: '' so isNew = true
    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence }, mockApWrapper);
    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      "macro_create_succeeded",
      expect.objectContaining({
        macro_type: expect.any(String),
        operation_mode: "create",
      })
    );
  })

  it('macro_create_succeeded carries content_id, custom_content_id, attachment_name from the freshly saved customContent', async () => {
    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence }, mockApWrapper);
    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      "macro_create_succeeded",
      expect.objectContaining({
        content_id: "mocked_custom_content_id",
        custom_content_id: "mocked_custom_content_id",
        attachment_name: "zenuml-mocked_custom_content_id.png",
      })
    );
  })

  it('macro_create_succeeded carries the creation origin handed over by the byline (#614)', async () => {
    (forgeGlobal as any).forgeContext = { extension: { modal: { macroMode: 'editor', creationOrigin: 'byline_editor' } } };
    _resetCreationFlowForTesting();
    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence }, mockApWrapper);
    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      "macro_create_succeeded",
      expect.objectContaining({ creation_origin: 'byline_editor', creation_flow_id: expect.any(String) })
    );
  })

  it('macro_create_succeeded defaults to page_editor and shares its flow id with the start event (#614)', async () => {
    _resetCreationFlowForTesting();
    const started = getCreationFlowProps();
    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence }, mockApWrapper);
    const call = vi.mocked(trackAnalyticsEvent).mock.calls.find(c => c[0] === 'macro_create_succeeded')!;
    expect(call[1]).toMatchObject({ creation_origin: 'page_editor', creation_flow_id: started.creation_flow_id });
  })

  it('macro_save_succeeded carries no creation properties (#614)', async () => {
    await saveToPlatform({ ...NULL_DIAGRAM, id: 'existing', diagramType: DiagramType.Sequence }, mockApWrapper);
    const call = vi.mocked(trackAnalyticsEvent).mock.calls.find(c => c[0] === 'macro_save_succeeded')!;
    expect(call[1]).not.toHaveProperty('creation_origin');
    expect(call[1]).not.toHaveProperty('creation_flow_id');
  })

  it('macro_create_succeeded carries a numeric save_duration_ms (publish latency)', async () => {
    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence }, mockApWrapper);
    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      "macro_create_succeeded",
      expect.objectContaining({
        save_duration_ms: expect.any(Number),
      })
    );
    const [, props] = vi.mocked(trackAnalyticsEvent).mock.calls[0];
    expect((props as any).save_duration_ms).toBeGreaterThanOrEqual(0);
  })

  it('macro_save_succeeded carries a numeric save_duration_ms (publish latency)', async () => {
    await saveToPlatform({ ...NULL_DIAGRAM, id: 'existing-id', diagramType: DiagramType.Sequence }, mockApWrapper);
    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      "macro_save_succeeded",
      expect.objectContaining({
        save_duration_ms: expect.any(Number),
      })
    );
  })

  it('should fire macro_save_succeeded for an existing diagram', async () => {
    await saveToPlatform({ ...NULL_DIAGRAM, id: 'existing-id', diagramType: DiagramType.Sequence }, mockApWrapper);
    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      "macro_save_succeeded",
      expect.objectContaining({
        macro_type: expect.any(String),
        operation_mode: "edit",
      })
    );
  })

  it('macro_save_succeeded carries the text editor replacement-session summary', async () => {
    const oldDoc = 'A -> B: hello';
    startEditorMutationSession({
      initialCode: oldDoc,
      macroType: 'sequence',
      operationMode: 'edit',
      customContentId: 'existing-id',
      journeyId: 'journey-1',
      sessionId: 'session-1',
      openedAt: 1_000,
    }, {
      now: () => 1_500,
      readAttribution: () => null,
    });
    const transaction = EditorState.create({ doc: oldDoc }).update({
      changes: { from: 0, to: oldDoc.length, insert: 'A -> B: goodbye' },
      annotations: Transaction.userEvent.of('input.paste'),
    });
    recordEditorTransaction(transaction);
    vi.mocked(trackAnalyticsEvent).mockClear();

    await saveToPlatform({ ...NULL_DIAGRAM, id: 'existing-id', diagramType: DiagramType.Sequence }, mockApWrapper);

    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      'macro_save_succeeded',
      expect.objectContaining({
        journey_id: 'journey-1',
        session_id: 'session-1',
        had_global_replace: true,
        global_replace_count: 1,
        post_replace_local_edit_count: 0,
        net_delta_from_open_bucket: 'medium',
        delta_from_last_replace_bucket: 'none',
      }),
    );
  })

  // Copies enter the macro_save_succeeded branch because diagram.id is set to
  // the SOURCE customContentId, but saveToPlatform creates
  // a brand new record with a DIFFERENT id. Analytics must tag the new id, not
  // the source id from context. Without the explicit override, central
  // enrichment would join the event to the wrong customContent.
  it('macro_save_succeeded for a copied diagram tags the freshly saved id, not the source id', async () => {
    await saveToPlatform(
      { ...NULL_DIAGRAM, id: 'source-id', isCopy: true, diagramType: DiagramType.Sequence } as any,
      mockApWrapper
    );
    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      "macro_save_succeeded",
      expect.objectContaining({
        content_id: "mocked_custom_content_id",
        custom_content_id: "mocked_custom_content_id",
        attachment_name: "zenuml-mocked_custom_content_id.png",
      })
    );
  })

  describe('team-share arming (first create)', () => {
    it('arms the share prompt on a first create and then skips the CSAT trigger', async () => {
      vi.mocked(armTeamShareIfEligible).mockResolvedValue(true);
      await saveToPlatform({ ...NULL_DIAGRAM, title: 'Checkout flow', diagramType: DiagramType.Sequence }, mockApWrapper);
      expect(armTeamShareIfEligible).toHaveBeenCalledWith({
        contentId: 'mocked_custom_content_id',
        diagramTitle: 'Checkout flow',
        apWrapper: mockApWrapper,
      });
      expect(markCsatPending).not.toHaveBeenCalled();
    });

    it('keeps the CSAT trigger when the prompt is not armed', async () => {
      await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence }, mockApWrapper);
      expect(armTeamShareIfEligible).toHaveBeenCalledTimes(1);
      expect(markCsatPending).toHaveBeenCalledTimes(1);
    });

    it('never fails the save, and keeps CSAT, when arming throws', async () => {
      vi.mocked(armTeamShareIfEligible).mockRejectedValue(new Error('boom'));
      await expect(
        saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence }, mockApWrapper),
      ).resolves.toBe('mocked_custom_content_id');
      expect(markCsatPending).toHaveBeenCalledTimes(1);
    });

    it('does not arm on an edit of an existing diagram, and keeps CSAT', async () => {
      await saveToPlatform({ ...NULL_DIAGRAM, id: 'existing', source: 'custom-content', diagramType: DiagramType.Sequence } as any, mockApWrapper);
      expect(armTeamShareIfEligible).not.toHaveBeenCalled();
      expect(markCsatPending).toHaveBeenCalledTimes(1);
    });

    it('does not arm for an Embed diagram', async () => {
      await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Embed }, mockApWrapper);
      expect(armTeamShareIfEligible).not.toHaveBeenCalled();
    });
  });

  it('should NOT fire analytics for Embed diagram type', async () => {
    await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Embed }, mockApWrapper);
    expect(trackAnalyticsEvent).not.toHaveBeenCalled();
  })

  // ZEN-1170 Defect 1
  describe('legacyLoadBlocked sentinel', () => {
    it('refuses save with LegacyLoadBlockedSaveError when legacyLoadBlocked is true', async () => {
      const blocked = {
        ...NULL_DIAGRAM,
        diagramType: DiagramType.Sequence,
        legacyLoadBlocked: true,
      };
      await expect(saveToPlatform(blocked as any, mockApWrapper)).rejects.toBeInstanceOf(LegacyLoadBlockedSaveError);
    });

    it('does NOT call storage save when legacyLoadBlocked is true', async () => {
      const blocked = {
        ...NULL_DIAGRAM,
        diagramType: DiagramType.Sequence,
        legacyLoadBlocked: true,
      };
      try { await saveToPlatform(blocked as any, mockApWrapper); } catch {}
      expect(mockSave).not.toHaveBeenCalled();
    });

    it('does NOT call syncCustomContent or fire analytics when legacyLoadBlocked is true', async () => {
      const blocked = {
        ...NULL_DIAGRAM,
        diagramType: DiagramType.Sequence,
        legacyLoadBlocked: true,
      };
      try { await saveToPlatform(blocked as any, mockApWrapper); } catch {}
      expect(syncCustomContent).not.toHaveBeenCalled();
      expect(trackAnalyticsEvent).not.toHaveBeenCalled();
    });

    it('still saves normally when legacyLoadBlocked is undefined or false', async () => {
      await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, legacyLoadBlocked: false } as any, mockApWrapper);
      expect(mockSave).toHaveBeenCalledTimes(1);
    });

    // ZEN-1170 Defect 1 regression: when a sequence editor encounters a stale
    // customContentId AND a legacy storageUuid AND the content-property read
    // returns 403/5xx/parse-error/unexpected-shape, the editor constructs a
    // placeholder doc that MUST carry legacyLoadBlocked=true. Persistence
    // guard refuses save regardless of doc shape (NULL_DIAGRAM-shaped, empty
    // code, etc).
    it('regression: mixed-state placeholder doc (NULL_DIAGRAM shape + legacyLoadBlocked) is refused', async () => {
      const mixedStatePlaceholder = {
        ...NULL_DIAGRAM,
        diagramType: DiagramType.Sequence,
        code: '',
        mermaidCode: '',
        plantUmlCode: '',
        isNew: false,
        legacyLoadBlocked: true,
      };
      await expect(saveToPlatform(mixedStatePlaceholder as any, mockApWrapper))
        .rejects.toBeInstanceOf(LegacyLoadBlockedSaveError);
      expect(mockSave).not.toHaveBeenCalled();
      expect(syncCustomContent).not.toHaveBeenCalled();
    });
  });

  // conf-app#320: a save whose persistence returned no usable id must NOT be
  // treated as success. Previously String(undefined) === "undefined" leaked into
  // macro_create_succeeded AND back into the macro config (permanent orphan).
  describe('invalid saved id (conf-app#320)', () => {
    for (const badId of [undefined, null, 'undefined', ''] as const) {
      it(`throws InvalidSavedContentIdError when the saved customContent id is ${JSON.stringify(badId)}`, async () => {
        mockSave.mockReturnValueOnce({ id: badId } as any);
        await expect(saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence }, mockApWrapper))
          .rejects.toBeInstanceOf(InvalidSavedContentIdError);
      });
    }

    it('does NOT fire macro_create_succeeded or syncCustomContent when the saved id is invalid', async () => {
      mockSave.mockReturnValueOnce({ id: undefined } as any);
      try { await saveToPlatform({ ...NULL_DIAGRAM, diagramType: DiagramType.Sequence }, mockApWrapper); } catch {}
      expect(trackAnalyticsEvent).not.toHaveBeenCalled();
      expect(syncCustomContent).not.toHaveBeenCalled();
    });
  });
});
