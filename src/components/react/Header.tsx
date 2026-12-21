import React, { useEffect, useRef, useState } from "react";
import { OpenApiRepairSettings } from '@/features/autoRepair/OpenApiRepairSurfaces';
import { trackEvent } from "@/utils/window";
import { PublishButton } from "./PublishButton";
import { setupCloseGuard } from "@/utils/closeGuard";
import { makeDebouncedDraftSaver, loadDraft, clearDraft, primeCloudId, getCachedCloudId, getCachedSavedVersionUpdatedAt, saveDraftSync, isDraftNewerThanSaved, clearDraftSync, newDraftScope } from "@/utils/draftStore";
import EventBus from "@/EventBus";
import yaml from "js-yaml";
import { getView, openUrl } from "@/model/globals/forgeGlobal";
import { reloadViewer } from "@/utils/loadFailedRetry";
import { showLoadFailedNotice } from "@/utils/saveFailureNotice";
import { captureOpenApiEditorBaseline, getOpenApiTitleField, type OpenApiEditorBaseline } from '@/model/OpenApi/OpenApiEditorState';
import { OpenApiDocumentChanges } from '@/features/diffViewer/OpenApiDocumentChanges';
import type { PublishReview } from '@/utils/analytics/types';
import OpenApiTitleInput from '@/components/react/OpenApiTitleInput';
import store from '@/model/store2';
import { isAiChatEnabled } from '@/apis/aiTitleFeatureFlag';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';

// Docs link for the OpenAPI editor's Help button — mirrors the URL the Vue
// header uses (components/Header/Header.vue). Opened via openUrl() because a
// plain <a target="_blank"> is sandboxed/blocked inside the Forge Custom UI
// iframe; openUrl routes through @forge/bridge's router.open under Forge.
const HELP_URL =
  "https://zenuml.com/docs?utm_source=confluence-plugin&utm_medium=help-button&utm_campaign=confluence-plugin";

export interface OpenApiDocumentProps {
  saveAndExit: (review?: PublishReview) => void;
  initial?: OpenApiEditorBaseline;
  isNew?: boolean;
}
interface Props extends OpenApiDocumentProps {
  aiChatOpen?: boolean;
  onToggleAiChat?: VoidFunction;
}
const Component = ({
  saveAndExit,
  initial,
  isNew = !window.diagram?.id,
  aiChatOpen = false,
  onToggleAiChat,
}: Props) => {
  const [saved, setSaved] = useState(() => initial ?? (window.diagram
    ? captureOpenApiEditorBaseline(window.diagram)
    : { code: window.specContent ?? '', title: '' }));
  const [title, setTitle] = useState(saved.title);
  const [spec, setSpec] = useState(saved.code);
  const [draftReady, setDraftReady] = useState(false);
  const [restoreRevision, setRestoreRevision] = useState(0);
  const draftSaver = useRef<ReturnType<typeof makeDebouncedDraftSaver> | null>(null);
  const review = useRef<{ publishMetrics(): PublishReview | undefined } | null>(null);
  const submitted = useRef<OpenApiEditorBaseline | null>(null);
  const [parseError, setParseError] = useState<Error | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [aiChatEnabled, setAiChatEnabled] = useState(false);
  const original = useRef(saved);
  const onRestoreRef = useRef<((p: any) => void) | null>(null);
  const savingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aiChatWasVisibleRef = useRef(false);
  // Figma 01.05: the saved document did not load (forge-swagger-editor.ts
  // sets diagram.loadError). Publish is off and
  // no draft is written or offered. Draft checks read the store directly:
  // Swagger's spec listeners run inside updateSpec, before this watcher fires.
  const [loadFailed, setLoadFailed] = useState(false);
  const loadFailedNow = () => !!(store.state as any).diagram?.loadError;

  useEffect(() => store.watch(
    (state: any) => !!state.diagram?.loadError,
    (failed: boolean) => {
      if (!failed) return;
      setLoadFailed(true);
      showLoadFailedNotice({
        closeEditor: async () => (await getView()).close(),
        retry: reloadViewer,
      });
    },
    { immediate: true },
  ), []);

  useEffect(() => {
    let cancelled = false;
    isAiChatEnabled().then((enabled) => {
      if (!cancelled) setAiChatEnabled(enabled);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const aiChatVisible = aiChatEnabled && !!onToggleAiChat;
  useEffect(() => {
    if (aiChatVisible && !aiChatWasVisibleRef.current) {
      trackAnalyticsEvent("ai_chat_button_shown", {
        feature_area: "ai",
        surface: "editor",
        macro_type: "openapi",
      });
    }
    aiChatWasVisibleRef.current = aiChatVisible;
  }, [aiChatVisible]);

  // Show the spinner immediately on Publish — the async save chain
  // (saveToPlatform → view.submit) takes seconds with no other feedback, and
  // the button would otherwise stay clickable (double-fire). Cleared on the
  // `saved`/`save-error` events below.
  const handleSaveAndExit = () => {
    if (isSaving || loadFailedNow() || !title) return;
    submitted.current = { code: window.specContent ?? spec, title };
    setIsSaving(true);
    if (savingTimeoutRef.current) clearTimeout(savingTimeoutRef.current);
    // Safety net so an unexpected hang can't strand the spinner.
    savingTimeoutRef.current = setTimeout(() => setIsSaving(false), 20000);
    saveAndExit(review.current?.publishMetrics());
  };

  // Persist drafts (per keystroke + on close) so accidental Atlassian-X close
  // can be recovered on next open. See src/utils/closeGuard.ts for why we
  // dropped beforeunload. The opened version survives restoring a local draft.
  useEffect(() => {
    let cancelled = false;
    if (!window.specListeners) window.specListeners = [];

    // Set after primeCloudId: a new macro's scope needs the page from the
    // Forge context (newDraftScope).
    let scope = '';
    let saver: ReturnType<typeof makeDebouncedDraftSaver> | null = null;
    let saveOnChange: ((spec: string) => void) | null = null;

    let closeGuardOff: (() => void) | null = null;
    let onSaved: ((id: string) => void) | null = null;
    let onSaveError: (() => void) | null = null;
    let onPublishCommitting: (() => void) | null = null;
    let onPublishCommitFailed: (() => void) | null = null;
    // Set between Publish commit and its outcome; no writer may re-create the
    // draft while view.submit tears the iframe down.
    let publishCommitting = false;
    let hasLocalEdits = false;
    const isUnsavedSpec = (spec: string) =>
      !!window.diagram && !loadFailedNow()
      && !publishCommitting
      && (spec !== original.current.code || (window.diagram?.title ?? '') !== original.current.title);
    const currentSpec = () => window.specContent ?? window.diagram?.code ?? '';

    const resetSaving = () => {
      setIsSaving(false);
      if (savingTimeoutRef.current) {
        clearTimeout(savingTimeoutRef.current);
        savingTimeoutRef.current = null;
      }
    };

    (async () => {
      await primeCloudId();
      if (cancelled) return;
      const diagramId = (window as any).diagram?.id;
      scope = diagramId ? `edit:${diagramId}` : newDraftScope('openapi');
      saver = makeDebouncedDraftSaver(scope, 500);

      // Restore prompt if a newer draft is sitting in localStorage.
      const draft = await loadDraft(scope);
      if (cancelled) return;
      if (draft && !loadFailedNow()) {
        const baseline = original.current;
        const savedVersionUpdatedAt = getCachedSavedVersionUpdatedAt() ?? (window as any).diagram?.updatedAt;
        if (isDraftNewerThanSaved(draft, savedVersionUpdatedAt) && (draft.code !== baseline.code || (draft.title ?? baseline.title) !== baseline.title)) {
          EventBus.$emit('draft-available', { scope, draft });
        } else {
          await clearDraft(scope);
        }
      }
      if (cancelled) return;
      draftSaver.current = saver;
      setDraftReady(true);

      // Per-keystroke draft via Swagger's spec listener pipeline.
      saveOnChange = (spec: string) => {
        if (!isUnsavedSpec(spec)) {
          saver?.cancel();
          if (hasLocalEdits && !publishCommitting && !loadFailedNow()) {
            // Typing back to the original must not leave a stale restore offer.
            saver?.replaceAfterReview(null);
            hasLocalEdits = false;
          }
          return;
        }
        hasLocalEdits = true;
        saver?.save({ code: spec, title: window.diagram.title ?? '' });
      };
      window.specListeners!.push(saveOnChange);

      // view.onClose: synchronously flush the latest spec to localStorage.
      closeGuardOff = setupCloseGuard(() => {
        const current = currentSpec();
        if (!isUnsavedSpec(current)) return;
        const cloudId = getCachedCloudId();
        if (cloudId) {
          saveDraftSync(scope, cloudId, {
            code: current,
            title: (window as any).diagram?.title || '',
          });
        }
      });

      // Clear draft + release the Publish button after a successful publish.
      onSaved = () => {
        resetSaving();
        saver?.cancel();
        original.current = submitted.current ?? { code: currentSpec(), title: window.diagram?.title ?? '' };
        submitted.current = null;
        setSaved(original.current);
        publishCommitting = false;
        clearDraft(scope);
      };
      EventBus.$on('saved', onSaved);

      // Publish saved the content and is about to call view.submit / view.close,
      // which can destroy this iframe before 'saved' arrives: clear now.
      onPublishCommitting = () => {
        publishCommitting = true;
        saver?.cancel();
        clearDraftSync(scope);
      };
      EventBus.$on('publish-committing', onPublishCommitting);

      // view.submit / view.close threw after commit: write the draft back as
      // the retry anchor.
      onPublishCommitFailed = () => {
        if (!publishCommitting) return;
        publishCommitting = false;
        const current = currentSpec();
        const cloudId = getCachedCloudId();
        if (cloudId && isUnsavedSpec(current)) {
          saveDraftSync(scope, cloudId, { code: current, title: (window as any).diagram?.title || '' });
        }
      };
      EventBus.$on('publish-commit-failed', onPublishCommitFailed);

      // Release the Publish button when a save fails — the editor stays open
      // for retry (see forge-swagger-editor.ts), so the spinner must clear.
      onSaveError = () => {
        submitted.current = null;
        resetSaving();
      };
      EventBus.$on('save-error', onSaveError);

      // Restore handler: push the draft spec into Swagger UI.
      const onRestore = (payload: any) => {
        if (payload?.scope !== scope || !payload?.draft || loadFailedNow() || publishCommitting) return;
        try {
          if (payload.draft.title != null) setTitleWithSideEffect(payload.draft.title);
          window.editor.specActions.updateSpec(payload.draft.code);
          // Claim the restored copy for this session before enabling discard.
          saver?.flush();
        } catch {
          console.error('[draft-restore] OpenAPI restore failed');
        }
      };
      (onRestoreRef as any).current = onRestore;
      EventBus.$on('draft-restore', onRestore);
    })();

    return () => {
      cancelled = true;
      if (window.specListeners) {
        window.specListeners = window.specListeners.filter(l => l !== saveOnChange);
      }
      draftSaver.current = null;
      saver?.flush();
      closeGuardOff?.();
      if (savingTimeoutRef.current) clearTimeout(savingTimeoutRef.current);
      if (onSaved) EventBus.$off('saved', onSaved);
      if (onSaveError) EventBus.$off('save-error', onSaveError);
      if (onPublishCommitting) EventBus.$off('publish-committing', onPublishCommitting);
      if (onPublishCommitFailed) EventBus.$off('publish-commit-failed', onPublishCommitFailed);
      if (onRestoreRef.current) EventBus.$off('draft-restore', onRestoreRef.current);
    };
  }, []);

  const helpClick = () => {
    trackEvent("help", "click", "open-api");
    void openUrl(HELP_URL);
  };

  const setTitleWithSideEffect = (value: string) => {
    setTitle(value);
    store.dispatch('updateTitle', value);
    if (window.diagram) {
      window.diagram.title = value;
    }
  };

  const changeTitle = (value: string) => {
    setTitleWithSideEffect(value);
    if (window.diagram) {
      try {
        yaml.loadAll(window.specContent ?? spec, function (data) {
          if (!data) return;
          const doc: Record<string, any> = data as any;
          if (doc && doc.info) {
            doc.info.title = value;
            window.editor.specActions.updateSpec(yaml.dump(doc));
          }
        });
        setParseError(null);
      } catch (error) {
        setParseError(error instanceof Error ? error : new Error(String(error)));
        // Still update the title in the UI even if YAML parsing fails
      }
    }
  };

  useEffect(() => {
    const handleEditorChange = (spec: string) => {
      setSpec(spec);
      try {
        yaml.loadAll(spec, function (data) {
          const nextTitle = getOpenApiTitleField(data);
          if (nextTitle !== undefined) {
            setTitleWithSideEffect(nextTitle);
          }
        });
        setParseError(null);
      } catch (error) {
        setParseError(error instanceof Error ? error : new Error(String(error)));
        // Keep the existing title if parsing fails
      }
    };
    
    if (!window.specListeners) window.specListeners = [];
    if (window.diagram) handleEditorChange(original.current.code);
    window.specListeners.push(handleEditorChange);
    return () => {
      if (!window.specListeners) return
      window.specListeners = window.specListeners.filter(
        (listener: any) => listener !== handleEditorChange
      );
    };
  }, []);

  const restoreSaved = (patch: Partial<OpenApiEditorBaseline>, hasRemaining: boolean) => {
    const saver = draftSaver.current;
    const next = { code: patch.code ?? spec, title: patch.title ?? title };
    if (!saver || isNew || isSaving || loadFailedNow() || spec !== window.specContent ||
        !window.editor?.specActions?.updateSpec || !saver.replaceAfterReview(hasRemaining ? next : null)) return false;
    try {
      // Do not run changeTitle here: it serializes YAML and would rewrite JSON,
      // formatting and comments. The Swagger action also refreshes the preview.
      window.editor.specActions.updateSpec(next.code);
      setTitleWithSideEffect(next.title);
      saver.cancel();
      setRestoreRevision(value => value + 1);
      return true;
    } catch {
      saver.save({ code: spec, title });
      saver.flush();
      return false;
    }
  };

  return (
    <header className="toolbar header border-b border-gray-800 px-2 pt-1 flex items-center justify-between w-full">
      <div className="flex-1 min-w-0 max-w-2xl mr-2">
        <OpenApiTitleInput
          title={title}
          spec={spec}
          restoreRevision={restoreRevision}
          onTitleChange={changeTitle}
        />
        <OpenApiDocumentChanges
          current={{ code: spec, title }}
          saved={isNew || loadFailed ? null : saved}
          isNew={isNew && !loadFailed}
          saving={isSaving}
          publishDisabled={!title || loadFailed}
          draftReady={draftReady}
          restore={restoreSaved}
          onPublish={handleSaveAndExit}
          review={review}
        />
        {parseError && (
          <div className="text-red-500 text-xs pb-1">
            Note: YAML parsing error detected. Title changes may not be saved to the specification.
          </div>
        )}
      </div>
      <div className="flex items-center">
        {aiChatVisible && (
          <button
            type="button"
            className={`mx-1 flex items-center gap-1.5 rounded px-2 py-1 text-sm font-semibold transition-colors ${
              aiChatOpen
                ? "bg-violet-100 text-violet-800"
                : "bg-gray-100 text-gray-600 hover:bg-violet-50 hover:text-violet-700"
            }`}
            data-testid="react-ai-chat-toggle"
            onClick={onToggleAiChat}
          >
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m12 3-1.2 3.2L7.5 7.5l3.3 1.3L12 12l1.2-3.2 3.3-1.3-3.3-1.3L12 3Z" />
              <path d="m5 14-.8 2.2L2 17l2.2.8L5 20l.8-2.2L8 17l-2.2-.8L5 14Z" />
            </svg>
            <span>AI Chat</span>
          </button>
        )}
        <button
          type="button"
          className="help mx-1 ml-2 flex items-center bg-gray-100 px-2 py-1 text-gray-600 text-sm font-semibold rounded hover:bg-gray-200 cursor-pointer"
          onClick={helpClick}
        >
          <span>
            <svg
              className="w-4 h-4"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
              ></path>
            </svg>
          </span>
          <span>Help</span>
        </button>
        <OpenApiRepairSettings />
        <div className="inline-block ml-2">
          <PublishButton saveAndExit={handleSaveAndExit} disabled={!title || loadFailed} loading={isSaving} />
        </div>
      </div>
    </header>
  );
};

export default Component;
