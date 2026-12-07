// Pure-logic tests for the Mermaid render comparison. Models here are built
// by hand; the browser extraction is covered by selftest.mjs.
import { describe, expect, it } from 'vitest';
import {
  checkReadability,
  compareStructure,
  compareTopology,
  diffIssues,
  edgeDirection,
  grade,
  normaliseSvg,
  shapeCoverage,
  textKey,
} from './analysis.mjs';
import { summarise } from './gallery.mjs';

type Box = { x: number; y: number; w: number; h: number };
const box = (x: number, y: number, w = 100, h = 40): Box => ({ x, y, w, h });
const label = (text: string, b: Box, extra: Record<string, unknown> = {}) => ({ kind: 'node', text, box: b, fontPx: 14, ...extra });
const node = (key: string, x: number, y: number, extra: Record<string, unknown> = {}) => {
  const b = box(x, y);
  return { key, text: key, shape: 'rect', box: b, group: null, labels: [label(key, box(x + 10, y + 10, 80, 20))], ...extra };
};
const edge = (from: string, to: string, extra: Record<string, unknown> = {}) => ({
  id: `L_${from}_${to}_0`, from, to, declared: true, label: '', labels: [], line: 'solid/normal', arrowStart: null, arrowEnd: 'pointEnd',
  geoFrom: { key: from, dist: 2 }, geoTo: { key: to, dist: 2 }, start: { x: 0, y: 0 }, end: { x: 0, y: 0 }, ...extra,
});
// Top-down chain a -> b -> c, plus d beside b.
const graph = (over: Record<string, unknown> = {}) => ({
  type: 'flowchart', extractor: 'graph',
  nodes: [node('a', 0, 0), node('b', 0, 100), node('c', 0, 200), node('d', 200, 100)],
  edges: [edge('a', 'b'), edge('b', 'c'), edge('a', 'd')],
  groups: [], terminals: [],
  viewBox: { w: 300, h: 240 }, display: { w: 300, h: 240 }, scale: 1, ...over,
});
const withNode = (g: any, key: string, patch: Record<string, unknown>) => ({ ...g, nodes: g.nodes.map((n: any) => (n.key === key ? { ...n, ...patch } : n)) });
// Move a node with its label.
const moveNode = (g: any, key: string, x: number, y: number) => withNode(g, key, { box: box(x, y), labels: [label(key, box(x + 10, y + 10, 80, 20))] });
const checks = (list: { check: string }[]) => list.map((x) => x.check);

describe('textKey', () => {
  it('compares equal across different line wrapping', () => {
    expect(textKey('Save the\nrecord  now')).toBe(textKey('Save the record now'));
  });
});

describe('normaliseSvg', () => {
  it('removes random render ids, path data, Iconify ids and gitGraph commit ids', () => {
    const a = '<svg id="mmabc123x"><g id="mmabc123x-flowchart-A-0"><path d="M1 2 C3 4"/></g><path id="IconifyId1a2b"/><circle class="commit 7-028e0ac"/></svg>';
    const b = '<svg id="mmzzz999q"><g id="mmzzz999q-flowchart-A-0"><path d="M1 2 C9 9"/></g><path id="IconifyId77ff"/><circle class="commit 7-8c049dc"/></svg>';
    expect(normaliseSvg(a)).toBe(normaliseSvg(b));
  });
});

describe('compareStructure', () => {
  it('finds nothing when the two models are the same', () => {
    expect(compareStructure(graph(), graph()).diffs).toEqual([]);
  });

  it('reports a missing node and its missing edges', () => {
    const b = graph({ nodes: graph().nodes.filter((n) => n.key !== 'd'), edges: graph().edges.filter((e) => e.to !== 'd') });
    expect(checks(compareStructure(graph(), b).diffs)).toEqual(['node_missing', 'edge_missing']);
  });

  it('reports a rewired edge as one missing and one new connection', () => {
    const b = graph({ edges: [edge('a', 'b'), edge('b', 'd'), edge('a', 'd')] });
    const d = compareStructure(graph(), b).diffs;
    expect(d.map((x: any) => [x.check, x.edge])).toEqual([['edge_missing', 'b->c'], ['edge_extra', 'b->d']]);
  });

  it('reports changed node text, edge label, line type and arrow', () => {
    const a = graph({ edges: [edge('a', 'b', { label: 'yes' }), edge('b', 'c'), edge('a', 'd')] });
    const b = withNode(graph({ edges: [edge('a', 'b', { label: 'no' }), edge('b', 'c', { line: 'dotted/normal' }), edge('a', 'd', { arrowEnd: 'circleEnd' })] }), 'c', { text: 'C!' });
    expect(checks(compareStructure(a, b).diffs).sort()).toEqual(['edge_arrow', 'edge_label', 'edge_line', 'node_text']);
  });

  it('ignores line wrapping in labels', () => {
    const b = withNode(graph(), 'a', { text: 'a ' });
    expect(compareStructure(withNode(graph(), 'a', { text: 'a' }), b).diffs).toEqual([]);
  });

  it('reports a node that moved to another group', () => {
    const a = withNode(graph({ groups: [{ key: 'g1', title: 'One', box: box(0, 0, 300, 300), members: ['a'] }] }), 'a', { group: 'g1' });
    const b = withNode(graph({ groups: [{ key: 'g1', title: 'One', box: box(0, 0, 300, 300), members: [] }] }), 'a', { group: null });
    expect(checks(compareStructure(a, b).diffs)).toEqual(['group_membership']);
  });

  it('treats a state-note connector line style as looks, not structure', () => {
    const a = graph({ edges: [...graph().edges, edge('b', 'b----note')] });
    const b = graph({ edges: [...graph().edges, edge('b', 'b----note', { line: 'dashed/normal' })] });
    const r = compareStructure(a, b);
    expect(r.diffs).toEqual([]);
    expect(checks(r.notes)).toEqual(['note_connector_style']);
  });

  it('reports sequence messages in another order', () => {
    const msg = (order: number, from: string, to: string, text: string) => ({ order, from, to, text, labels: [], line: 'solid', arrowEnd: 'arrowhead', arrowStart: null });
    const seq = (messages: any[]) => ({ type: 'sequence', extractor: 'sequence', actors: [{ key: 'U', text: 'User', x: 0, box: box(0, 0), labels: [] }], messages, blocks: [] });
    const a = seq([msg(0, 'U', 'A', 'one'), msg(1, 'A', 'U', 'two')]);
    const b = seq([msg(0, 'A', 'U', 'two'), msg(1, 'U', 'A', 'one')]);
    expect(checks(compareStructure(a, b).diffs)).toEqual(['message_order']);
  });

  it('compares the text of other diagram types as a multiset', () => {
    const gen = (texts: string[]) => ({ type: 'pie', extractor: 'generic', texts: texts.map((t, i) => label(t, box(i * 50, 0))) });
    expect(checks(compareStructure(gen(['Email', 'Chat']), gen(['Email'])).diffs)).toEqual(['text_missing']);
    expect(compareStructure(gen(['Email', 'Chat']), gen(['Chat', 'Email'])).diffs).toEqual([]);
  });
});

describe('checkReadability', () => {
  it('reports clipped text unless a pixel check found nothing cut off', () => {
    const clipped = withNode(graph(), 'a', { labels: [label('a', box(10, 10, 80, 20), { clipOverflow: 6, clipBox: box(10, 10, 74, 20) })] });
    expect(checks(checkReadability(clipped).issues)).toEqual(['text_clipped']);
    const blank = withNode(graph(), 'a', { labels: [label('a', box(10, 10, 80, 20), { clipOverflow: 6, clipVisible: false })] });
    expect(checkReadability(blank).issues).toEqual([]);
  });

  it('reports a label that sticks out of its node', () => {
    const g = withNode(graph(), 'a', { labels: [label('a', box(-10, 10, 120, 20))] });
    expect(checks(checkReadability(g).issues)).toEqual(['text_overflow']);
  });

  it('reports a text line that crosses a curved outline, not one inside it', () => {
    // Circle-like outline of radius 50 around (50, 50).
    const circle = Array.from({ length: 64 }, (_, i) => [50 + 50 * Math.cos((i / 64) * 2 * Math.PI), 50 + 50 * Math.sin((i / 64) * 2 * Math.PI)]);
    const mk = (line: Box) => graph({ nodes: [node('a', 0, 0, { box: box(0, 0, 100, 100), outline: circle, labels: [label('a', line, { lines: [line] })] })], edges: [] });
    expect(checks(checkReadability(mk(box(25, 40, 50, 20))).issues)).toEqual([]);
    expect(checks(checkReadability(mk(box(5, 80, 90, 18))).issues)).toEqual(['text_overflow']);
  });

  it('reports two nodes on top of each other', () => {
    const g = withNode(graph(), 'd', { box: box(30, 110), labels: [] });
    expect(checks(checkReadability(g).issues)).toContain('overlap');
  });

  it('does not count an edge label in the empty corner of a diamond bounding box', () => {
    const diamond = [[50, 0], [100, 50], [50, 100], [0, 50]];
    const g = graph({
      nodes: [node('a', 0, 0, { box: box(0, 0, 100, 100), outline: diamond, labels: [] })],
      edges: [edge('a', 'a', { label: 'no', labels: [{ kind: 'edge', text: 'no', box: box(80, 80, 30, 15), fontPx: 14 }] })],
    });
    expect(checkReadability(g).issues).toEqual([]);
    expect(shapeCoverage(box(80, 80, 20, 20), [{ box: box(0, 0, 100, 100), outline: diamond }])).toBe(0);
  });

  it('counts an edge label that covers a node', () => {
    const g = graph({ edges: [edge('a', 'b', { label: 'yes', labels: [{ kind: 'edge', text: 'yes', box: box(20, 100, 40, 20), fontPx: 14 }] }), edge('b', 'c')] });
    expect(checkReadability(g).issues.map((i) => i.key)).toContain('overlap:edge:a->b:yes#0|node:b');
  });

  it('ignores two labels whose line boxes only share line spacing', () => {
    const gen = { type: 'pie', extractor: 'generic', texts: [label('top', box(0, 0, 100, 24)), label('bottom', box(0, 20, 100, 24))] };
    expect(checkReadability(gen).issues).toEqual([]);
    const deep = { type: 'pie', extractor: 'generic', texts: [label('top', box(0, 0, 100, 24)), label('bottom', box(10, 8, 100, 24))] };
    expect(checks(checkReadability(deep).issues)).toEqual(['overlap']);
  });

  it('reports an edge label far from its own line, not one on it', () => {
    const lab = (b: Box) => graph({ edges: [edge('a', 'b', { label: 'yes', labels: [{ kind: 'edge', text: 'yes', box: b, fontPx: 14 }], route: [[50, 40], [50, 100]] })] });
    expect(checkReadability(lab(box(40, 60, 20, 12))).issues.filter((i) => i.check === 'edge_label_detached')).toEqual([]);
    expect(checks(checkReadability(lab(box(150, 60, 20, 12))).issues)).toContain('edge_label_detached');
  });

  it('reports an edge whose end lies on another node', () => {
    const g = graph({ edges: [edge('a', 'b', { geoTo: { key: 'd', dist: 0 } })] });
    expect(checks(checkReadability(g).issues)).toEqual(['edge_endpoint']);
  });

  it('measures the median effective font size and the aspect ratio', () => {
    expect(checkReadability(graph()).metrics).toMatchObject({ fontMedianPx: 14, aspect: 1.25 });
  });
});

describe('diffIssues', () => {
  it('splits issues into new, fixed and already present', () => {
    const i = (key: string) => ({ check: 'overlap', key, detail: key });
    const r = diffIssues([i('x'), i('y')], [i('y'), i('z')]);
    expect([r.fresh.map((x) => x.key), r.fixed.map((x) => x.key), r.preexisting.map((x) => x.key)]).toEqual([['z'], ['x'], ['y']]);
  });
});

describe('compareTopology', () => {
  it('finds nothing when every edge keeps its direction', () => {
    const b = graph();
    for (const n of b.nodes) n.box = { ...n.box, x: n.box.x * 1.3, y: n.box.y * 1.6 };
    expect(compareTopology(graph(), b)).toEqual([]);
  });

  it('reports a node that moved from downstream to upstream', () => {
    const b = moveNode(graph(), 'c', 0, -100);
    expect(checks(compareTopology(graph(), b))).toContain('rank_order');
  });

  it('reports an edge that turned from downward to sideways', () => {
    const b = moveNode(graph(), 'c', 300, 100);
    expect(compareTopology(graph(), b).map((x) => x.detail)).toContain('edge b->c pointed down, now right');
  });

  it('reports two nodes on one rank that swapped sides', () => {
    const b = moveNode(moveNode(graph(), 'b', 200, 100), 'd', 0, 100);
    expect(checks(compareTopology(graph(), b))).toContain('cross_order');
  });

  describe('edge label moved along its edge', () => {
    // Edge a -> c runs straight down from y 40 to y 200 (160 units); its label sits at `y`.
    const labelled = (y: number, over: Record<string, unknown> = {}) => {
      const g = graph(over);
      const e = edge('a', 'c', {
        label: 'go', route: [[50, 40], [50, 200]],
        labels: [{ kind: 'edge', text: 'go', box: box(40, y - 10, 20, 20), fontPx: 14 }],
      });
      return { ...g, edges: [...g.edges, e] };
    };

    it('reports a label that moved from the middle of its edge to near its end', () => {
      const moved = compareTopology(labelled(120), labelled(190)).filter((x) => x.check === 'edge_label_moved');
      expect(moved.map((x) => x.detail)).toEqual([
        'label "go" of edge a→c moved along its line from 50% to 94% of the way (70 units, 23% of the diagram size)',
      ]);
    });

    it('ignores a small slide along the edge', () => {
      expect(checks(compareTopology(labelled(120), labelled(140)))).not.toContain('edge_label_moved');
    });

    it('ignores a move that is small against the size of the diagram', () => {
      const big = { viewBox: { w: 3000, h: 3000 }, display: { w: 1200, h: 1200 } };
      expect(checks(compareTopology(labelled(120, big), labelled(190, big)))).not.toContain('edge_label_moved');
    });

    it('grades the move as a layout change', () => {
      const r = grade({ okA: true, okB: true, A: labelled(120), B: labelled(190) });
      expect([r.grade, r.reasons.filter((x) => x.level === 'layout').map((x) => x.check)]).toEqual(['layout', ['edge_label_moved']]);
    });
  });

  it('classifies edge directions with a dominance rule', () => {
    expect(edgeDirection({ x: 0, y: 0 }, { x: 5, y: 100 })).toMatchObject({ dir: 'down', strong: true });
    expect(edgeDirection({ x: 0, y: 0 }, { x: 90, y: 100 })).toMatchObject({ dir: 'down', strong: false });
    expect(edgeDirection({ x: 0, y: 0 }, { x: 3, y: -4 })).toMatchObject({ dir: 'level' });
  });
});

describe('grade', () => {
  it('is broken when the new version fails to render', () => {
    expect(grade({ okA: true, okB: false, errB: 'Parse error' })).toMatchObject({ grade: 'broken', reasons: [{ check: 'render_error' }] });
  });

  it('is appearance when only the baseline failed', () => {
    expect(grade({ okA: false, okB: true, errA: 'x' }).grade).toBe('appearance');
  });

  it('is identical when structure, geometry and markup match', () => {
    expect(grade({ okA: true, okB: true, A: graph(), B: graph(), identicalSvg: true }).grade).toBe('identical');
  });

  it('is appearance when only the size changed', () => {
    const r = grade({ okA: true, okB: true, A: graph(), B: graph({ viewBox: { w: 330, h: 240 } }), identicalSvg: false });
    expect([r.grade, checks(r.reasons)]).toEqual(['appearance', ['size']]);
  });

  it('is appearance when an unnamed drawn shape moved', () => {
    const r = grade({ okA: true, okB: true, A: graph({ shapes: [[0, 0, 10, 10]] }), B: graph({ shapes: [[0, 0, 30, 10]] }), identicalSvg: true });
    expect([r.grade, checks(r.reasons)]).toEqual(['appearance', ['geometry']]);
  });

  it('is appearance when only markup changed', () => {
    const r = grade({ okA: true, okB: true, A: graph(), B: graph(), identicalSvg: false });
    expect([r.grade, checks(r.reasons)]).toEqual(['appearance', ['svg_differs']]);
  });

  it('is layout when the effective font falls below the threshold', () => {
    const small = (px: number) => {
      const g = graph();
      for (const n of g.nodes) for (const l of n.labels) l.fontPx = px;
      return g;
    };
    expect(grade({ okA: true, okB: true, A: small(12), B: small(7), identicalSvg: false }).grade).toBe('layout');
    // Already unreadable in the baseline and not worse: not a layout change.
    expect(grade({ okA: true, okB: true, A: small(6), B: small(6.5), identicalSvg: false }).grade).toBe('appearance');
  });

  it('is layout when the order of ranks changed but nothing broke', () => {
    const b = moveNode(graph(), 'c', 0, -100);
    const r = grade({ okA: true, okB: true, A: graph(), B: b, identicalSvg: false });
    expect([r.grade, r.reasons.filter((x) => x.level === 'layout').map((x) => x.check)]).toEqual(['layout', ['rank_order']]);
  });

  it('is broken for a new overlap but not for one the baseline already had', () => {
    const over = withNode(graph(), 'd', { box: box(30, 110), labels: [] });
    expect(grade({ okA: true, okB: true, A: graph(), B: over, identicalSvg: false }).grade).toBe('broken');
    const r = grade({ okA: true, okB: true, A: over, B: over, identicalSvg: true });
    expect([r.grade, (r.readability as any).preexisting.length]).toEqual(['identical', 1]);
  });

  it('lists every triggered check with its level', () => {
    const b = withNode(graph({ viewBox: { w: 400, h: 240 } }), 'b', { text: 'B2' });
    const r = grade({ okA: true, okB: true, A: graph(), B: b, identicalSvg: false });
    expect(r.reasons.map((x) => [x.level, x.check])).toEqual([['broken', 'node_text'], ['appearance', 'size']]);
  });
});

describe('summarise', () => {
  it('counts grades per diagram type', () => {
    const s = summarise([
      { id: '1', type: 'flowchart', grade: 'broken', reasons: [] },
      { id: '2', type: 'flowchart', grade: 'identical', reasons: [] },
      { id: '3', type: 'pie', grade: 'identical', reasons: [] },
    ]);
    expect(s.totals).toEqual({ broken: 1, layout: 0, appearance: 0, identical: 2, total: 3 });
    expect(s.types[0]).toMatchObject({ type: 'flowchart', broken: 1, identical: 1, total: 2 });
  });
});
