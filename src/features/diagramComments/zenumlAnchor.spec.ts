import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ZENUML_PARTICIPANT, ZENUML_STATEMENT, zenumlAnchors } from './zenumlAnchor';

// The edit matrix of the pin-anchor investigation (2026-12-10, diagram D1),
// run on real @zenuml/core renders. For each statement of D1 a pin is placed,
// the source is edited, and the anchor is looked up in the new render.
//
//   kept    found, certain, and it is the same statement
//   amber   found but not certain (identical twins): drawn amber
//   lost    not found: drawn amber at the stored position
//
// A certain match on a different statement (a pin that silently moves) must
// never happen. The investigation's "goneWRONG" (a deleted twin's pin moves
// to the surviving twin) shows up here as amber, not as a silent move.

const STATEMENT = '.statement-container[data-statement-key]';

beforeAll(() => {
  // jsdom has no canvas; core measures text with one. A fixed width per character is enough here.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => ({ font: '', measureText: (text: string) => ({ width: text.length * 7 }) }) as unknown as CanvasRenderingContext2D,
  );
});

afterEach(() => {
  document.body.innerHTML = '';
});

async function render(code: string) {
  const ZenUml = (await import('@zenuml/core')).default;
  const el = document.createElement('div');
  document.body.appendChild(el);
  await new ZenUml(el).render(code, {});
  await vi.waitFor(() => expect(el.querySelectorAll(STATEMENT).length).toBeGreaterThan(0));
  const anchors = zenumlAnchors(el, () => code);
  const statements = Array.from(el.querySelectorAll(STATEMENT));
  const partOf = (s: Element) => s.querySelector('.message, .header, .divider') ?? s;
  return { el, anchors, statements, partOf };
}

const D1 = `A
B
C
A->B: ping
A->B: ping
if(x > 0) {
  A->C: notify
} else {
  loop(retry) {
    B.call() {
      selfCheck()
      return ok
    }
  }
}
== phase two ==
new D
// note about reply
C->A: reply
`;

// D1's statements in render order.
const NAMES = ['ping1', 'ping2', 'if', 'notify', 'loop', 'call', 'selfCheck', 'return', 'divider', 'new D', 'reply'];
const same = NAMES.map((_, i) => i);
const shift = (by: number) => NAMES.map((_, i) => i + by);

type Outcome = 'kept' | 'amber' | 'lost';
const K: Outcome = 'kept';
const A: Outcome = 'amber';
const L: Outcome = 'lost';

// map: D1 statement -> its index in the edited render (null: deleted).
const EDITS: Array<{ name: string; code: string; map: Array<number | null>; expected: Outcome[] }> = [
  {
    name: 'insert a message above',
    code: D1.replace('A->B: ping\nA->B: ping', 'A->C: hello\nA->B: ping\nA->B: ping'),
    map: shift(1),
    expected: [A, A, K, K, K, K, K, K, K, K, K],
  },
  { name: 'insert a message below', code: `${D1}A->B: bye\n`, map: same, expected: [A, A, K, K, K, K, K, K, K, K, K] },
  {
    name: 'rename participant B to Bob',
    code: D1.replace(/\bB\b/g, 'Bob'),
    map: same,
    // The pings and the call name B: changed, so lost. Statements under the call keep their path through it: lost too.
    expected: [L, L, K, K, K, L, L, L, K, K, K],
  },
  { name: 'reorder participants', code: D1.replace('A\nB\nC\n', 'A\nC\nB\n'), map: same, expected: [A, A, K, K, K, K, K, K, K, K, K] },
  {
    name: 'change message text',
    code: D1.replace('notify', 'alert'),
    map: same,
    expected: [A, A, K, L, K, K, K, K, K, K, K],
  },
  {
    name: 'wrap the pings in a loop',
    code: D1.replace('A->B: ping\nA->B: ping', 'loop(forever) {\n  A->B: ping\n  A->B: ping\n}'),
    map: shift(1),
    expected: [A, A, K, K, K, K, K, K, K, K, K],
  },
  {
    name: 'delete the first ping (twin)',
    code: D1.replace('A->B: ping\nA->B: ping', 'A->B: ping'),
    map: NAMES.map((_, i) => (i === 0 ? null : i - 1)),
    expected: [A, L, K, K, K, K, K, K, K, K, K],
  },
  {
    name: 'delete the divider',
    code: D1.replace('== phase two ==\n', ''),
    map: NAMES.map((_, i) => (i < 8 ? i : i === 8 ? null : i - 1)),
    expected: [A, A, K, K, K, K, K, K, L, K, K],
  },
  {
    name: 'add a third ping',
    code: D1.replace('A->B: ping\nA->B: ping', 'A->B: ping\nA->B: ping\nA->B: ping'),
    map: NAMES.map((_, i) => (i < 2 ? i : i + 1)),
    expected: [A, A, K, K, K, K, K, K, K, K, K],
  },
  {
    name: 'whitespace and comments only',
    code: D1.replace('A\nB\nC\n', 'A\nB\nC\n\n// sequence starts\n').replace('  A->C: notify', '    A->C:   notify').replace('new D', '\n\nnew D'),
    map: same,
    expected: [A, A, K, K, K, K, K, K, K, K, K],
  },
];

describe('ZenUML statement anchors', () => {
  it('a diagram without an edit finds every statement, twins amber', async () => {
    const { anchors, statements, partOf } = await render(D1);
    expect(statements).toHaveLength(NAMES.length);
    const outcomes = statements.map(s => {
      const anchor = anchors.anchorAt(partOf(s))!;
      expect(anchor.kind).toBe(ZENUML_STATEMENT);
      expect(anchor.element).toBe(partOf(s));
      const found = anchors.find(anchor)!;
      expect(found.element).toBe(partOf(s));
      return found.certain ? 'kept' : 'amber';
    });
    expect(outcomes).toEqual(['amber', 'amber', 'kept', 'kept', 'kept', 'kept', 'kept', 'kept', 'kept', 'kept', 'kept']);
  });

  it.each(EDITS)('$name', async ({ code, map, expected }) => {
    const before = await render(D1);
    const keys = before.statements.map(s => before.anchors.anchorAt(before.partOf(s))!);
    document.body.innerHTML = '';
    const after = await render(code);
    const outcomes = keys.map((key, i) => {
      const found = after.anchors.find(key);
      if (!found) return 'lost';
      const target = map[i];
      if (found.certain) {
        // Never a silent move: a certain match is the same statement.
        expect(target, `${NAMES[i]} was deleted but found as certain`).not.toBeNull();
        expect(found.element, `${NAMES[i]} moved to another statement`).toBe(after.partOf(after.statements[target!]));
        return 'kept';
      }
      return 'amber';
    });
    expect(Object.fromEntries(NAMES.map((n, i) => [n, outcomes[i]]))).toEqual(Object.fromEntries(NAMES.map((n, i) => [n, expected[i]])));
  });

  it('a click on a comment or an assignment return anchors to its statement', async () => {
    const code = 'A\nB\n// about load\nx = B.load()\n';
    const { el, anchors, statements, partOf } = await render(code);
    const comment = el.querySelector('.comments');
    expect(comment).not.toBeNull();
    expect(anchors.anchorAt(comment!)?.element).toBe(partOf(statements[0]));
    const unkeyed = Array.from(el.querySelectorAll('.statement-container')).find(c => !c.hasAttribute('data-statement-key'))!;
    expect(anchors.anchorAt(unkeyed.querySelector('.message') ?? unkeyed)?.element).toBe(partOf(statements[0]));
  });

  it('a click on a fragment header anchors to the fragment, measured on its header', async () => {
    const { el, anchors, statements } = await render(D1)
    const header = el.querySelector('.fragment > .header')!
    const hit = anchors.anchorAt(header.firstElementChild ?? header)!
    expect(hit.element).toBe(header)
    expect(JSON.parse(hit.key).p.at(-1)).toEqual([-1, 'fragment', '', '', 'if(x > 0)', 0])
    expect(anchors.find(hit)).toEqual({ element: header, certain: true })
    expect(statements[2].contains(header)).toBe(true)
  });

  it('a click on empty space anchors nothing', async () => {
    const { el, anchors } = await render(D1);
    expect(anchors.anchorAt(el)).toBeNull();
    expect(anchors.anchorAt(el.querySelector('.segment')!)).toBeNull();
  });

  it('never stores the source range, a line number or a position', async () => {
    const { anchors, statements, partOf } = await render(D1);
    const key = anchors.anchorAt(partOf(statements[3]))!.key;
    const range = statements[3].getAttribute('data-statement-key')!;
    expect(key).not.toContain(range);
    expect(JSON.parse(key).p.at(-1)).toEqual([0, 'async', 'A', 'C', 'A->C: notify', 0]);
  });
});

describe('ZenUML participant anchors', () => {
  it('follows a participant by name through a reorder and loses it on a rename', async () => {
    const before = await render(D1);
    const anchor = before.anchors.anchorAt(before.el.querySelector('.participant[data-participant-id="B"] *') ?? before.el.querySelector('.participant[data-participant-id="B"]')!)!;
    expect(anchor).toMatchObject({ kind: ZENUML_PARTICIPANT, key: 'B' });
    document.body.innerHTML = '';
    const reordered = await render(D1.replace('A\nB\nC\n', 'A\nC\nB\n'));
    expect(reordered.anchors.find(anchor)).toEqual({ element: reordered.el.querySelector('.participant[data-participant-id="B"]'), certain: true });
    document.body.innerHTML = '';
    const renamed = await render(D1.replace(/\bB\b/g, 'Bob'));
    expect(renamed.anchors.find(anchor)).toBeNull();
  });
});
