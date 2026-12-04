import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readSources, scanSources, type PropertyUse } from "./analytics-property-registry/scan";
import {
  checkNaming,
  declaredMembers,
  namingViolations,
  NAMING_BASELINE_FILE,
  type NamingBaseline,
} from "./analytics-property-registry/naming";

/**
 * Mixpanel property names follow docs/analytics/property-naming.md
 * (decided 2026-12-05 by the Conf App business unit). Rules checked here:
 *
 * - R1 names are snake_case;
 * - R2 an is_/has_/had_ name is declared boolean;
 * - R3 a name ending in _ms/_s/_count/_bytes/_length/_total is declared number;
 * - R4 a duration name ends in a unit (_ms/_s/_days);
 * - R5 no declared type contains the string literal 'true' or 'false';
 * - R6 deprecated names (DEPRECATED_NAMES in naming.ts) are not sent.
 *
 * R1–R5 read the declarations in src/utils/analytics/types.ts (the registry
 * spec already requires every sent name to be declared there). R6 reads the
 * property sites the registry scan finds.
 *
 * When this fails for your change, fix the name or type. Do not add to the
 * baseline: it holds the violations left when the rules were added and may only
 * shrink. Exceptions are decisions recorded in the naming doc.
 */

/** Pinned size of the baseline (allowances). Lower it when you shrink the baseline; never raise it. */
const NAMING_BASELINE_LIMIT = 3;

const ROOT = path.resolve(__dirname, "../..");

function loadBaseline(): NamingBaseline {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, NAMING_BASELINE_FILE), "utf8"));
  return { exceptions: raw.exceptions ?? [], baseline: raw.baseline ?? [] };
}

describe("Mixpanel property names follow docs/analytics/property-naming.md", () => {
  it("types.ts declarations and sent names pass R1–R6, apart from the baseline and exceptions", () => {
    const members = declaredMembers(fs.readFileSync(path.join(ROOT, "src/utils/analytics/types.ts"), "utf8"));
    expect(members.length).toBeGreaterThan(500);
    const scan = scanSources(readSources(ROOT, ["src", "functions"]));
    const errors = checkNaming(namingViolations(members, scan.uses), loadBaseline(), NAMING_BASELINE_LIMIT);
    expect(errors, errors.join("\n")).toEqual([]);
  }, 60_000);

  it("the G3 dual-write entries carry the 2027-01-05 deadline", () => {
    const g3 = loadBaseline().baseline.filter((e) => e.name === "diagram_type" || e.name === "diagram_kind");
    expect(g3.map((e) => e.expires)).toEqual(g3.map(() => "2027-01-05"));
  });

  it("every baseline entry and exception carries a reason", () => {
    const b = loadBaseline();
    const missing = [...b.exceptions, ...b.baseline].filter((e) => !e.reason?.trim()).map((e) => `${e.rule} ${e.name}`);
    expect(missing).toEqual([]);
  });
});

describe("naming rule fixtures", () => {
  const types = (body: string) => `export type AnalyticsProperties = {\n${body}\n};`;
  const use = (name: string, file = "src/a.ts"): PropertyUse => ({ name, file, line: 1 });
  const rulesOf = (body: string, uses: PropertyUse[] = []) =>
    namingViolations(declaredMembers(types(body)), uses).map((v) => `${v.rule}:${v.name}`);

  it("R1 flags camelCase and leaves $ names alone", () => {
    expect(rulesOf("pagesTotal?: number;\n$insert_id?: string;\nok_name?: string;")).toEqual(["R1:pagesTotal"]);
  });

  it("R2 needs is_/has_/had_ names declared boolean", () => {
    expect(rulesOf("is_copy?: 'true' | 'false';")).toContain("R2:is_copy");
    expect(rulesOf("is_copy?: boolean;\nhas_x?: true;\nhad_y?: boolean | null;")).toEqual([]);
  });

  it("R3 needs unit and count suffixes declared number", () => {
    expect(rulesOf("open_duration_ms?: string;")).toEqual(["R3:open_duration_ms"]);
    expect(rulesOf("source_length?: number;\npage_total?: number | null;\nhas_audience_count?: boolean;")).toEqual([]);
  });

  it("R4 needs a unit on duration names", () => {
    expect(rulesOf("time_spent?: number;\ntime_to_decision?: number;")).toEqual(["R4:time_spent", "R4:time_to_decision"]);
    expect(rulesOf("modal_open_duration_ms?: number;\nduration_days?: number;")).toEqual([]);
    expect(rulesOf("render_wait?: number;\nelapsed?: number;")).toEqual(["R4:render_wait", "R4:elapsed"]);
  });

  it("R4 matches whole words only and skips buckets and reasons", () => {
    expect(
      rulesOf("waitlist_joined?: boolean;\nduration_bucket?: 'short' | 'long';\nrender_wait_reason?: string;\nawaiting_approval?: boolean;"),
    ).toEqual([]);
  });

  it("R5 flags a 'true'/'false' string literal in the declared type", () => {
    expect(rulesOf("writeback_required?: 'true' | 'false';")).toEqual(["R5:writeback_required"]);
    expect(rulesOf("outcome?: 'ok' | 'failed';")).toEqual([]);
  });

  it("R6 flags a deprecated name at each file that sends it", () => {
    expect(rulesOf("x?: string;", [use("diagram_type", "src/a.ts"), use("diagram_type", "src/b.ts"), use("macro_type")])).toEqual([
      "R6:diagram_type",
      "R6:diagram_type",
    ]);
  });

  it("baseline: allows listed violations, flags new and stale ones, and may not grow or silently shrink", () => {
    const v = namingViolations(declaredMembers(types("recoverable?: 'true' | 'probe_failed';")), [use("diagram_kind", "src/o.ts")]);
    const base: NamingBaseline = {
      exceptions: [{ rule: "R5", name: "recoverable", reason: "enum" }],
      baseline: [{ rule: "R6", name: "diagram_kind", files: ["src/o.ts"], reason: "dual-write" }],
    };
    expect(checkNaming(v, base, 1)).toEqual([]);
    expect(checkNaming(v, base, 2).join("\n")).toMatch(/lower the limit/);
    expect(checkNaming(v, { ...base, baseline: [] }, 0).join("\n")).toMatch(/R6: `diagram_kind`/);
    const expiring: NamingBaseline = { ...base, baseline: [{ ...base.baseline[0], expires: "2027-01-05" }] };
    expect(checkNaming(v, expiring, 1, "2027-01-05")).toEqual([]);
    expect(checkNaming(v, expiring, 1, "2027-01-06").join("\n")).toMatch(/expired on 2027-01-05/);
    const stale = checkNaming([], base, 1).join("\n");
    expect(stale).toMatch(/Baseline R6 `diagram_kind` in src\/o.ts no longer occurs/);
    expect(stale).toMatch(/Exception R5 `recoverable` no longer occurs/);
  });
});
