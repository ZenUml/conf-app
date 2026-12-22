import { defineComponent, nextTick } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRepairSession } from "@/features/autoRepair/session";
import Workspace from "@/components/Workspace.vue";
import store from "@/model/store2";
import { DiagramType } from "@/model/Diagram/Diagram";
import { trackAnalyticsEvent } from "@/utils/analytics/trackAnalyticsEvent";

vi.mock("@/utils/analytics/trackAnalyticsEvent", () => ({
  trackAnalyticsEvent: vi.fn(),
}));

const HeaderStub = defineComponent({
  name: "HeaderStub",
  props: { aiChatOpen: Boolean },
  emits: ["toggle-ai-chat"],
  template: `<button type="button" data-testid="header-ai-chat-toggle" @click="$emit('toggle-ai-chat')">Toggle AI Chat</button>`,
});

const AIChatPanelStub = defineComponent({
  name: "AIChatPanelStub",
  props: {
    open: Boolean,
    codeVisible: Boolean,
    diagramType: String,
    currentCode: String,
    diagramlyDiagramId: String,
    syntaxRepairRequestId: Number,
    syntaxError: String,
  },
  emits: ["apply-code", "diagramly-diagram-bound", "toggle-code", "close"],
  template: `
    <aside data-testid="ai-chat-panel-stub">
      <span data-testid="chat-code">{{ currentCode }}</span>
      <span data-testid="chat-diagram-id">{{ diagramlyDiagramId }}</span>
      <span data-testid="chat-repair-request-id">{{ syntaxRepairRequestId }}</span>
      <span data-testid="chat-syntax-error">{{ syntaxError }}</span>
      <button data-testid="chat-apply" @click="$emit('apply-code', 'openapi: 3.0.0\\ninfo:\\n  title: AI updated')" />
      <button data-testid="chat-bind" @click="$emit('diagramly-diagram-bound', 'diagramly-1')" />
      <button data-testid="chat-toggle-code" @click="$emit('toggle-code')" />
      <button data-testid="chat-close" @click="$emit('close')" />
    </aside>
  `,
});

const SyntaxErrorBoxStub = defineComponent({
  name: "SyntaxErrorBoxStub",
  emits: ["request-ai-chat-repair"],
  template: `<button data-testid="syntax-error-repair" @click="$emit('request-ai-chat-repair')">Repair</button>`,
});

const initialCode = "openapi: 3.0.0\ninfo:\n  title: Original";

describe("OpenApiWorkspace AI Chat integration", () => {
  let wrapper: ReturnType<typeof mountWorkspace>;

  function mountWorkspace() {
    return mount(Workspace, {
      props: {
        openApi: { initial: { code: initialCode, title: "Original" }, isNew: false, saveAndExit: vi.fn() },
      },
      slots: { default: '<div id="swagger-editor" />' },
      global: {
        plugins: [store],
        stubs: {
          Header: HeaderStub,
          Editor: { template: '<div data-testid="editor-stub" />' },
          DiagramPortal: true,
          SyntaxErrorBox: SyntaxErrorBoxStub,
          ForeignDialectHint: true,
          AIChatPanel: AIChatPanelStub,
        },
      },
    });
  }

  const previous = { diagram: store.state.diagram, error: store.state.error };

  beforeEach(() => {
    store.state.diagram = { ...previous.diagram };
    vi.mocked(trackAnalyticsEvent).mockClear();
    store.commit("updateDiagramType", DiagramType.OpenApi);
    store.commit("updateCode2", initialCode);
    store.commit("updateMetadata", { keep: "existing", aiChat: { keepNested: "existing" } });
    store.commit("updateError", null);
    wrapper = mountWorkspace();
  });

  afterEach(() => {
    wrapper?.unmount();
    Object.assign(store.state, previous);
  });

  async function openChat() {
    await wrapper.get('[data-testid="header-ai-chat-toggle"]').trigger("click");
  }

  it("collapses just the source pane and restores the same editor and error bar", async () => {
    const toggle = wrapper.get('[data-testid="code-panel-toggle"]');
    const workspace = wrapper.get(".swagger-editor-workspace");
    const swagger = wrapper.get("#swagger-editor").element;
    const errorBar = wrapper.get("#syntax-error-box").element;
    store.commit("updateError", "Invalid YAML");
    expect(toggle.attributes("aria-label")).toBe("Hide code panel");
    expect(toggle.attributes("aria-expanded")).toBe("true");
    await toggle.trigger("click");
    expect(workspace.classes()).toContain("code-editor-hidden");
    expect(toggle.attributes("aria-label")).toBe("Show code panel");
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(wrapper.get("#syntax-error-box").element).toBe(errorBar);
    expect(wrapper.get("#swagger-editor").element).toBe(swagger);
    expect(store.state.error).toBe("Invalid YAML");
    await wrapper.get('[data-testid="code-panel-toggle"]').trigger("click");
    expect(wrapper.get("#swagger-editor").element).toBe(swagger);
    expect(toggle.attributes("aria-expanded")).toBe("true");
    expect(store.state.diagram.code).toContain("Original");
    expect(vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === "editor_code_panel_toggled").map(([, props]) => props))
      .toEqual(["hidden", "shown"].map(interaction_state => ({ feature_area: "macro", surface: "editor", macro_type: "openapi", code_panel_trigger: "panel_button", interaction_state })));
  });

  it("leaves the Swagger panes uncovered when a repair candidate arrives", async () => {
    const workspace = wrapper.get(".swagger-editor-workspace");
    const swagger = wrapper.get("#swagger-editor").element;
    const before = workspace.element.innerHTML;
    const session = getRepairSession(store);
    try {
      session.state.candidate = "openapi: 3.0.0\ninfo:\n  title: Fixed";
      session.state.phase = "ready";
      await nextTick();
      expect(wrapper.get("#swagger-editor").element).toBe(swagger);
      expect(workspace.element.innerHTML).toBe(before);
      expect(store.state.diagram.code).toContain("Original");
    } finally { session.dispose(); }
  });

  it("keeps the normal editor's collapsed state independent of the chat toggle", async () => {
    await wrapper.get('[data-testid="code-panel-toggle"]').trigger("click");
    await openChat();
    expect(wrapper.find('[data-testid="code-panel-toggle"]').exists()).toBe(false);
    await wrapper.get('[data-testid="chat-toggle-code"]').trigger("click");
    await wrapper.get('[data-testid="chat-close"]').trigger("click");
    expect(wrapper.get('[data-testid="code-panel-toggle"]').attributes("aria-expanded")).toBe("false");
    expect(vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === "editor_code_panel_toggled")).toHaveLength(1);
  });

  it("mounts Chat while retaining Swagger state and supports code visibility", async () => {
    await openChat();
    expect(wrapper.find('[data-testid="ai-chat-panel-stub"]').exists()).toBe(true);
    expect(wrapper.getComponent(AIChatPanelStub).props("diagramType")).toBe("openapi");
    expect(wrapper.get('[data-testid="chat-code"]').text()).toContain("Original");
    expect(wrapper.get(".swagger-editor-workspace").classes()).toContain("code-editor-hidden");
    await wrapper.get('[data-testid="chat-toggle-code"]').trigger("click");
    expect(wrapper.get(".swagger-editor-workspace").classes()).not.toContain("code-editor-hidden");
    expect(wrapper.find("#swagger-editor").exists()).toBe(true);
    expect(trackAnalyticsEvent).toHaveBeenCalledWith("ai_chat_opened", expect.objectContaining({ entry_point: "ai_prompt", macro_type: "openapi" }));
  });

  it("captures document hydration that happens before the first store mutation", async () => {
    store.state.diagram = {
      ...store.state.diagram,
      code: "openapi: 3.0.0\ninfo:\n  title: Hydrated",
      metadata: { aiChat: { diagramlyDiagramId: "hydrated-diagram" } },
    };
    await openChat();
    expect(wrapper.get('[data-testid="chat-code"]').text()).toContain("Hydrated");
    expect(wrapper.get('[data-testid="chat-diagram-id"]').text()).toBe("hydrated-diagram");
  });

  it("applies AI code through the store and merges Diagramly metadata", async () => {
    await openChat();
    await wrapper.get('[data-testid="chat-apply"]').trigger("click");
    await wrapper.get('[data-testid="chat-bind"]').trigger("click");
    expect(store.state.diagram.code).toContain("AI updated");
    expect(wrapper.get('[data-testid="chat-code"]').text()).toContain("AI updated");
    expect(store.state.diagram.metadata).toEqual({ keep: "existing", aiChat: { keepNested: "existing", diagramlyDiagramId: "diagramly-1" } });
    expect(wrapper.get('[data-testid="chat-diagram-id"]').text()).toBe("diagramly-1");
  });

  it("restores the Swagger workspace when Chat closes", async () => {
    await openChat();
    await wrapper.get('[data-testid="chat-close"]').trigger("click");
    expect(wrapper.find('[data-testid="ai-chat-panel-stub"]').exists()).toBe(false);
    expect(wrapper.get(".swagger-editor-workspace").classes()).not.toContain("code-editor-hidden");
    expect(trackAnalyticsEvent).toHaveBeenCalledWith("ai_chat_closed", expect.objectContaining({ macro_type: "openapi", close_reason: "user_closed", session_duration_ms: expect.any(Number) }));
  });

  it("closes the overlay from the responsive workspace backdrop", async () => {
    await openChat();
    await wrapper.get('[data-testid="ai-chat-backdrop"]').trigger("click");
    expect(wrapper.find('[data-testid="ai-chat-panel-stub"]').exists()).toBe(false);
    expect(wrapper.get(".swagger-editor-workspace").classes()).not.toContain("code-editor-hidden");
  });

  it("opens AI Chat and starts syntax repair from the Vue repair action", async () => {
    store.commit("updateError", "OpenAPI syntax error at line 3");
    await wrapper.get('[data-testid="syntax-error-repair"]').trigger("click");
    expect(wrapper.find('[data-testid="ai-chat-panel-stub"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="chat-repair-request-id"]').text()).toBe("1");
    expect(wrapper.get('[data-testid="chat-syntax-error"]').text()).toBe("OpenAPI syntax error at line 3");
    expect(wrapper.get(".swagger-editor-workspace").classes()).toContain("code-editor-hidden");
    expect(trackAnalyticsEvent).toHaveBeenCalledWith("ai_chat_opened", expect.objectContaining({ entry_point: "ai_repair", macro_type: "openapi" }));
  });
});
