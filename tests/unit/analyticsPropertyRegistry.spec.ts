import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readSources, registeredNames, scanSources, type SourceFile } from "./analytics-property-registry/scan";
import {
  BASELINE_FILE,
  checkRegistry,
  TYPES_FILE,
  type Baseline,
  type BaselineLimits,
} from "./analytics-property-registry/check";

/**
 * Every Mixpanel property name the code sends is registered in
 * src/utils/analytics/types.ts (AnalyticsProperties).
 *
 * The repo-wide typecheck does not gate CI, and backend events are typed
 * `Record<string, MixpanelPropertyValue>`, so the type alone does not hold
 * this. The scan parses src/ and functions/ (no type checker) and finds every
 * property site: tracking calls and their wrappers, values typed
 * AnalyticsProperties, and backend `{ event, properties }` payloads.
 *
 * When it fails for your change, register the name: add
 * `my_property?: <type>;` to AnalyticsProperties with a comment saying what it
 * carries. Do not add it to the baseline; the baseline is the set of names sent
 * before this check (2026-12-04) and may only shrink.
 *
 * Allowed without registration:
 * - names starting with `$` (Mixpanel's own properties);
 * - `token`, `time`, `distinct_id` in the two transport files that build the
 *   Mixpanel import payload (check.ts TRANSPORT_FILES).
 * Computed keys and expressions the scan cannot follow fail unless baselined.
 */

/** Pinned sizes of the baseline. Lower them when you shrink it; never raise them. */
const BASELINE_LIMITS: BaselineLimits = { propertyFiles: 112, dynamic: 6, unresolved: 4 };

const ROOT = path.resolve(__dirname, "../..");

function loadBaseline(): Baseline {
  const p = path.join(ROOT, BASELINE_FILE);
  if (!fs.existsSync(p)) return { properties: {}, dynamic: [], unresolved: [] };
  const raw = JSON.parse(fs.readFileSync(p, "utf8"));
  return { properties: raw.properties ?? {}, dynamic: raw.dynamic ?? [], unresolved: raw.unresolved ?? [] };
}

describe("Mixpanel properties are registered in types.ts", () => {
  it("every property sent from src/ and functions/ is registered, an exception, or baselined", () => {
    const registered = registeredNames(fs.readFileSync(path.join(ROOT, TYPES_FILE), "utf8"));
    const scan = scanSources(readSources(ROOT, ["src", "functions"]));
    // Sanity: the scan still sees the tracking pipeline.
    expect(scan.uses.length).toBeGreaterThan(1500);
    const errors = checkRegistry(scan, registered, loadBaseline(), BASELINE_LIMITS);
    expect(errors, errors.join("\n")).toEqual([]);
  }, 60_000); // parses ~1,000 files: about 3 s locally

  it("baseline entries carry a reason", () => {
    const b = loadBaseline();
    const missing = [
      ...Object.entries(b.properties).filter(([, e]) => !e.reason?.trim()).map(([n]) => n),
      ...b.dynamic.filter((e) => !e.reason?.trim()).map((e) => e.key),
      ...b.unresolved.filter((e) => !e.reason?.trim()).map((e) => e.expression),
    ];
    expect(missing).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Fixtures: one per property-site shape, so a hole in the scan fails here.

const TYPES = `export type AnalyticsProperties = {
  feature_area: string;
  surface: string;
  registered_prop?: string;
  nested?: { inner_only?: string };
};`;
const registered = registeredNames(TYPES);
const EMPTY: Baseline = { properties: {}, dynamic: [], unresolved: [] };
const NO_LIMITS: BaselineLimits = { propertyFiles: 0, dynamic: 0, unresolved: 0 };

function errorsFor(files: SourceFile[], baseline = EMPTY, limits = NO_LIMITS): string[] {
  return checkRegistry(scanSources(files), registered, baseline, limits);
}

const frontend = (body: string): SourceFile => ({
  file: "src/feature.ts",
  text: `import { trackAnalyticsEvent } from "@/utils/analytics/trackAnalyticsEvent";\n${body}`,
});

describe("scan fixtures", () => {
  it("registeredNames takes top-level members only", () => {
    expect(registered.has("registered_prop")).toBe(true);
    expect(registered.has("inner_only")).toBe(false);
  });

  it("typed frontend call: an unregistered property fails, naming the property, file and fix", () => {
    const errors = errorsFor([
      frontend(`trackAnalyticsEvent("x", { feature_area: "macro", surface: "viewer", brand_new_prop: 1 });`),
    ]);
    expect(errors).toEqual([
      "Mixpanel property `brand_new_prop` (src/feature.ts:2 via trackAnalyticsEvent()) is not registered in " +
        "src/utils/analytics/types.ts. Add `brand_new_prop?: <type>;` to AnalyticsProperties with a comment saying what it carries.",
    ]);
  });

  it("typed frontend call: passes once the property is registered", () => {
    expect(
      errorsFor([frontend(`trackAnalyticsEvent("x", { feature_area: "macro", surface: "viewer", registered_prop: "a" });`)]),
    ).toEqual([]);
  });

  it("follows spreads, conditionals, same-file consts and `x.key = v`", () => {
    const errors = errorsFor([
      frontend(`
const base = { feature_area: "macro", surface: "viewer" };
const extra = { from_const: 1 };
extra.from_assignment = 2;
trackAnalyticsEvent("x", { ...base, ...extra, ...(ok && { from_and: 1 }), ...(c ? { from_then: 1 } : { from_else: 1 }) });`),
    ]);
    expect(errors.map((e) => e.match(/`(\w+)`/)?.[1])).toEqual([
      "from_const",
      "from_assignment",
      "from_and",
      "from_then",
      "from_else",
    ]);
  });

  it("legacy trackEvent: the fourth argument carries properties", () => {
    const errors = errorsFor([
      { file: "src/legacy.ts", text: `import { trackEvent } from "@/utils/window";\ntrackEvent("label", "action", "category", { legacy_prop: 1 });` },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("`legacy_prop` (src/legacy.ts:2 via trackEvent())");
  });

  it("backend mixpanelTrack: a flat payload; `event` is the event name, not a property", () => {
    const errors = errorsFor([
      {
        file: "functions/api/thing.ts",
        text: `await mixpanelTrack({ event: "thing_done", feature_area: "x", surface: "backend", backend_prop: 1 }, token, env);`,
      },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("`backend_prop` (functions/api/thing.ts:1 via mixpanelTrack())");
  });

  it("backend service event: the `properties` of an `{ event, properties }` literal", () => {
    const errors = errorsFor([
      {
        file: "functions/service/thing.ts",
        text: `const events = [{ event: "thing_counted", distinctId, insertId, time, properties: { feature_area: "x", service_prop: 2 } }];`,
      },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("`service_prop` (functions/service/thing.ts:1 via { event, properties })");
  });

  it("an imported wrapper is a tracking call at the parameter it forwards", () => {
    const errors = errorsFor([
      {
        file: "src/tracking/upgrade.ts",
        text: `import { trackAnalyticsEvent } from "@/utils/analytics/trackAnalyticsEvent";
export function trackUpgrade(name: string, props: Record<string, unknown>) {
  trackAnalyticsEvent(name as never, { feature_area: "paywall", surface: "viewer", ...props } as never);
}`,
      },
      { file: "src/components/Banner.ts", text: `import { trackUpgrade } from "../tracking/upgrade";\ntrackUpgrade("shown", { wrapper_prop: true });` },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("`wrapper_prop` (src/components/Banner.ts:2 via trackUpgrade())");
  });

  it("a this.method() props helper is followed to its return value", () => {
    const errors = errorsFor([
      frontend(`export default { methods: {
  helperProps(extra) { return { feature_area: "macro", surface: "viewer", helper_prop: 1, ...extra }; },
  shown() { trackAnalyticsEvent("x", this.helperProps({ call_prop: 2 })); },
} };`),
    ]);
    expect(errors.map((e) => e.match(/`(\w+)`/)?.[1])).toEqual(["helper_prop", "call_prop"]);
  });

  it("a local function shadows an entry point of the same name", () => {
    const errors = errorsFor([
      {
        file: "functions/agent-link/thing.ts",
        text: `async function handle() {
  const trackEvent = (props: Record<string, unknown>) => mixpanelTrack({ event: "e", ...props } as never, t, env);
  trackEvent({ shadowed_prop: 1 });
}`,
      },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("`shadowed_prop` (functions/agent-link/thing.ts:3 via trackEvent())");
  });

  it("a plain call resolves to its import even when the file has a same-named method", () => {
    const errors = errorsFor([
      frontend(`export default { methods: {
  trackAnalyticsEvent(x) { return x; },
  go() { trackAnalyticsEvent("x", { feature_area: "a", surface: "b", import_prop: 1 }); },
} };`),
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("`import_prop`");
  });

  it("an injected tracker that matches no single wrapper has its object arguments checked; without one it is reported", () => {
    const errors = errorsFor([
      { file: "src/injected.ts", text: `export function run(deps) {\n  deps.track("x", { injected_prop: 1 });\n  deps.track(event);\n}` },
      // Two wrappers named `track` with different property positions: `deps.track` is ambiguous.
      { file: "src/wiring.ts", text: `export const deps = { track: (name, props) => trackAnalyticsEvent(name, props) };` },
      { file: "functions/wiring.ts", text: `export const deps = { track: (payload) => mixpanelTrack(payload, token, env) };` },
    ]);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain("`injected_prop` (src/injected.ts:2 via track() (unresolved callee; object arguments checked))");
    expect(errors[1]).toContain("`deps.track(...): call not resolved to a tracking function` (src/injected.ts:3)");
  });

  it("a member typed AnalyticsProperties is checked where the object is built", () => {
    const errors = errorsFor([
      { file: "src/adapter.ts", text: `export interface EditHandle { props: AnalyticsProperties; other: string }` },
      {
        file: "src/flow.ts",
        text: `import type { EditHandle } from "./adapter";
const props = { feature_area: "a", surface: "b", member_prop: 1 };
const handle: EditHandle = { props, other: "not a property" };
trackAnalyticsEvent("x", { ...handle.props });`,
      },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("`member_prop` (src/flow.ts:2 via AnalyticsProperties member)");
  });

  it("values typed AnalyticsProperties are property sites", () => {
    const errors = errorsFor([
      {
        file: "src/typed.ts",
        text: `const p: AnalyticsProperties = { feature_area: "a", surface: "b", typed_var: 1 };
const q = { typed_satisfies: 1 } satisfies Partial<AnalyticsProperties>;
function props(): AnalyticsProperties { return { feature_area: "a", surface: "b", typed_return: 1 }; }
const container: { props: AnalyticsProperties; not_a_prop: 1 } = { props: p, not_a_prop: 1 };`,
      },
    ]);
    expect(errors.map((e) => e.match(/`(\w+)`/)?.[1])).toEqual(["typed_var", "typed_satisfies", "typed_return"]);
  });

  it("exceptions: `$` names anywhere; Mixpanel envelope fields only in the transport files", () => {
    expect(
      errorsFor([
        { file: "src/a.ts", text: `trackAnalyticsEvent("x", { feature_area: "a", surface: "b", $insert_id: "1" });` },
        { file: "functions/service/mixpanelService.ts", text: `const e = { event: "x", properties: { token, time: 1, distinct_id: d } };` },
      ]),
    ).toEqual([]);
    const errors = errorsFor([{ file: "src/a.ts", text: `trackAnalyticsEvent("x", { feature_area: "a", surface: "b", time: 1 });` }]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("envelope field");
  });

  it("computed keys and unfollowable expressions fail", () => {
    const errors = errorsFor([
      frontend(`trackAnalyticsEvent("x", { [name]: 1, ["literal_key"]: 2 });\ntrackAnalyticsEvent("y", buildProps());`),
    ]);
    expect(errors).toHaveLength(3);
    expect(errors[0]).toContain("`literal_key`");
    expect(errors[1]).toContain("Computed Mixpanel property key `[name]`");
    expect(errors[2]).toContain("properties from `buildProps()`");
  });

  it("baseline: allows a name only in its listed files, flags stale entries, and may not grow", () => {
    const files = [frontend(`trackAnalyticsEvent("x", { feature_area: "a", surface: "b", old_prop: 1 });`)];
    const baseline: Baseline = {
      properties: { old_prop: { files: ["src/feature.ts"], reason: "sent before the check" } },
      dynamic: [],
      unresolved: [],
    };
    const one = { propertyFiles: 1, dynamic: 0, unresolved: 0 };
    expect(errorsFor(files, baseline, one)).toEqual([]);

    const moved = [{ ...files[0], file: "src/other.ts" }];
    const movedErrors = errorsFor(moved, baseline, one);
    expect(movedErrors[0]).toContain("the baseline allows it only in src/feature.ts, not in a new file");
    expect(movedErrors[1]).toContain("Baseline entry `old_prop` in src/feature.ts is no longer sent from that file");

    expect(errorsFor(files, baseline, NO_LIMITS)).toEqual([
      `${BASELINE_FILE} grew: propertyFiles has 1 entries, limit 0. Register new properties in ${TYPES_FILE} instead of adding them to the baseline.`,
    ]);
    expect(errorsFor(files, baseline, { ...one, propertyFiles: 2 })[0]).toContain("lower BASELINE_LIMITS.propertyFiles");
  });
});
