// What a Mermaid parse error says about the agent's own text: the line it is
// really on, and — for the mistakes seen in refused headless update_diagram
// calls — how to fix it. Pure string work, safe in workerd and Node.
import { mermaidDslKindOf } from './guardTelemetry';

/**
 * The Mermaid version the guard parses with and the viewer renders with (both
 * use the `mermaid` dependency). mermaidParseErrors.spec.ts fails when the
 * installed version moves without this, since the tool description quotes it.
 */
export const MERMAID_VERSION = '11.17.2';

// Copied from mermaid 11.17.2 (frontMatterRegex, directiveRegex in
// diagram-api/regexes.ts, and cleanupComments in diagram-api/comments.ts).
const FRONT_MATTER = /^([^\S\n\r]*)-{3}\s*[\n\r](.*?)[\n\r]\1-{3}\s*[\n\r]+/s;
const DIRECTIVE = /%{2}{\s*(?:(\w+)\s*:|(\w+))\s*(?:(\w+)|((?:(?!}%{2}).|\r?\n)*))?\s*(?:}%{2})?/gi;
const COMMENT_LINE = /^\s*%%(?!{)[^\n]+\n?/gm;

/**
 * The 1-based line of the agent's source that Mermaid's line `parserLine`
 * refers to. Mermaid parses the text left after it removes front matter,
 * `%%{…}%%` directives, `%%` comment lines and leading whitespace, and numbers
 * lines in that text, so a diagram with a title block or comments got errors
 * pointing several lines above the real one. Replays those removals on the
 * character offsets to map the line back.
 */
export function mermaidSourceLine(dsl: string, parserLine: number): number {
  const source = dsl.replace(/\r\n?/g, '\n');
  let kept = Array.from(source, (_, i) => i);
  const text = () => kept.map((i) => source[i]).join('');
  const remove = (re: RegExp) => {
    const t = text();
    const drop = new Set<number>();
    for (const m of t.matchAll(re)) {
      for (let j = m.index; j < m.index + m[0].length; j++) drop.add(j);
    }
    kept = kept.filter((_, j) => !drop.has(j));
  };
  const front = FRONT_MATTER.exec(source);
  if (front) kept = kept.slice(front[0].length);
  remove(DIRECTIVE);
  remove(COMMENT_LINE);
  const t = text();
  const lead = t.length - t.trimStart().length;
  const parsed = t.slice(lead);
  // Offset, in the text Mermaid parsed, of the start of the parser's line.
  let at = 0;
  for (let line = 1; line < parserLine; line++) {
    const nl = parsed.indexOf('\n', at);
    if (nl === -1) return parserLine;
    at = nl + 1;
  }
  if (at >= parsed.length) return parserLine;
  return source.slice(0, kept[lead + at]).split('\n').length;
}

/** Closed vocabulary, for analytics: AgentLinkGuardrailErrorHint in src/utils/analytics/catalog.ts. */
export type MermaidParseHintId = 'semicolon_in_text' | 'reserved_end' | 'unquoted_label' | 'angle_generic';

export interface MermaidParseHint {
  id: MermaidParseHintId;
  text: string;
}

/**
 * How to fix one Mermaid parse error, when it matches a mistake Mermaid itself
 * rejects for a reason its message does not say. Each rule was reproduced on
 * Mermaid 11.17.2 (mermaidParseErrors.spec.ts). `lineText` is the source line
 * the error is on; `message` is the parser's message.
 */
export function mermaidParseHint(dsl: string, lineText: string, message: string): MermaidParseHint | undefined {
  const kind = mermaidDslKindOf(dsl);
  if (/got 'end'/.test(message)) {
    return {
      id: 'reserved_end',
      text: 'Lowercase `end` is a Mermaid keyword and cannot be used as a node or participant id. Use another id (for example `End`, or `E as end` for a participant) and keep `end` only as label text.',
    };
  }
  if (kind === 'sequenceDiagram' && lineText.includes(';')) {
    return {
      id: 'semicolon_in_text',
      text: 'Mermaid sequence diagrams end a statement at `;`, so the text after it is read as a new statement. Use a comma, or write `#59;` where a semicolon must appear.',
    };
  }
  if ((kind === 'flowchart' || kind === 'graph') && /got '(PS|SQS|DIAMOND_START)'/.test(message)) {
    return {
      id: 'unquoted_label',
      text: 'A node or edge label containing ( ), [ ] or { } must be quoted: write `A["call foo()"]` or `A -->|"f(x)"| B`.',
    };
  }
  if (kind === 'classDiagram' && /\w<[\w, ]+>/.test(lineText)) {
    return {
      id: 'angle_generic',
      text: 'Mermaid class diagrams write generics with tildes, not angle brackets: `List~String~`, `Map~K, V~`.',
    };
  }
  return undefined;
}
