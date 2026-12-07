// The update_diagram pre-forward guardrail (charter §4-C). Composed from the
// isomorphic `parseDsl` module; called by mcpTools.ts's dispatch path BEFORE
// anything is forwarded to the macro, so a bad edit never round-trips and
// nothing is persisted.
//
// Three responsibilities (run in this order — see the C2-before-C0 comment
// inline below for why):
//   1. Data-loss hard reject (C2) — reject a catastrophically shorter
//      replacement (truncation) relative to the CURRENT diagram content,
//      unless the agent sends `confirmLargeRemoval`. Pure length comparison;
//      runs for EVERY diagramType, dialect-known or not.
//   2. Parse-before-submit (C0) — reject DSL that doesn't parse in the real
//      dialect parser, with structured line/col errors. Dialect-scoped
//      (zenuml/mermaid/plantuml only — everything else passes through
//      unvalidated).
//   3. Semantic diff (info, NOT a blocker) — attach before/after
//      participant+message counts on success so the agent can spot unintended
//      drift (rendered:true != correct).
//
// WHERE "CURRENT content" COMES FROM (the design choice the charter asked to
// make + document): the relay is stateless per HTTP request, so this module is
// handed a `DiagramSnapshot` — the last-known {diagramType, dsl} the
// AgentLinkSession Durable Object cached from the agent's own read_diagram (and
// refreshed after each applied update_diagram). mcp.ts already round-trips
// `GET /session` to the DO to authenticate EVERY request; the snapshot rides
// back on that same response, so the gate stays synchronous and adds zero extra
// network hops (charter option (c), "compare vs the input the agent read via
// read_diagram, session-cached", realised via DO storage so it also survives a
// hibernation wake). Tradeoff: if the agent calls update_diagram WITHOUT ever
// reading the diagram, there's no baseline — the diagramType is unknown (parse
// pass-through) and the data-loss check is skipped. That's an accepted, honest
// gap (the tool description nudges the agent to read first); the alternative
// (force a macro round-trip just to fetch current content) would defeat C0's
// "gate before forwarding" purpose.

import { computeStats, normalizeDialect, parseDsl } from './parseDsl';
import type { DslError } from './parseDsl';
import { keptPct } from './guardTelemetry';
import { MERMAID_VERSION, type MermaidParseHintId } from './mermaidParseErrors';

/**
 * Reject any replacement whose non-whitespace length drops below this
 * fraction of the current's. Corpus-validated 2026-07-10 (Track E1 sweep,
 * evidence/E1-dataloss-sweep.md): swept 0.40-0.95 against the labeled corpus
 * (10 data-loss rows, 91 legitimately-scored rows) — 0.80 gives 100% recall
 * (5/5) on the confirmed true truncations reachable by a length check, 0%
 * false positives (0/77) on legitimately-scored in-scope rows, and sits in
 * the middle of a 0%-FP plateau (0.75-0.85 all identical), leaving margin on
 * both sides. Corpus-labeled data-loss rows topped out around ratio ~0.75, so
 * 0.80 also clears the observed true-truncation ceiling. Was 0.4 (untuned
 * placeholder) before this sweep.
 */
export const DATA_LOSS_MIN_RATIO = 0.8;
/**
 * ...but only when the replacement drops at least this many non-whitespace
 * characters. Below it, a big proportional shrink is a small absolute loss and
 * plausibly a deliberate simplification (removing styling, comments or a
 * branch from a small diagram), so we don't fire. Set 2026-12-05 from the
 * headless refusals of 2026-11-23..12-05 (Mixpanel agent_link_mcp_tool_called,
 * guardrail_reason data_loss, 24 update_diagram refusals): every refusal that
 * kept under 70% removed at least 981 characters, while the four smallest
 * refusals (73-80% kept on 384-991 character diagrams) removed 68-216. 300 sits
 * three times under the first group and above the second. It replaced a
 * 120-character floor on the CURRENT size, which it implies: removing 300
 * needs a current of more than 300.
 */
export const DATA_LOSS_MIN_REMOVED_NONWS = 300;

/** What the data-loss check says about one replacement. */
export interface DataLossVerdict {
  /** True when the replacement would be refused as a truncation (before any confirmation). */
  suspected: boolean;
  currentNonWs: number;
  newNonWs: number;
  keptPct: number | undefined;
}

export function nonWhitespaceLength(s: string): number {
  return s.replace(/\s+/g, '').length;
}

/**
 * The length test shared by update_diagram and update_page: a replacement is a
 * suspected truncation when it keeps under DATA_LOSS_MIN_RATIO of the current
 * non-whitespace length AND removes at least DATA_LOSS_MIN_REMOVED_NONWS.
 */
export function checkDataLoss(current: string, next: string): DataLossVerdict {
  const currentNonWs = nonWhitespaceLength(current);
  const newNonWs = nonWhitespaceLength(next);
  return {
    suspected:
      newNonWs < DATA_LOSS_MIN_RATIO * currentNonWs && currentNonWs - newNonWs >= DATA_LOSS_MIN_REMOVED_NONWS,
    currentNonWs,
    newNonWs,
    keptPct: keptPct(currentNonWs, newNonWs),
  };
}

/**
 * The refusal an agent reads. It names the threshold, rules out the two
 * reactions seen in 2026-11 refusals (resending the same source, and creating
 * a new diagram instead), and gives the one legitimate way through when the
 * removal is what the user asked for. Floored, not rounded, so a 79.6% refusal
 * never says "keeps 80%".
 */
export function dataLossMessage(target: 'diagram' | 'page', verdict: DataLossVerdict): string {
  const kept = Math.floor((verdict.newNonWs / verdict.currentNonWs) * 100);
  const [source, tool, readTool, example] =
    target === 'diagram'
      ? ['source', 'update_diagram', 'read_diagram', 'styling, comments or whole sections']
      : ['body', 'update_page', 'read_page', 'whole sections'];
  return (
    `Not saved. The new ${source} keeps ${kept}% of the current ${target} ` +
    `(${verdict.currentNonWs} -> ${verdict.newNonWs} non-whitespace characters), and ${tool} refuses anything ` +
    `under ${DATA_LOSS_MIN_RATIO * 100}% because that is usually an accidental truncation. ` +
    `Do not resend the same ${source}, and do not create a new ${target} instead: that leaves the old one in place. ` +
    `If content was dropped by mistake, call ${readTool}, apply your change to the full ${source} and send all of it. ` +
    `If the user asked to remove this much (for example ${example}), send the same ${source} again with confirmLargeRemoval: true.`
  );
}

/** Longest source line quoted back in a parse refusal. */
const MAX_QUOTED_LINE_CHARS = 200;

/**
 * The parse refusal an agent reads: where, the line itself (so it need not
 * count lines in its own text), the fix when the error is a known Mermaid
 * mistake, and which Mermaid checked it. In 2026-11/12 agents fixed almost
 * every refused source within seconds, so the point is to make that one retry
 * right, not to argue with the parser: it is the one the viewer renders with.
 */
export function parseErrorMessage(diagramType: string, dsl: string, first: DslError | undefined): string {
  if (!first) return 'Not saved: the source did not parse. Fix it and send the complete source again.';
  const lineText = (dsl.split(/\r?\n/)[first.line - 1] ?? '').trim();
  const quoted =
    lineText.length > MAX_QUOTED_LINE_CHARS ? `${lineText.slice(0, MAX_QUOTED_LINE_CHARS - 1)}…` : lineText;
  const checkedWith =
    normalizeDialect(diagramType) === 'mermaid'
      ? ` It was checked with Mermaid ${MERMAID_VERSION}, the version that renders this diagram.`
      : '';
  return (
    `Not saved: the source does not parse at line ${first.line}, column ${first.col}: ${first.message}` +
    (quoted ? `\nLine ${first.line}: ${quoted}` : '') +
    (first.hint ? `\nFix: ${first.hint.text}` : '') +
    `\nCorrect it and send the complete source again.${checkedWith}`
  );
}

export interface DiagramSnapshot {
  /** The DiagramType the macro reported (e.g. 'Sequence' | 'Mermaid' | 'PlantUml'). */
  diagramType?: string;
  /** The current diagram DSL, as last read/applied. Absent -> no data-loss baseline. */
  dsl?: string;
}

export interface DiffSummary {
  participants_before: number;
  participants_after: number;
  messages_before: number;
  messages_after: number;
}

export type GuardResult =
  | {
      ok: false;
      reason: 'parse_error' | 'data_loss';
      message: string;
      /** Parse errors (reason === 'parse_error' only). */
      errors?: DslError[];
      /** Full DSL string lengths, in (current) / out (new) — mirrors the analytics event fields. */
      input_len?: number;
      output_len?: number;
      /** New non-whitespace length as a % of the current (reason === 'data_loss' only). */
      kept_pct?: number;
      /** The known mistake the first parse error matched (reason === 'parse_error' only). */
      hint?: MermaidParseHintId;
    }
  | {
      ok: true;
      /** Present only where the dialect's parser makes it feasible (ZenUML, Mermaid). */
      diff?: DiffSummary;
      /** True when the dialect isn't one we parse — the op was passed through unchecked. */
      unvalidated?: true;
      /** Sizes against the baseline, for analytics; absent without one. */
      size?: GuardSize;
    };

/** How an accepted replacement compares with the current diagram. Never shown to the agent. */
export interface GuardSize {
  input_len: number;
  output_len: number;
  kept_pct?: number;
  /** True when the data-loss check would have refused and `confirmLargeRemoval` let it through. */
  overridden?: true;
}

export interface GuardOptions {
  /** The agent says the user asked for this removal: a suspected truncation is saved instead of refused. */
  confirmLargeRemoval?: boolean;
}

/**
 * Run the guardrail on a proposed `newDsl` given the `snapshot` of current
 * diagram state. Never throws — mcpTools.ts turns an `ok:false` into a
 * structured ToolError.
 */
export async function guardUpdateDiagram(
  newDsl: string,
  snapshot: DiagramSnapshot | undefined,
  options: GuardOptions = {},
): Promise<GuardResult> {
  const diagramType = snapshot?.diagramType;
  const currentDsl = snapshot?.dsl;

  // ---- C2: data-loss hard reject ----
  // Runs FIRST, for every diagramType, whenever a baseline snapshot exists.
  // This is a pure length comparison — it needs no parser, so it must not be
  // gated behind the dialect check below. (Track E1 sweep, 2026-07-10: the
  // guard previously ran this after the dialect pass-through, which made 2
  // real non-DSL (OpenApi) truncations in the corpus architecturally
  // unreachable — see evidence/E1-dataloss-sweep.md Finding 1. The parse gate
  // (C0) stays dialect-scoped since only zenuml/mermaid/plantuml have a
  // parser; this check does not.)
  // `confirmLargeRemoval` (2026-12) is the way through for a removal the user
  // asked for; without it, agents resent the refused source, shrank in steps
  // under the threshold, or created a new diagram beside the old one.
  let size: GuardSize | undefined;
  if (typeof currentDsl === 'string') {
    const loss = checkDataLoss(currentDsl, newDsl);
    if (loss.suspected && !options.confirmLargeRemoval) {
      return {
        ok: false,
        reason: 'data_loss',
        message: dataLossMessage('diagram', loss),
        input_len: currentDsl.length,
        output_len: newDsl.length,
        kept_pct: loss.keptPct,
      };
    }
    size = {
      input_len: currentDsl.length,
      output_len: newDsl.length,
      kept_pct: loss.keptPct,
      ...(loss.suspected ? { overridden: true as const } : {}),
    };
  }
  const sized = size ? { size } : {};

  // Without a known dialect we cannot parse — pass through unvalidated rather
  // than block. (Charter: never block a dialect we can't parse.) The
  // data-loss check above already ran against this DSL, so this only gates
  // C0/C3, which genuinely need a parser.
  if (!diagramType || normalizeDialect(diagramType) === 'unknown') {
    return { ok: true, unvalidated: true, ...sized };
  }

  // ---- C0: parse-before-submit ----
  const parsed = await parseDsl(diagramType, newDsl);
  if (!parsed.ok) {
    return {
      ok: false,
      reason: 'parse_error',
      message: parseErrorMessage(diagramType, newDsl, parsed.errors[0]),
      errors: parsed.errors,
      output_len: newDsl.length,
      ...(parsed.errors[0]?.hint ? { hint: parsed.errors[0].hint.id } : {}),
    };
  }
  if (parsed.unvalidated) {
    return { ok: true, unvalidated: true, ...sized };
  }

  // ---- C3: semantic diff (info only) ----
  const statsAfter = parsed.stats;
  const statsBefore = typeof currentDsl === 'string' ? computeStats(diagramType, currentDsl) : undefined;
  if (statsBefore && statsAfter) {
    return {
      ok: true,
      ...sized,
      diff: {
        participants_before: statsBefore.participants,
        participants_after: statsAfter.participants,
        messages_before: statsBefore.messages,
        messages_after: statsAfter.messages,
      },
    };
  }

  return { ok: true, ...sized };
}
