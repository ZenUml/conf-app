import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  _resetClarityTagsForTests,
  bindClarityTags,
  clarityContextTags,
  clarityMode,
  contextMacroType,
  setClarityTag,
} from "./clarityTags";

beforeEach(() => _resetClarityTagsForTests());

const macro = (moduleKey: string, macro: Record<string, unknown> = {}) => ({
  moduleKey,
  extension: { type: "macro", macro },
});
const modal = (moduleKey: string, macroMode: string, diagramType?: string) => ({
  moduleKey,
  extension: { modal: { macroMode, diagramType } },
});

describe("clarityMode", () => {
  it.each([
    [macro("zenuml-sequence-macro-lite"), "viewer"],
    [macro("gpt-diagram-macro"), "viewer"],
    [macro("zenuml-graph-macro", { isConfiguring: true }), "editor"],
    [modal("zenuml-sequence-macro-lite", "editor", "sequence"), "editor"],
    [modal("zenuml-openapi-macro-lite", "fullscreen", "openapi"), "fullscreen"],
    [modal("zenuml-byline-diagrams", "viewer", "sequence"), "viewer"],
    [modal("zenuml-sequence-macro-lite", "feedback"), "dialog"],
    [modal("zenuml-page-banner", "title-draft"), "dialog"],
    [modal("zenuml-dashboard-page", "lite-welcome"), "welcome"],
    [modal("zenuml-byline-diagrams", "placement-picker"), "dialog"],
    [{ moduleKey: "zenuml-dashboard-page" }, "dashboard"],
    [{ moduleKey: "zenuml-asyncapi-dashboard-page" }, "space_dashboard"],
    [{ moduleKey: "zenuml-plan-usage-page" }, "plan_usage"],
    [{ moduleKey: "zenuml-get-started-settings" }, "settings"],
    [{ moduleKey: "diagramly-admin-create-demo-page" }, "settings"],
    [{ moduleKey: "zenuml-page-banner" }, "banner"],
    [{ moduleKey: "zenuml-unplaced-banner" }, "banner"],
    [{ moduleKey: "zenuml-homepage-feed" }, "homepage_feed"],
    [{ moduleKey: "zenuml-byline-aiaide" }, "byline"],
    [{ moduleKey: "zenuml-byline-diagrams" }, "byline"],
    [{ moduleKey: "zenuml-byline-newuser" }, "byline"],
    [{ moduleKey: "zenuml-content-graph", extension: { type: "confluence:customContent" } }, "content_page"],
    [{ moduleKey: "something-new" }, "unknown"],
    [undefined, "unknown"],
  ])("%j -> %s", (context, expected) => {
    expect(clarityMode(context)).toBe(expected);
  });
});

describe("contextMacroType", () => {
  it.each([
    [macro("zenuml-graph-macro-lite"), "graph"],
    [macro("zenuml-openapi-macro"), "openapi"],
    [macro("zenuml-asyncapi-macro"), "asyncapi"],
    [macro("zenuml-asyncapi-embed-macro"), "asyncapi"],
    [macro("zenuml-asyncapi-embed-macro", { isConfiguring: true }), "embed"],
    [macro("zenuml-embed-macro-lite", { isConfiguring: true }), "embed"],
    [modal("zenuml-embed-macro-lite", "editor"), "embed"],
    [modal("zenuml-byline-diagrams", "fullscreen", "graph"), "graph"],
    [modal("zenuml-asyncapi-dashboard-page", "editor", "asyncapi"), "asyncapi"],
    [modal("zenuml-sequence-macro-lite", "feedback"), "none"],
    [modal("zenuml-dashboard-page", "lite-welcome"), "none"],
    [{ moduleKey: "zenuml-dashboard-page" }, "none"],
    [{ moduleKey: "zenuml-page-banner" }, "none"],
    [undefined, "none"],
    // Only the render knows these: the text-DSL family and an embed viewer.
    [macro("zenuml-sequence-macro-lite"), undefined],
    [macro("gpt-diagram-macro", { isConfiguring: true }), undefined],
    [macro("zenuml-embed-macro-lite"), undefined],
    [modal("zenuml-byline-diagrams", "fullscreen", "sequence"), undefined],
    [modal("zenuml-sequence-macro-lite", "fullscreen", "mermaid"), undefined],
    [modal("zenuml-embed-macro-lite", "fullscreen", "embed"), undefined],
  ])("%j -> %s", (context, expected) => {
    expect(contextMacroType(context)).toBe(expected);
  });
});

describe("clarityContextTags", () => {
  it("omits an empty client domain, an unknown release and a pending macro type", () => {
    expect(
      clarityContextTags(macro("zenuml-sequence-macro-lite"), { productType: "lite", clientDomain: "" }),
    ).toEqual({ product_type: "lite", mode: "viewer" });
  });
});

describe("setClarityTag", () => {
  it("queues until Clarity is bound, then sends each key once with its first value", () => {
    const set = vi.fn();
    setClarityTag("macro_type", "plantuml");
    setClarityTag("macro_type", "sequence");
    setClarityTag("mode", "");
    expect(set).not.toHaveBeenCalled();
    bindClarityTags(set);
    expect(set.mock.calls).toEqual([["macro_type", "plantuml"]]);
    setClarityTag("macro_type", "mermaid");
    setClarityTag("product_type", "diagramly");
    expect(set.mock.calls).toEqual([
      ["macro_type", "plantuml"],
      ["product_type", "diagramly"],
    ]);
  });

  it("swallows a Clarity error", () => {
    bindClarityTags(() => {
      throw new Error("boom");
    });
    expect(() => setClarityTag("mode", "editor")).not.toThrow();
  });
});
