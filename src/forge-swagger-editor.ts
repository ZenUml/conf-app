import SwaggerEditorBundle from 'swagger-editor'
import { httpStatusProp, viewSubmitFailedProps } from '@/utils/analytics/legacyErrorProps';
import "swagger-editor/dist/swagger-editor.css";
import "./assets/swagger-editor.css";
import { editorSourcePlugin } from './utils/openapi/editorSource'
import type { PublishReview } from '@/utils/analytics/types'

import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import SwaggerEditor from "@/components/react/SwaggerEditor";
// @ts-ignore
import './assets/tailwind.css'

import OpenApiExample from '@/model/OpenApi/OpenApiExample'
import './utils/IgnoreEsc'
import { Diagram, NULL_DIAGRAM } from "@/model/Diagram/Diagram";
import { openDocument } from '@/utils/documentOpening/openDocument';
import { buildOpenApiEditorTarget } from '@/utils/documentOpening/targets/openApiTarget';
import { saveToPlatform, LoadFailedSaveError } from "@/model/ContentProvider/Persistence";
import { diagnoseSaveFailure, GENERIC_SAVE_FAILED_MESSAGE } from "@/model/saveFailureDiagnosis";
import globals from "@/model/globals";
import { trackEvent } from '@/utils/window';
import { toast } from '@/utils/toast';
import { isNoPageEditPermissionError } from '@/features/titleDraft/canEdit';
import { showNoPageEditPermissionNotice } from '@/features/titleDraft/noPageEditPermissionNotice';
import { trackAnalyticsEvent } from "@/utils/analytics/trackAnalyticsEvent";
import { markPublishClicked, trackPublishCompleted } from "@/utils/analytics/publishTiming";
import { getCreationFlowProps } from '@/utils/analytics/creationFlow';
import { markEditorAuthoringStarted, registerEditorCloseTracking } from "@/utils/analytics/editorCloseOutcome";
import forgeGlobal, { getView, getContext as initForgeContext, isInserting, isConfiguring } from '@/model/globals/forgeGlobal';
import EventBus from '@/EventBus';
import store from "@/model/store2";
import { startEditJourney, endEditJourney, getOrCreateSession, getEditJourneyId, continueEditJourney, setEditJourneyMeta } from '@/utils/journeyTracking';
import uuidv4 from '@/utils/uuid';
import { computed, createApp, defineComponent, h } from 'vue';
import EditorMcpPromo from '@/components/AgentLink/EditorMcpPromo.vue';
import SyntaxErrorBox from "@/components/SyntaxErrorBox.vue";
import { validateOpenApiSpec } from '@/utils/openapi/validate';
import { getRepairSession } from '@/features/autoRepair/session';
import { debounce } from 'lodash';
import { tryPageEditorPaywall } from '@/utils/paywall/mountPaywallGate';
import { installRestoreDraftBanner } from '@/utils/restoreDraftBanner';
import { reportOrphanMacroRepaired } from '@/utils/orphanTelemetry';
import { isValidCustomContentId } from '@/utils/customContentId';
import { decideWriteback, deriveWritebackSignals } from "@/model/writebackGate";

installRestoreDraftBanner();
import SwaggerForgeEditorShell from '@/components/OpenApi/SwaggerForgeEditorShell.vue';
import { resolveEffectiveCustomContentId } from '@/utils/effectiveCustomContentId';
import {
  buildOpenApiSaveDiagram,
  captureOpenApiEditorBaseline,
  createOpenApiEditorState,
  hasOpenApiEditorChanges,
  openApiEditorDoc,
  type OpenApiEditorBaseline,
} from '@/model/OpenApi/OpenApiEditorState';
import { notifyAiTitleSaved } from '@/composables/useAutoTitle';
import { savedClosePayload } from '@/utils/editorClosePayload';
import { errorMessage } from '@/lib/errors.js';

// Captured at editor open from extension.config.uuid; forwarded back through
// view.submit's replace-semantics so Connect-era guestParams.uuid survives.
let originalConfigUuid: string | undefined;

// ZEN-1170 Defect 2b: captured at editor open so the save callback can detect
// when the persisted id differs from the macro's stale config id and repair
// the macro XML via view.submit({config:...}).
//
// Captured from OpenedDocument.origin once mountEditorDocument's
// openDocument() call resolves (Slice 1 of the content-opening
// unification) — replaces the old module-scope originalCustomContentId /
// recoveryPageId variables the save handler used to read directly.
let capturedOrigin: { originalCustomContentId?: string; recoveryPageId?: string; recoveredFromOrphan: boolean } =
  { recoveredFromOrphan: false };
// True when this editor was opened from the "My API Documents" dashboard's Edit
// action — a standalone modal carrying the id via modal.customContentId, with no
// macro on the dashboard space page. On that path the shared loader
// false-positives isCopy=true, so the save must pin the id + clear isCopy to
// update in place. Mirrors the AsyncAPI editor's isDashboardEdit/pinToId guard.
let isDashboardEdit = false;
// Only pin the save when the target doc genuinely loaded with content. A failed
// load cannot be saved at all (doc.loadError, Figma 01.05).
let dashboardEditDocLoaded = false;

let openApiValidationRevision = 0;
const debouncedValidateOpenApi = debounce(async (spec: string, revision: number) => {
  if (!spec) {
    store.dispatch('updateError', null);
    return;
  }
  const result = await validateOpenApiSpec(spec);
  if (revision === openApiValidationRevision && store.state.diagram.code === spec) store.dispatch('updateError', result.error);
}, 1000);

let swaggerReactMounted = false;
let openApiDocumentHydrated = false;
let isNewOpenApi = true;
let editorBaseline: OpenApiEditorBaseline | undefined;

function hadEditorChanges(): boolean {
  return editorBaseline !== undefined
    && hasOpenApiEditorChanges(editorBaseline, window.specContent, window.diagram);
}

/**
 * MCP promo over the OpenAPI editor (EditorMcpPromo), on the same store.
 * Mounted after the document is in the store, so the source it first sees is
 * the one the author starts from. A new spec's store code starts empty while
 * the editor shows OpenApiExample and then syncs it back, so both count as
 * the same untouched starting point.
 */
function mountEditorMcpPromo(diagramId: string | undefined) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  createApp(defineComponent({
    setup() {
      const code = computed(() => store.state.diagram.code || OpenApiExample);
      return () => h(EditorMcpPromo, {
        diagramType: 'OpenAPI',
        code: code.value,
        diagramId: diagramId ?? '',
        diagramTitle: store.state.diagram.title || '',
      });
    },
  })).use(store).mount(host);
}

function bootstrapSwaggerUi(mountEl: HTMLElement | null) {
  if (!mountEl) {
    console.error('OpenAPI editor: missing DOM mount element');
    return;
  }
  if (swaggerReactMounted) {
    return;
  }
  swaggerReactMounted = true;

  // SwaggerEditorBundle immediately queries the #swagger-editor element that
  // this shell creates, so the concurrent root must commit before bootstrap.
  flushSync(() => {
    createRoot(mountEl).render(
      React.createElement(SwaggerEditor, { saveAndExit: saveOpenApiAndExit, initial: editorBaseline, isNew: isNewOpenApi }),
    );
  });

  const editor = SwaggerEditorBundle({
    dom_id: '#swagger-editor',
    presets: [],
    plugins: [editorSourcePlugin],
  });

  // eslint-disable-next-line
  // @ts-ignore
  window.editor = editor;
}

async function saveOpenApiAndExit(review?: PublishReview) {
  // Start the publish-latency clock at the save-handler entry (≈ the Publish
  // click in react/Header.tsx). Stopped at the redirect below.
  markPublishClicked();
  const code = window.specContent;
  // Dashboard Edit: force an in-place update. saveToPlatform
  // only updates when (id && !isCopy); the dashboard space page false-positives
  // isCopy=true, which would otherwise fork a new doc ("editing made a new
  // diagram"). Pin the known id and clear isCopy — the same guard
  // buildAsyncApiSaveDiagram applies via pinToId for AsyncAPI dashboard edits.
  // Gated on dashboardEditDocLoaded so a failed load can't pin + overwrite.
  const diagram = buildOpenApiSaveDiagram({
    existing: window.diagram,
    spec: code,
    pinToId: isDashboardEdit && dashboardEditDocLoaded
      ? capturedOrigin.originalCustomContentId
      : undefined,
  });
  // @ts-ignore
  window.diagram = Object.assign(window.diagram || {}, diagram);

  // Record acceptance while the shared AI-title state still identifies this
  // as an unmodified generated suggestion. Mirrors the sequence/graph saves.
  notifyAiTitleSaved({
    title: window.diagram?.title,
    contentId: window.diagram?.id,
  });

  // Captured before save. If the returned id differs from sourceId, the save
  // forked a new custom content (cross-page-copy / same-page-duplicate path)
  // and the macro params must be rewritten via view.submit, else the page
  // still points at the source content while the new one sits orphaned.
  // The truthy-guard is load-failure protection (NULL_DIAGRAM fallback).
  // @ts-ignore
  const sourceId = window.diagram?.id ? String(window.diagram.id) : '';

  let id: string;
  try {
    // @ts-ignore
    id = await saveToPlatform(window.diagram, undefined, review);
  } catch (error) {
    // Figma 01.05: the saved document did not load; its warning is already on
    // screen. Release the Publish spinner and stop.
    if (error instanceof LoadFailedSaveError) {
      EventBus.$emit('save-error', error);
      return;
    }
    // The person cannot edit the page: nothing was written.
    if (isNoPageEditPermissionError(error)) {
      EventBus.$emit('save-error', error);
      showNoPageEditPermissionNotice();
      return;
    }
    console.error('saveOpenApiAndExit failed', error);
    // Release the Publish button — editor stays open for retry (react/Header.tsx).
    EventBus.$emit('save-error', error);
    trackEvent('save_failed', 'save_failed', 'error', {
      error_message: errorMessage(error),
      ...httpStatusProp(error),
      error_code: (error as any)?.code,
      error_shape: (error as any)?.errorShape,
    });
    // A create-time 404 is probed once (save_failed_diagnosed) so the toast can
    // name a missing space permission instead of inviting a retry that cannot
    // succeed — see model/saveFailureDiagnosis.ts.
    const message = await diagnoseSaveFailure(error, { surface: 'editor', macro_type: 'openapi' }, globals.apWrapper);
    toast({ message, duration: message === GENERIC_SAVE_FAILED_MESSAGE ? 5000 : 12000 });
    // Do NOT end journey, do NOT close — keep editor open so the user can retry.
    return;
  }
  // End journey on save
  if (getEditJourneyId()) {
    endEditJourney('saved');
  }

  // Capture derivation inputs now — window.diagram may move under the
  // deferred writeback below.
  const derivationInput = {
    sourceId,
    newId: id,
    originalCustomContentId: capturedOrigin.originalCustomContentId,
    // @ts-ignore
    docSource: window.diagram?.source,
    recoveredFromOrphan: capturedOrigin.recoveredFromOrphan,
  };

  /* eslint-disable no-undef */
  setTimeout(async () => {
    const [inserting, configuring] = await Promise.all([isInserting(), isConfiguring()]);
    const { attemptRepair, needsWriteback } = decideWriteback(
      deriveWritebackSignals({ ...derivationInput, inserting, configuring })
    );
    // Redirect starts now (view.submit / view.close below). Stop the clock.
    trackPublishCompleted({
      macro_type: 'openapi',
      operation_mode: inserting ? 'create' : 'edit',
      content_id: String(id),
      custom_content_id: String(id),
    });
    // Clear the local draft now: view.submit / view.close can destroy the
    // iframe before 'saved' below is emitted. See forgeIndex.ts.
    EventBus.$emit('publish-committing', id);
    try {
      if (needsWriteback && !isValidCustomContentId(id)) {
        // conf-app#320 defense-in-depth: never write a garbage customContentId
        // ("undefined"/"null"/non-numeric) into the macro config — that is the
        // exact state that permanently orphans a macro. saveToPlatform should
        // have thrown already; if we somehow got here, close without persisting
        // the bad id rather than stamping it.
        trackEvent('save_failed', 'writeback_skipped_invalid_id', 'error', {
          new_custom_content_id: String(id),
          macro_type: 'openapi',
        });
        await (await getView()).close();
      } else if (needsWriteback) {
        await (await getView()).submit({config: {
          customContentId: id,
          updatedAt: new Date().toISOString(),
          ...(originalConfigUuid && { uuid: originalConfigUuid }),
        }});
        if (attemptRepair && capturedOrigin.originalCustomContentId) {
          reportOrphanMacroRepaired(capturedOrigin.recoveryPageId, capturedOrigin.originalCustomContentId, id, 'openapi');
        }
      } else {
        // The payload tells a dashboard opener that this close followed a save.
        await (await getView()).close(savedClosePayload(id));
      }
      // Notify draft listeners (react/Header.tsx subscribes to 'saved')
      // only after the macro state is durable. If submit throws below, the
      // local draft survives as a retry anchor.
      EventBus.$emit('saved', id);
    } catch (error) {
      console.error('view.submit/close failed after openapi save', error);
      EventBus.$emit('publish-commit-failed', error);
      // Dialog didn't close — release the Publish button (react/Header.tsx).
      EventBus.$emit('save-error', error);
      trackEvent('save_failed', 'view_submit_failed', 'error', viewSubmitFailedProps({
        error,
        newCustomContentId: id,
        writebackRequired: Boolean(needsWriteback),
        macroType: 'openapi',
      }));
    }
  }, 500);
}

async function initializeMacro() {
  const context = await initForgeContext();

  originalConfigUuid = context.extension?.config?.uuid;

  // Start journey tracking
  const macroUuid =
    forgeGlobal.forgeContext?.localId
    || context.extension?.config?.uuid
    || uuidv4();
  const isDialog = !!context.extension?.modal;
  const isMacroConfig = !!context.extension?.macro?.isConfiguring || !!context.extension?.macro?.isInserting;
  
  if (isDialog || isMacroConfig) {
    // Check if journey was passed from parent (for modals opened from viewer)
    const modalContext = context.extension?.modal;
    if (isDialog && modalContext?.journey_id) {
      continueEditJourney(modalContext.journey_id, macroUuid, modalContext.journey_start_time);
    } else {
      const source = isMacroConfig ? 'macro' : 'dialog';
      startEditJourney(macroUuid, source);
    }
  }
  
  // Ensure session is initialized
  getOrCreateSession();
  // Read customContentId from extension.config (macro / page-editor context) AND
  // extension.modal (the dashboard's Edit / View flow).
  //
  // ZEN-1170 (2026-05-23) removed the modal fallback because, at that time,
  // OpenAPI had no dashboard — the only modal was the page-macro viewer, where
  // config.customContentId always resolved. The dual-format dashboard
  // reintroduces a dashboard Edit that opens THIS editor as a standalone modal
  // carrying the id via modal.customContentId, so the fallback is required
  // again. saveOpenApiAndExit pins the save for that path (see isDashboardEdit).
  // configContentId stays a RAW config read: isDashboardEdit means "no config,
  // came in through the modal", so it must not see any fallback. The pasted
  // deeplink is folded into customContentId only — a pasted OpenAPI macro is a
  // page macro, not a dashboard edit.
  const configContentId = context.extension?.config?.customContentId;
  const modalContentId = context.extension?.modal?.customContentId;
  const customContentId = resolveEffectiveCustomContentId(context);
  isNewOpenApi = !customContentId;
  // The journey started before this resolved, so tell it what kind of session
  // it is now that we know. Drives macro_authoring_ended's operation_mode.
  setEditJourneyMeta({
    macroType: 'openapi',
    operationMode: customContentId ? 'edit' : 'create',
  });
  isDashboardEdit = !configContentId && !!modalContentId;
  // Passed to openDocument() below as `pageId`; the resolved id/recovery
  // origin it feeds back is captured into `capturedOrigin`, not this const.
  const recoveryPageId = context.extension?.content?.id;
  if (isDashboardEdit) {
    // Volume signal for the dashboard-edit path. Was a regression detector when
    // the modal fallback was treated as a bug; now it measures the intended
    // dashboard route.
    trackAnalyticsEvent('swagger_editor_config_empty_with_modal', {
      feature_area: 'macro',
      surface: 'editor',
      macro_type: 'openapi',
      content_id: String(modalContentId),
    });
  }

  const mountEditorDocument = async (mountEl: HTMLElement | null) => {
    if (openApiDocumentHydrated) {
      return;
    }
    openApiDocumentHydrated = true;

    const outcome = await openDocument({
      policy: 'write',
      context,
      pageId: recoveryPageId,
      target: buildOpenApiEditorTarget(),
    });

    // Figma 01.05: a failed outcome (404, 403, 5xx or network) opens as "not
    // loaded" — warning shown, Publish off, saveToPlatform refuses.
    const doc: Diagram = openApiEditorDoc(outcome);
    capturedOrigin = outcome.kind === 'opened'
      ? {
          originalCustomContentId: outcome.document.origin.originalCustomContentId,
          recoveryPageId: outcome.document.origin.recoveryPageId,
          recoveredFromOrphan: outcome.document.origin.recoveredFromOrphan,
        }
      : { recoveredFromOrphan: false };

    // Record that a dashboard-edit target actually loaded with content, so
    // saveOpenApiAndExit only pins (forces an in-place update) for a real doc.
    if (isDashboardEdit && typeof doc?.code === 'string' && doc.code.trim().length > 0) {
      dashboardEditDocLoaded = true;
    }

    // Swagger renders OpenApiExample for a new macro. Mirror that visible spec
    // (and the OpenAPI type) into Vuex so SyntaxErrorBox/AIRepair does not read
    // an empty code value from the Unknown sentinel diagram.
    const editorDiagram = createOpenApiEditorState(doc, isNewOpenApi);
    // Store plain strings before Vuex, Swagger's spec listeners, and React's
    // title synchronization can mutate this same diagram object.
    editorBaseline = captureOpenApiEditorBaseline(editorDiagram);
    store.state.diagram = editorDiagram;

    // Header title edits and saveOpenApiAndExit both use window.diagram. New
    // macros must share this initialized object too, otherwise their title is
    // visible in React but absent from the custom-content save payload.
    window.diagram = editorDiagram;
    // Start the React header and draft saver with the actual document id and
    // baseline. Swagger's built-in sample is never a version of this document.
    bootstrapSwaggerUi(mountEl);

    // Telemetry: existing macro (customContentId set) loaded with an empty
    // spec. Wipe-precursor signal aligned with the cross-editor event in
    // forgeIndex.ts and graph_editor_init_empty in ForgeGraphEditor.vue.
    if (customContentId && !doc?.code) {
      trackAnalyticsEvent('editor_load_empty_active_field', {
        feature_area: 'macro',
        surface: 'editor',
        macro_type: 'openapi',
        content_id: customContentId,
      });
    }

    // eslint-disable-next-line
    // @ts-ignore
    window.updateSpec(editorDiagram.code);

    // Initialize spec listeners for validation and store sync
    window.specListeners = window.specListeners || [];
    let pastedInput: { text: string; before: string; at: number } | null = null;
    document.getElementById('swagger-editor')?.addEventListener('paste', (event) => {
      const paste = event as ClipboardEvent;
      if (!paste.clipboardData || !(event.target as HTMLElement)?.closest('.ace_editor')) return;
      pastedInput = { text: paste.clipboardData.getData('text/plain'), before: store.state.diagram.code || '', at: Date.now() };
    }, true);
    window.specListeners.push((spec: string) => {
      store.dispatch('updateCode2', spec);
      openApiValidationRevision++;
      store.dispatch('updateError', null);
      debouncedValidateOpenApi(spec, openApiValidationRevision);
      const paste = pastedInput;
      pastedInput = null;
      if (paste && Date.now() - paste.at < 1000 && paste.before !== spec) getRepairSession(store).recordPaste(paste.text);
    });
    store.dispatch('updateError', null);
    store.subscribe((mutation, state) => {
      if (mutation.type === 'updateCode2' && window.editor && window.specContent !== state.diagram.code) {
        window.updateSpec(state.diagram.code || '');
      }
    });

    // Render the syntax error box using Vue
    const syntaxErrorBoxContainer = document.getElementById('syntax-error-box');
    if (syntaxErrorBoxContainer) {
      syntaxErrorBoxContainer.style.fontSize = '14px'; // Set a consistent base font size
      createApp(SyntaxErrorBox, {
        onRequestAiChatRepair: () => {
          window.dispatchEvent(new CustomEvent('ai-chat-request-syntax-repair'));
        },
      }).use(store).mount(syntaxErrorBoxContainer);
    }

    if (!editorDiagram.loadError) mountEditorMcpPromo(isNewOpenApi ? undefined : customContentId);

    // Track begin event (create or edit)
    // conf-app: MacroUtil.isCreateNew() reads only extension.config.customContentId
    // (ApWrapper2.getMacroData), so an existing macro opened from the modal
    // surface reported as a CREATE. Measured 2026-08-06..09-04: 58 graph and 37
    // openapi "creates" ended in macro_save_succeeded, versus 1 for the DSL
    // editor, which has always used the fuller resolver below.
    markEditorAuthoringStarted();
    if (isNewOpenApi) {
      trackAnalyticsEvent('macro_create_started', {
        feature_area: 'macro',
        surface: 'editor',
        macro_type: 'openapi',
        entry_point: 'page_editor',
        ...getCreationFlowProps(),
      });
    } else {
      trackAnalyticsEvent('macro_edit_started', {
        feature_area: 'macro',
        surface: 'editor',
        macro_type: 'openapi',
        entry_point: 'macro_toolbar',
      });
    }
    // Close-without-save outcome (macro_create_cancelled / macro_edit_cancelled)
    // on the Atlassian modal X.
    registerEditorCloseTracking({
      getMacroType: () => 'openapi',
      operationMode: isNewOpenApi ? 'create' : 'edit',
      hadChanges: hadEditorChanges,
    });

    // Trigger initial validation after a short delay to ensure everything is set up
    setTimeout(() => {
      if (window.specContent) {
        debouncedValidateOpenApi(window.specContent, openApiValidationRevision);
      }
    }, 300); // Using 300ms to ensure everything is properly set up
  };

  const paywalled = await tryPageEditorPaywall({
    doc: NULL_DIAGRAM,
    content: SwaggerForgeEditorShell,
    contentProps: {
      onMountedBootstrap: async () => {
        await mountEditorDocument(document.getElementById('openapi-bootstrap-root'));
      },
    },
    macroKind: 'openapi',
    customContentId,
  });
  if (!paywalled) {
    await mountEditorDocument(document.getElementById('app'));
  }
}


// eslint-disable-next-line
// @ts-ignore
window.SwaggerEditorBundle = SwaggerEditorBundle;

void initializeMacro();
