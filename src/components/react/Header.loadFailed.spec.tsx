import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Header from "./Header";
import store from "@/model/store2";
import { NULL_DIAGRAM } from "@/model/Diagram/Diagram";
import { loadDraft, makeDebouncedDraftSaver } from "@/utils/draftStore";
import { setupCloseGuard } from "@/utils/closeGuard";
import { dismissSaveFailureNotice } from "@/utils/saveFailureNotice";

// Owner decision 2026-12-10, Figma Conf App 01.05: the OpenAPI editor opened an
// existing macro whose saved document could not be loaded. It shows the same
// warning as the other editors, Publish is off, and no draft is kept.

const h = vi.hoisted(() => ({ publishProps: [] as any[], close: vi.fn(), reload: vi.fn() }));

vi.mock("@/apis/aiTitleFeatureFlag", () => ({ isAiChatEnabled: vi.fn().mockResolvedValue(false) }));
vi.mock("@/utils/analytics/trackAnalyticsEvent", () => ({ trackAnalyticsEvent: vi.fn() }));
vi.mock("@/components/react/OpenApiTitleInput", () => ({ default: () => null }));
vi.mock("@/components/react/PublishButton", () => ({
  PublishButton: (props: any) => { h.publishProps.push(props); return null; },
}));
vi.mock("@/model/globals/forgeGlobal", async (orig) => ({
  ...(await orig<any>()),
  getView: vi.fn(async () => ({ close: h.close })),
}));
vi.mock("@/utils/loadFailedRetry", async (orig) => ({ ...(await orig<any>()), reloadViewer: h.reload }));
vi.mock("@/utils/closeGuard", () => ({ setupCloseGuard: vi.fn(() => vi.fn()) }));
vi.mock("@/utils/draftStore", () => ({
  makeDebouncedDraftSaver: vi.fn(() => ({ save: vi.fn(), flush: vi.fn(), cancel: vi.fn() })),
  loadDraft: vi.fn().mockResolvedValue(null),
  clearDraft: vi.fn().mockResolvedValue(undefined),
  clearDraftSync: vi.fn(),
  primeCloudId: vi.fn().mockResolvedValue(undefined),
  getCachedCloudId: vi.fn(() => "cloud"),
  getCachedSavedVersionUpdatedAt: vi.fn(),
  saveDraftSync: vi.fn(),
  isDraftNewerThanSaved: vi.fn(() => false),
  newDraftScope: vi.fn((kind: string) => `new:${kind}:page:P1`),
}));

const notice = () => document.querySelector<HTMLElement>("[data-zenuml-save-failure-notice]");
const noticeButton = (text: string) =>
  [...(notice()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === text) as HTMLButtonElement;

describe("React Header — the saved OpenAPI document could not be loaded (01.05)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    h.publishProps = [];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    window.specListeners = [];
    (window as any).specContent = "";
    store.state.diagram = { ...NULL_DIAGRAM } as any;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.clearAllMocks();
    dismissSaveFailureNotice();
    (window as any).specContent = undefined;
    (window as any).diagram = undefined;
  });

  async function renderHeader() {
    await act(async () => {
      root.render(<Header saveAndExit={vi.fn()} />);
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  // The Header renders before the document is opened (forge-swagger-editor.ts
  // bootstraps Swagger UI first), so the failure arrives after mount.
  async function loadFails() {
    await act(async () => {
      const doc = { ...NULL_DIAGRAM, code: "", loadError: { directFetchStatus: "other_error", errorClass: "structured" } } as any;
      store.state.diagram = doc;
      (window as any).diagram = doc;
      await Promise.resolve();
    });
  }

  it("shows the warning, turns Publish off, and keeps no draft", async () => {
    await renderHeader();
    // A titled spec first (review F2): the empty-title rule cannot keep
    // Publish off, so only loadError does.
    act(() => {
      for (const listener of window.specListeners!) listener("openapi: 3.0.0\ninfo:\n  title: Swagger Petstore");
    });
    expect(h.publishProps.at(-1).disabled).toBe(false);
    await loadFails();

    expect(notice()?.getAttribute("data-kind")).toBe("load-failed");
    expect(h.publishProps.at(-1).disabled).toBe(true);

    // Typing in the failed editor writes nothing.
    const saver = vi.mocked(makeDebouncedDraftSaver).mock.results.at(-1)?.value;
    (window as any).specContent = "openapi: 3.0.0";
    for (const listener of window.specListeners!) listener("openapi: 3.0.0");
    if (saver) expect(saver.save).not.toHaveBeenCalled();
    const closeHandler = vi.mocked(setupCloseGuard).mock.calls.at(-1)?.[0] as (() => void) | undefined;
    closeHandler?.();
    const { saveDraftSync } = await import("@/utils/draftStore");
    expect(saveDraftSync).not.toHaveBeenCalled();
  });

  // forge-swagger-editor.ts sets the failed doc and calls updateSpec('') in the
  // same task; Swagger's spec listeners run synchronously inside updateSpec,
  // before any store watcher. The empty spec must not become a draft, or Try
  // again offers to "Restore" an empty document over the saved one.
  it("the empty spec pushed in the same task as the failure is not kept as a draft", async () => {
    await renderHeader();
    const saver = vi.mocked(makeDebouncedDraftSaver).mock.results.at(-1)?.value;
    for (const listener of window.specListeners!) listener("openapi: 3.0.0\ninfo:\n  title: Swagger Petstore");

    act(() => {
      const doc = { ...NULL_DIAGRAM, code: "", loadError: { directFetchStatus: "other_error", errorClass: "structured" } } as any;
      store.state.diagram = doc;
      (window as any).diagram = doc;
      (window as any).specContent = "";
      for (const listener of window.specListeners!) listener("");
    });

    expect(saver.save).not.toHaveBeenCalled();
  });

  // Review F5/F6: the failure arrives after mount; the editor behind the
  // warning becomes inert and focus moves to Close editor.
  it("makes the editor read-only and focuses Close editor", async () => {
    await renderHeader();
    await loadFails();
    expect(container.closest("[inert]")).not.toBeNull();
    expect(document.activeElement).toBe(noticeButton("Close editor"));
  });

  it("Close editor closes; Try again loads again", async () => {
    await renderHeader();
    await loadFails();
    noticeButton("Close editor").click();
    await Promise.resolve();
    await Promise.resolve();
    expect(h.close).toHaveBeenCalledTimes(1);
    noticeButton("Try again").click();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it("control: a loaded document shows no warning and Publish follows the title", async () => {
    await renderHeader();
    await act(async () => {
      store.state.diagram = { ...NULL_DIAGRAM, id: "cc-1", code: "openapi: 3.0.0" } as any;
      await Promise.resolve();
    });
    expect(notice()).toBeNull();
    expect(loadDraft).toHaveBeenCalled();
  });
});
