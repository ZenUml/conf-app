import React, { useEffect, useRef, useState } from "react";
import Header from "@/components/react/Header";
import { OpenApiRepairSuggestion } from '@/features/autoRepair/OpenApiRepairSurfaces';
import AIChatPanel from "@/components/react/AIChatPanel";
import { trackAnalyticsEvent } from "@/utils/analytics/trackAnalyticsEvent";
import store from "@/model/store2";
import "@/assets/code-panel-toggle.css";

interface Props {
  saveAndExit: VoidFunction;
}
const Component = ({ saveAndExit }: Props) => {
  const [showAIChat, setShowAIChat] = useState(false);
  const [codePanelOpen, setCodePanelOpen] = useState(true);
  const [chatCodeOpen, setChatCodeOpen] = useState(false);
  const showCodeEditor = showAIChat ? chatCodeOpen : codePanelOpen;
  const codePanelLabel = codePanelOpen ? "Hide code panel" : "Show code panel";
  const [syntaxError, setSyntaxError] = useState(() => store.state.error?.toString() || "");
  const [currentCode, setCurrentCode] = useState(() => store.state.diagram.code || "");
  const [diagramlyDiagramId, setDiagramlyDiagramId] = useState(
    () => (store.state.diagram.metadata as any)?.aiChat?.diagramlyDiagramId || "",
  );
  const [syntaxRepairRequestId, setSyntaxRepairRequestId] = useState(0);
  const aiChatOpenedAtRef = useRef(0);

  useEffect(() => store.subscribe((mutation, state) => {
    if (mutation.type === "updateError") {
      setSyntaxError(state.error?.toString() || "");
    }
    // OpenAPI hydrates store.state.diagram before the first updateCode2
    // mutation. Reading code and metadata on every mutation captures both that
    // initial hydration and later AI Chat updates.
    setCurrentCode(state.diagram.code || "");
    setDiagramlyDiagramId(
      (state.diagram.metadata as any)?.aiChat?.diagramlyDiagramId || "",
    );
  }), []);

  const bindDiagramlyDiagram = async (diagramId: string) => {
    await store.dispatch("updateMetadata", {
      ...(store.state.diagram.metadata || {}),
      aiChat: {
        ...((store.state.diagram.metadata as any)?.aiChat || {}),
        diagramlyDiagramId: diagramId,
      },
    });
  };

  const toggleCodePanel = () => {
    setCodePanelOpen(!codePanelOpen);
    trackAnalyticsEvent("editor_code_panel_toggled", {
      feature_area: "macro",
      surface: "editor",
      macro_type: "openapi",
      code_panel_trigger: "panel_button",
      interaction_state: codePanelOpen ? "hidden" : "shown",
    });
  };

  const toggleAIChat = () => {
    setChatCodeOpen(false);
    setShowAIChat((current) => {
      const next = !current;
      const sessionDurationMs = aiChatOpenedAtRef.current
        ? Math.max(0, Date.now() - aiChatOpenedAtRef.current)
        : 0;
      if (next) aiChatOpenedAtRef.current = Date.now();
      trackAnalyticsEvent(next ? "ai_chat_opened" : "ai_chat_closed", {
        feature_area: "ai",
        surface: "editor",
        macro_type: "openapi",
        ...(next ? { entry_point: "ai_prompt" as const } : {}),
        ...(!next
          ? { session_duration_ms: sessionDurationMs, close_reason: "user_closed" as const }
          : {}),
      });
      if (!next) aiChatOpenedAtRef.current = 0;
      return next;
    });
  };

  const closeAIChat = () => {
    if (!showAIChat) return;
    setShowAIChat(false);
    trackAnalyticsEvent("ai_chat_closed", {
      feature_area: "ai",
      surface: "editor",
      macro_type: "openapi",
      session_duration_ms: aiChatOpenedAtRef.current
        ? Math.max(0, Date.now() - aiChatOpenedAtRef.current)
        : 0,
      close_reason: "user_closed",
    });
    aiChatOpenedAtRef.current = 0;
  };

  useEffect(() => {
    const requestSyntaxRepair = () => {
      setShowAIChat((current) => {
        if (!current) {
          aiChatOpenedAtRef.current = Date.now();
          trackAnalyticsEvent("ai_chat_opened", {
            feature_area: "ai",
            surface: "editor",
            macro_type: "openapi",
            entry_point: "ai_repair",
          });
        }
        return true;
      });
      setChatCodeOpen(false);
      setSyntaxRepairRequestId((current) => current + 1);
    };

    window.addEventListener("ai-chat-request-syntax-repair", requestSyntaxRepair);
    return () => {
      window.removeEventListener("ai-chat-request-syntax-repair", requestSyntaxRepair);
    };
  }, []);

  return (
    <div style={{ position: 'relative', height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <div style={{ flexShrink: 0 }}>
        <Header
          saveAndExit={saveAndExit}
          aiChatOpen={showAIChat}
          onToggleAiChat={toggleAIChat}
        />
      </div>
      <div
        className={`swagger-editor-workspace${showCodeEditor ? "" : " code-editor-hidden"}`}
      >
        {showAIChat && (
          <div className="ai-chat-panel-container">
            <AIChatPanel
              open={showAIChat}
              codeVisible={showCodeEditor}
              diagramType="openapi"
              syntaxError={syntaxError}
              syntaxRepairRequestId={syntaxRepairRequestId}
              currentCode={currentCode}
              diagramTitle={store.state.diagram.title || ""}
              diagramlyDiagramId={diagramlyDiagramId}
              onClose={closeAIChat}
              onToggleCode={() => setChatCodeOpen((current) => !current)}
              onApplyCode={(code) => store.dispatch("updateCode2", code)}
              onDiagramlyDiagramBound={bindDiagramlyDiagram}
            />
          </div>
        )}
        {showAIChat && (
          <button
            type="button"
            className="ai-chat-workspace-backdrop"
            aria-label="Close AI chat"
            data-testid="react-ai-chat-backdrop"
            onClick={closeAIChat}
          />
        )}
        <div
          id="swagger-editor"
          style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'auto' }}
        />
        {!showAIChat && <OpenApiRepairSuggestion />}
        {!showAIChat && (
          <button
            type="button"
            className="code-panel-toggle"
            data-testid="code-panel-toggle"
            aria-label={codePanelLabel}
            aria-expanded={codePanelOpen}
            aria-controls="editor-wrapper"
            title={codePanelLabel}
            onClick={toggleCodePanel}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path transform={codePanelOpen ? undefined : "rotate(180 12 12)"}
                d="m18.75 4.5-7.5 7.5 7.5 7.5m-6-15L5.25 12l7.5 7.5" />
            </svg>
          </button>
        )}
      </div>
      <div id="syntax-error-box" style={{
        display: showAIChat ? 'none' : 'block',
        position: 'sticky',
        bottom: 0,
        left: 0,
        right: 0,
        zIndex: 1000,
        backgroundColor: 'white',
        flexShrink: 0
      }}></div>
    </div>
  );
};

export default Component;
