// ADR-0013 batch 1 (G3 / B5): Publish is never refused for a missing title.
// The diagram is named from its own content, the way the Graph editor's
// ensureTitle names an untitled graph; with nothing to go on it is
// "Untitled diagram". Local and instant: Publish never waits on a network
// title generation.

export const UNTITLED_DIAGRAM = 'Untitled diagram';
const MAX = 60;

function clip(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > MAX ? `${t.slice(0, MAX - 1).trimEnd()}…` : t;
}

/** Strip quotes and stereotypes from a participant token. */
function name(token: string): string {
  return token.replace(/^["'`]|["'`]$/g, '').replace(/<<.*?>>/g, '').trim();
}

export function autoTitleFromCode(code: string | undefined | null): string {
  const lines = String(code ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^(\/\/|#|%%|'|@start|@end|title\b|sequenceDiagram\b|graph\b|flowchart\b|```)/i.test(l));
  const titleLine = String(code ?? '').match(/^\s*title\s*[: ]\s*(.+)$/im);
  if (titleLine?.[1]?.trim()) return clip(titleLine[1]);
  for (const line of lines) {
    // A -> B: msg / A->>B: msg / A -> B.method()
    const m = line.match(/^([^\s\-=>.:]+(?:\s[^\s\-=>.:]+)?)\s*-+>{1,2}\s*([^\s:.(]+)/);
    if (m) {
      const from = name(m[1]);
      const to = name(m[2]);
      if (from && to && from !== to) return clip(`${from} → ${to}`);
    }
  }
  const heading = lines.find((l) => /^#{1,6}\s+\S/.test(l));
  if (heading) return clip(heading.replace(/^#+\s*/, ''));
  return UNTITLED_DIAGRAM;
}
