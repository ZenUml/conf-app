/**
 * Mechanical naming rules R1–R6 of docs/analytics/property-naming.md, checked
 * against the declarations in src/utils/analytics/types.ts and the property
 * sites the registry scan finds. Pure: the spec feeds it real sources and
 * in-memory fixtures alike.
 */
import ts from "typescript";
import type { PropertyUse } from "./scan";

export const NAMING_BASELINE_FILE = "src/utils/analytics/propertyNamingBaseline.json";
export const NAMING_RULE = "tests/unit/analyticsPropertyNaming.spec.ts";
export const NAMING_DOC = "docs/analytics/property-naming.md";

export type RuleId = "R1" | "R2" | "R3" | "R4" | "R5" | "R6";

export interface DeclaredMember {
  name: string;
  /** The declared type as written, e.g. `boolean`, `'true' | 'false'`. */
  type: string;
}

export interface Violation {
  rule: RuleId;
  name: string;
  /** R6 only: the file that sends the deprecated name. */
  file?: string;
  message: string;
}

export interface NamingBaseline {
  /** Permanent exceptions, by rule. Each needs a reason. */
  exceptions: Array<{ rule: RuleId; name: string; reason: string }>;
  /** Violations that existed when the rules were added. May only shrink. */
  baseline: Array<{ rule: RuleId; name: string; files?: string[]; reason: string; /** YYYY-MM-DD; after this day the entry fails. */ expires?: string }>;
}

/**
 * Names replaced by a canonical name (rule N5, docs/analytics/property-naming.md).
 * New code may not send them.
 */
export const DEPRECATED_NAMES: Record<string, string> = {
  diagram_type: "macro_type",
  diagram_kind: "macro_type",
  uuid: "legacy_uuid (storage uuid) or macro_uuid (current macro)",
  error: "error_message",
  detail: "error_message, or reason_detail beside a `reason`",
  probe_error: "probe_error_message",
  input_len: "input_source_length",
  output_len: "output_source_length",
  code_length: "source_length",
  initial_code_length: "initial_source_length",
  current_code_length: "current_source_length",
  time_spent: "<subject>_duration_ms",
  time_to_decision: "<subject>_duration_ms",
  elapsed_time_ms: "<subject>_duration_ms",
  recovered_from_status: "fallback_from_status",
  recovered_id: "recovered_custom_content_id",
  selected_document: "selected_custom_content_id",
  trigger_source: "trigger or action_type",
};

const SNAKE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
const BOOLEAN_PREFIX = /^(is|has|had)_/;
const NUMBER_SUFFIX = /_(ms|s|count|bytes|length|total)$/;
/** Duration words as whole `_`-separated words, so `waitlist_joined` does not match. */
const DURATION_WORD = /(^|_)(duration|elapsed|latency|wait)(_|$)|(^|_)time_(spent|to)(_|$)/;
/** A bucket or reason names a category, not a measured duration. */
const NOT_A_DURATION = /_(bucket|reason)$/;
const UNIT_SUFFIX = /_(ms|s|days)$/;
const STRING_BOOLEAN = /(['"])(true|false)\1/;

/** Top-level members of the `AnalyticsProperties` type, with their declared type text. */
export function declaredMembers(typesSource: string): DeclaredMember[] {
  const sf = ts.createSourceFile("types.ts", typesSource, ts.ScriptTarget.Latest, true);
  const out: DeclaredMember[] = [];
  const topLevel = (t: ts.TypeNode) => {
    if (ts.isTypeLiteralNode(t)) {
      for (const m of t.members) {
        if (!ts.isPropertySignature(m) || !m.name) continue;
        const name = ts.isIdentifier(m.name) || ts.isStringLiteral(m.name) ? m.name.text : undefined;
        if (name) out.push({ name, type: m.type ? m.type.getText(sf).replace(/\s+/g, " ") : "any" });
      }
    } else if (ts.isIntersectionTypeNode(t) || ts.isUnionTypeNode(t)) {
      t.types.forEach(topLevel);
    } else if (ts.isParenthesizedTypeNode(t)) {
      topLevel(t.type);
    }
  };
  sf.forEachChild((n) => {
    if (ts.isTypeAliasDeclaration(n) && n.name.text === "AnalyticsProperties") topLevel(n.type);
  });
  if (out.length === 0) throw new Error("AnalyticsProperties type literal not found");
  return out;
}

function typeParts(type: string): string[] {
  return type.split("|").map((p) => p.trim()).filter((p) => p !== "null" && p !== "undefined");
}

function isBooleanType(type: string): boolean {
  const parts = typeParts(type);
  return parts.length > 0 && parts.every((p) => p === "boolean" || p === "true" || p === "false");
}

function isNumberType(type: string): boolean {
  const parts = typeParts(type);
  return parts.length > 0 && parts.every((p) => p === "number" || /^-?\d+(\.\d+)?$/.test(p));
}

/** R1–R5 on declarations, R6 on property sites. */
export function namingViolations(members: DeclaredMember[], uses: PropertyUse[]): Violation[] {
  const out: Violation[] = [];
  for (const { name, type } of members) {
    if (name.startsWith("$")) continue;
    if (!SNAKE.test(name)) {
      out.push({ rule: "R1", name, message: `\`${name}\` is not snake_case (N1).` });
    }
    if (BOOLEAN_PREFIX.test(name) && !isBooleanType(type)) {
      out.push({ rule: "R2", name, message: `\`${name}\` starts with is_/has_/had_ but is declared \`${type}\`; declare it boolean and send true/false (N2).` });
    }
    if (NUMBER_SUFFIX.test(name) && !BOOLEAN_PREFIX.test(name) && !isNumberType(type)) {
      out.push({ rule: "R3", name, message: `\`${name}\` has a unit or count suffix but is declared \`${type}\`; declare it number (N4, N7).` });
    }
    if (DURATION_WORD.test(name) && !NOT_A_DURATION.test(name) && !UNIT_SUFFIX.test(name)) {
      out.push({ rule: "R4", name, message: `\`${name}\` is a duration without a unit suffix; end it in _ms, _s or _days (N4).` });
    }
    if (STRING_BOOLEAN.test(type)) {
      out.push({ rule: "R5", name, message: `\`${name}\` is declared with the string literal 'true'/'false' (\`${type}\`); send a real boolean, or an enum with other values (N2, N3).` });
    }
  }
  const filesByName = new Map<string, Set<string>>();
  for (const u of uses) {
    if (!(u.name in DEPRECATED_NAMES)) continue;
    if (!filesByName.has(u.name)) filesByName.set(u.name, new Set());
    filesByName.get(u.name)!.add(u.file);
  }
  for (const [name, files] of filesByName) {
    for (const file of files) {
      out.push({ rule: "R6", name, file, message: `\`${name}\` is a deprecated name sent from ${file}; send \`${DEPRECATED_NAMES[name]}\` instead (N5).` });
    }
  }
  return out;
}

/** Number of allowances in the baseline: one per name, or per name and file for R6. */
export function baselineSize(b: NamingBaseline): number {
  return b.baseline.reduce((n, e) => n + (e.rule === "R6" ? (e.files ?? []).length : 1), 0);
}

/** Violations not allowed by an exception or the baseline, plus stale baseline entries. */
export function checkNaming(violations: Violation[], b: NamingBaseline, limit: number, today: string = new Date().toISOString().slice(0, 10)): string[] {
  const errors: string[] = [];
  for (const e of b.baseline) {
    if (e.expires && today > e.expires) {
      errors.push(`Baseline ${e.rule} \`${e.name}\` expired on ${e.expires}: stop sending it (see ${NAMING_DOC}, G3 for diagram_type / diagram_kind), then remove the entry and lower the limit in ${NAMING_RULE}.`);
    }
  }
  const excepted = (v: Violation) => b.exceptions.some((e) => e.rule === v.rule && e.name === v.name);
  const baselined = (v: Violation) =>
    b.baseline.some((e) => e.rule === v.rule && e.name === v.name && (v.rule !== "R6" || (e.files ?? []).includes(v.file!)));
  for (const v of violations) {
    if (excepted(v) || baselined(v)) continue;
    errors.push(`${v.rule}: ${v.message} See ${NAMING_DOC}; do not add it to ${NAMING_BASELINE_FILE}.`);
  }
  for (const e of b.baseline) {
    const files = e.rule === "R6" ? e.files ?? [] : [undefined];
    for (const file of files) {
      const still = violations.some((v) => v.rule === e.rule && v.name === e.name && v.file === file);
      if (!still) errors.push(`Baseline ${e.rule} \`${e.name}\`${file ? ` in ${file}` : ""} no longer occurs; remove it from ${NAMING_BASELINE_FILE} and lower the limit in ${NAMING_RULE}.`);
    }
  }
  for (const e of b.exceptions) {
    if (!violations.some((v) => v.rule === e.rule && v.name === e.name)) {
      errors.push(`Exception ${e.rule} \`${e.name}\` no longer occurs; remove it from ${NAMING_BASELINE_FILE}.`);
    }
  }
  const size = baselineSize(b);
  if (size > limit) errors.push(`${NAMING_BASELINE_FILE} has ${size} allowances; the limit is ${limit}. The baseline may only shrink.`);
  if (size < limit) errors.push(`${NAMING_BASELINE_FILE} shrank to ${size}; lower the limit in ${NAMING_RULE} from ${limit} to ${size}.`);
  return errors;
}
