// Element anchors for ZenUML sequence diagrams (#1047, item 279).
//
// Measured in the pin-anchor investigation (2026-12-10, core 4.13.1 and 4.17.0):
// every rendered statement has `data-statement-key="<start>-<stop>"`, its
// character range in the source. The range, a line number or the statement's
// position in the diagram all point at a different element after an insert
// above, so none of them is stored. They are only used to read the statement's
// source text.
//
// A statement's anchor is its structural path: for itself and each enclosing
// statement, the section of the enclosing fragment it sits in, its kind,
// from > to, and its header (its source up to the first `{`, whitespace
// collapsed), plus its number among identical siblings. The last step is the
// statement's fingerprint. When the path is not found (a parent's text
// changed, or the statement was wrapped in a loop), the fingerprint alone is
// looked up, with its number among identical statements in the whole diagram.
// A changed header or a renamed participant finds nothing: the pin falls back
// to its stored position.
//
// Identical twins (the same message twice) cannot be told apart from the
// source. A match is certain only when the element had no twin when the pin
// was placed and has none now; otherwise the pin is drawn amber.
//
// A participant's anchor is its name (`data-participant-id`). Comments and the
// return row of an assignment have no key of their own: a click on them
// anchors to their statement.
import type { AnchorKey, ElementAnchors, FoundElement } from './elementAnchor';

export const ZENUML_STATEMENT = 'zs';
export const ZENUML_PARTICIPANT = 'zp';

/** Longer headers are cut: stored and current text are compared cut. */
const HEADER_CAP = 40;

/** [section, kind, from, to, header, number among identical siblings] */
type Step = [number, string, string, string, string, number];

interface StatementKey {
  /** Steps from the outermost statement to this one. */
  p: Step[];
  /** Identical siblings at placing time, this one included. */
  c: number;
  /** Number among identical statements in the whole diagram, and how many there were. */
  g: number;
  gc: number;
}

interface Entry {
  container: Element;
  key: StatementKey;
}

const KINDS = ['creation', 'return', 'async', 'self', 'sync', 'divider', 'fragment'];
const STATEMENT = '.statement-container[data-statement-key]';
/** The visible part of a statement a reader can click and the pin is measured on. */
const PART = '.message, .header, .divider';

function kindOf(container: Element): string {
  const child = Array.from(container.children).find(c => !c.classList.contains('drop-line'));
  // loop, par and try render a wrapper without a class at the first level.
  return KINDS.find(kind => child?.classList.contains(kind)) ?? 'fragment';
}

function headerOf(code: string, range: string): string {
  const [start, stop] = range.split('-').map(Number);
  const source = code.slice(start, stop + 1);
  const brace = source.indexOf('{');
  return (brace >= 0 ? source.slice(0, brace) : source).replace(/\s+/g, ' ').trim().slice(0, HEADER_CAP);
}

function fingerprint(step: Step): string {
  return JSON.stringify(step.slice(1, 5));
}

function indexOf(root: Element, code: string): Entry[] {
  const containers = Array.from(root.querySelectorAll(STATEMENT));
  const steps = new Map<Element, Step[]>();
  const scopes = new Map<string, Entry[]>();
  const twins = new Map<string, Entry[]>();
  const entries = containers.map(container => {
    const parent = container.parentElement?.closest(STATEMENT) ?? null;
    const segment = container.closest('.segment');
    const section = segment && parent?.contains(segment) ? Array.from(segment.parentElement!.children).filter(c => c.classList.contains('segment')).indexOf(segment) : -1;
    const child = Array.from(container.children).find(c => !c.classList.contains('drop-line'));
    const step: Step = [
      section,
      kindOf(container),
      child?.getAttribute('data-source')?.trim() ?? '',
      child?.getAttribute('data-target')?.trim() ?? '',
      headerOf(code, container.getAttribute('data-statement-key')!),
      0,
    ];
    const path = [...((parent && steps.get(parent)) ?? []), step];
    steps.set(container, path);
    const entry: Entry = { container, key: { p: path, c: 0, g: 0, gc: 0 } };
    const scope = JSON.stringify([path.slice(0, -1), step.slice(0, 5)]);
    scopes.set(scope, [...(scopes.get(scope) ?? []), entry]);
    twins.set(fingerprint(step), [...(twins.get(fingerprint(step)) ?? []), entry]);
    return entry;
  });
  for (const group of scopes.values()) group.forEach((entry, n) => {
    entry.key.p[entry.key.p.length - 1][5] = n;
    entry.key.c = group.length;
  });
  for (const group of twins.values()) group.forEach((entry, g) => {
    entry.key.g = g;
    entry.key.gc = group.length;
  });
  return entries;
}

function readKey(key: string): StatementKey | null {
  try {
    const value = JSON.parse(key) as StatementKey;
    return Array.isArray(value.p) && value.p.length > 0 ? value : null;
  } catch {
    return null; // a hand-edited or cut link: no anchor
  }
}

/** The part of a statement a pin is measured on: its message label, fragment header or divider. */
function partOf(container: Element): Element {
  return container.querySelector(PART) ?? container;
}

export function zenumlAnchors(root: Element, code: () => string): ElementAnchors {
  let cache: { code: string; first: Element | null; count: number; entries: Entry[] } | null = null;

  function entries(): Entry[] {
    const source = code();
    const first = root.querySelector(STATEMENT);
    const count = root.querySelectorAll(STATEMENT).length;
    if (!cache || cache.code !== source || cache.first !== first || cache.count !== count) {
      cache = { code: source, first, count, entries: indexOf(root, source) };
    }
    return cache.entries;
  }

  function participant(name: string): Element | null {
    return Array.from(root.querySelectorAll('.participant[data-participant-id]')).find(p => p.getAttribute('data-participant-id') === name) ?? null;
  }

  return {
    anchorAt(target) {
      const head = target.closest('.participant[data-participant-id]');
      if (head && root.contains(head)) return { kind: ZENUML_PARTICIPANT, key: head.getAttribute('data-participant-id')!, element: head };
      const part = target.closest(`${PART}, .comments`);
      const container = part?.closest(STATEMENT);
      if (!container || !root.contains(container)) return null;
      const entry = entries().find(e => e.container === container);
      return entry ? { kind: ZENUML_STATEMENT, key: JSON.stringify(entry.key), element: partOf(container) } : null;
    },

    find(anchor: AnchorKey): FoundElement | null {
      if (anchor.kind === ZENUML_PARTICIPANT) {
        const head = participant(anchor.key);
        return head ? { element: head, certain: true } : null;
      }
      const stored = anchor.kind === ZENUML_STATEMENT ? readKey(anchor.key) : null;
      if (!stored) return null;
      const all = entries();
      const path = JSON.stringify(stored.p);
      const byPath = all.find(e => JSON.stringify(e.key.p) === path);
      if (byPath) return { element: partOf(byPath.container), certain: stored.c === 1 && byPath.key.c === 1 };
      const print = fingerprint(stored.p[stored.p.length - 1]);
      const byPrint = all.filter(e => fingerprint(e.key.p[e.key.p.length - 1]) === print)[stored.g];
      if (byPrint) return { element: partOf(byPrint.container), certain: stored.gc === 1 && byPrint.key.gc === 1 };
      return null;
    },
  };
}
