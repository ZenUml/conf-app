// Pure functions over the structure models that extract.browser.js returns:
// per-version readability checks, the structural and topological comparison of
// two versions, and the grade. No browser and no file access here.

export const GRADES = /** @type {const} */ (['broken', 'layout', 'appearance', 'identical']);
export const GRADE_LABEL = { broken: '坏了 Broken', layout: '布局变了 Layout changed', appearance: '外观变了 Appearance changed', identical: '一致 Identical' };

export const DEFAULTS = Object.freeze({
  clipTol: 1.5, // SVG units of text outside its clipping box
  overflowTol: 3, // SVG units of label outside its node box
  lineOutsideMin: 2, // of 10 sample points on one text line, outside the drawn outline
  overlapMin: 2, // both sides of an intersection must exceed this (SVG units)
  overlapShare: 0.15, // and this share of it must lie inside the node shape(s)
  textOverlapShare: 0.25, // label/label: overlap deeper than 25% of the smaller label's height
  attachTol: 24, // edge end to node box; arrow markers sit in between
  seqAttachTol: 20, // message end to lifeline (activation boxes are ~10)
  labelDetachMin: 12, // edge label further than this from its own line…
  labelDetachFactor: 1.5, // …and further than 1.5 × the label height
  rankTol: 10, // centre deltas below this count as "same rank"
  labelMoveShare: 0.25, // edge label slid along its line by at least this share of the line…
  labelMoveSizeShare: 0.05, // …and by at least this share of the diagram's larger side
  fontMinPx: 9, // effective on-screen font size at the display width
  fontDropRatio: 0.9, // and smaller than 90% of the baseline's
  geometryTol: 0.5, // below this, two renders count as the same drawing
});

/**
 * SVG markup with Mermaid's random render id removed, so two renders of the
 * same diagram compare equal when nothing else differs.
 */
export function normaliseSvg(svg) {
  const m = /<svg[^>]*\bid="([^"]+)"/.exec(svg);
  let s = svg;
  if (m) s = s.split(m[1]).join('ID');
  // Rounded shapes are drawn with random control points that lie on the same
  // outline; path data is compared through the extracted geometry instead.
  // Other random tokens: Iconify ids (architecture) and generated commit ids (gitGraph).
  return s
    .replace(/\bmm[a-z0-9]{6,}\b/g, 'ID')
    .replace(/IconifyId[0-9a-f]+/g, 'ICON')
    .replace(/\b\d+-[0-9a-f]{7}\b/g, 'COMMIT')
    .replace(/\sd="[^"]*"/g, ' d=""');
}

/** Largest difference between the boxes and edge ends of two models with the same structure. */
export function geometryDelta(A, B) {
  let max = 0;
  const box = (a, b) => { if (!a || !b) { max = Infinity; return; } max = Math.max(max, Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w), Math.abs(a.h - b.h)); };
  const pt = (a, b) => { if (a && b) max = Math.max(max, Math.abs(a.x - b.x), Math.abs(a.y - b.y)); };
  box({ x: 0, y: 0, ...A.viewBox }, { x: 0, y: 0, ...B.viewBox });
  const la = ownedLabels(A), lb = ownedLabels(B);
  if (la.length !== lb.length) return Infinity;
  la.forEach((l, i) => box(l.label.box, lb[i].label.box));
  for (const k of ['nodes', 'groups', 'actors', 'terminals']) {
    const a = A[k] || [], b = B[k] || [];
    if (a.length !== b.length) return Infinity;
    a.forEach((x, i) => box(x.box, b[i].box));
  }
  for (const k of ['edges', 'messages']) {
    const a = A[k] || [], b = B[k] || [];
    if (a.length !== b.length) return Infinity;
    a.forEach((x, i) => { pt(x.start, b[i].start); pt(x.end, b[i].end); });
  }
  const sa = A.shapes || [], sb = B.shapes || [];
  if (sa.length !== sb.length) return Infinity;
  sa.forEach((x, i) => { for (let j = 0; j < 4; j++) max = Math.max(max, Math.abs(x[j] - sb[i][j])); });
  return max;
}

/** Whitespace-free text, so different line wrapping still compares equal. */
export const textKey = (s) => String(s || '').replace(/\s+/g, '');

const intersect = (a, b) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), w, h } : null;
};
const contains = (outer, inner, tol = 0.5) =>
  inner.x >= outer.x - tol && inner.y >= outer.y - tol && inner.x + inner.w <= outer.x + outer.w + tol && inner.y + inner.h <= outer.y + outer.h + tol;
/** Ray-casting point-in-polygon. */
export function inPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const insideShape = (x, y, n) => (n.outline && n.outline.length > 2 ? inPolygon(x, y, n.outline) : x >= n.box.x && x <= n.box.x + n.box.w && y >= n.box.y && y <= n.box.y + n.box.h);
/**
 * Overlap of a rectangle with node shapes, sampled on a 6×6 grid inside the
 * rectangle: the share of samples inside every given shape.
 */
export function shapeCoverage(rect, shapes) {
  const N = 6;
  let hit = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x = rect.x + ((i + 0.5) * rect.w) / N, y = rect.y + ((j + 0.5) * rect.h) / N;
    if (shapes.every((n) => insideShape(x, y, n))) hit++;
  }
  return hit / (N * N);
}

/**
 * How many of 10 sample points of a text line lie outside the node outline.
 * The line box is inset by 20% of its height top and bottom (line spacing)
 * and by 1 unit at the sides.
 */
export function lineOutside(r, n) {
  const ys = [r.y + 0.2 * r.h, r.y + 0.8 * r.h];
  let out = 0;
  for (const y of ys) for (let i = 0; i < 5; i++) {
    const x = r.x + 1 + (i * (r.w - 2)) / 4;
    if (!insideShape(x, y, n)) out++;
  }
  return out;
}

/** Shortest distance between a rectangle and a polyline (0 if they touch). */
export function distRectPolyline(r, pts) {
  const segDist = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay;
    const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    // Segment touches the rectangle: sample along it.
    for (let k = 0; k <= 8; k++) {
      const x = ax + ((bx - ax) * k) / 8, y = ay + ((by - ay) * k) / 8;
      const d = Math.hypot(Math.max(r.x - x, 0, x - (r.x + r.w)), Math.max(r.y - y, 0, y - (r.y + r.h)));
      if (d < best) best = d;
    }
    best = Math.min(best, Math.max(0, segDist(cx, cy, ax, ay, bx, by) - Math.hypot(r.w, r.h) / 2));
  }
  return best;
}

const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/**
 * Where a point sits along a polyline: the share of the line's length up to
 * the nearest point on it (0 = start, 1 = end), and the line's length.
 */
export function alongPolyline(p, pts) {
  let total = 0, best = Infinity, at = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    const t = len ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (len * len))) : 0;
    const d = Math.hypot(p.x - (ax + t * dx), p.y - (ay + t * dy));
    if (d < best) { best = d; at = total + t * len; }
    total += len;
  }
  return { share: total ? at / total : 0, length: total };
}
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};

/** Stable identity for an edge across versions: endpoints, label, occurrence. */
export function edgeKeys(edges) {
  const seen = new Map();
  return edges.map((e) => {
    const base = `${e.from}->${e.to}:${textKey(e.label)}`;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return `${base}#${n}`;
  });
}

/** Every label in the model with an owner id, for the label-level checks. */
export function ownedLabels(model) {
  const out = [];
  const push = (owner, it) => { for (const l of it.labels || []) out.push({ owner, label: l }); };
  if (model.extractor === 'graph') {
    const ek = edgeKeys(model.edges);
    model.nodes.forEach((n) => push('node:' + n.key, n));
    model.edges.forEach((e, i) => push('edge:' + ek[i], e));
    model.groups.forEach((g) => push('group:' + g.key, g));
    (model.terminals || []).forEach((t, i) => push('terminal:' + i, t));
  } else if (model.extractor === 'sequence') {
    model.actors.forEach((a, i) => push('actor:' + a.key + '#' + i, a));
    model.messages.forEach((m) => push('message:' + m.order, m));
    model.blocks.forEach((b, i) => push('block:' + i, b));
  } else {
    // Generic: identity is the text plus its occurrence.
    const seen = new Map();
    for (const l of model.texts || []) {
      const k = textKey(l.text);
      const n = seen.get(k) || 0;
      seen.set(k, n + 1);
      out.push({ owner: `text:${k}#${n}`, label: l });
    }
  }
  return out;
}

/**
 * Readability checks on one render. Each issue has a `key` that names the
 * same thing in another version, so a later step can tell new issues from
 * old ones.
 */
export function checkReadability(model, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const issues = [];
  const labels = ownedLabels(model);

  // 1. Text cut off by the box that clips it (HTML labels in foreignObject).
  for (const { owner, label } of labels) {
    // clipVisible === false: a pixel check found nothing visible cut off.
    if ((label.clipOverflow || 0) > o.clipTol && label.clipVisible !== false) {
      issues.push({ check: 'text_clipped', key: `clip:${owner}`, boxes: [label.box, label.clipBox].filter(Boolean), detail: `"${label.text}" runs ${label.clipOverflow.toFixed(1)} units outside its label box` });
    }
  }

  // 2. Node label outside the node shape.
  const shaped = model.extractor === 'graph' ? model.nodes.map((n) => ['node:' + n.key, n]) : model.extractor === 'sequence' ? model.actors.map((a, i) => ['actor:' + a.key + '#' + i, a]) : [];
  for (const [owner, it] of shaped) {
    for (const l of it.labels || []) {
      const b = l.box, s = it.box;
      const out = Math.max(s.x - b.x, b.x + b.w - (s.x + s.w), s.y - b.y, b.y + b.h - (s.y + s.h));
      let detail = out > o.overflowTol ? `"${l.text}" sticks out of its shape's box by ${out.toFixed(1)} units` : null;
      let boxes = [b, s];
      // Curved or slanted shapes: a line of text whose corners leave the drawn outline.
      if (!detail && it.outline && it.outline.length > 2 && l.lines) {
        const bad = l.lines.filter((r) => lineOutside(r, it) >= o.lineOutsideMin);
        if (bad.length) { detail = `${bad.length} line(s) of "${l.text}" cross the outline of the shape`; boxes = bad; }
      }
      if (detail) issues.push({ check: 'text_overflow', key: `overflow:${owner}:${textKey(l.text)}`, boxes, detail });
    }
  }

  // 3. Overlaps: node/node, label/node, label/label.
  const big = (r) => r && r.w > o.overlapMin && r.h > o.overlapMin;
  // Label boxes are line boxes, which include line spacing above and below the
  // glyphs; a shallow overlap of two of them is spacing, not ink.
  const bigText = (r, a, b) => big(r) && r.h > o.textOverlapShare * Math.min(a.h, b.h) && r.w > o.textOverlapShare * Math.min(a.w, b.w, a.h, b.h);
  if (model.extractor === 'graph') {
    const ns = model.nodes;
    for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) {
      const r = intersect(ns[i].box, ns[j].box);
      if (big(r) && !contains(ns[i].box, ns[j].box) && !contains(ns[j].box, ns[i].box) && shapeCoverage(r, [ns[i], ns[j]]) >= o.overlapShare) {
        const [a, b] = [ns[i].key, ns[j].key].sort();
        issues.push({ check: 'overlap', key: `overlap:node:${a}|node:${b}`, boxes: [r], detail: `nodes ${a} and ${b} overlap` });
      }
    }
    for (const { owner, label } of labels) {
      if (owner.startsWith('node:')) continue;
      for (const n of ns) {
        const r = intersect(label.box, n.box);
        if (big(r) && shapeCoverage(r, [n]) >= o.overlapShare) issues.push({ check: 'overlap', key: `overlap:${owner}|node:${n.key}`, boxes: [r], detail: `label "${label.text}" covers node ${n.key}` });
      }
    }
  }
  for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
    const A = labels[i], B = labels[j];
    if (A.owner === B.owner) continue;
    const r = intersect(A.label.box, B.label.box);
    if (bigText(r, A.label.box, B.label.box)) {
      const [a, b] = [A.owner, B.owner].sort();
      issues.push({ check: 'overlap', key: `overlap:${a}|${b}`, boxes: [r], detail: `labels "${A.label.text}" and "${B.label.text}" overlap` });
    }
  }

  // 4. Edge label away from its own edge: the reader cannot tell which line it names.
  if (model.extractor === 'graph') {
    const ek = edgeKeys(model.edges);
    model.edges.forEach((e, i) => {
      const l = e.labels && e.labels[0];
      if (!l || !e.route || e.route.length < 2) return;
      const d = distRectPolyline(l.box, e.route);
      const limit = Math.max(o.labelDetachMin, o.labelDetachFactor * l.box.h);
      if (d > limit) issues.push({ check: 'edge_label_detached', key: `detached:edge:${ek[i]}`, boxes: [l.box], detail: `label "${l.text}" of edge ${e.from}→${e.to} sits ${d.toFixed(0)} units from its line` });
    });
  }

  // 5. Edge ends on the right nodes (geometry against the declared ends).
  if (model.extractor === 'graph') {
    const ek = edgeKeys(model.edges);
    model.edges.forEach((e, i) => {
      if (!e.geoFrom || !e.geoTo) return;
      const want = new Set([e.from, e.to]);
      const wrong = (e.declared && (!want.has(e.geoFrom.key) || !want.has(e.geoTo.key))) || e.geoFrom.dist > o.attachTol || e.geoTo.dist > o.attachTol;
      if (wrong) {
        issues.push({ check: 'edge_endpoint', key: `endpoint:edge:${ek[i]}`, points: [e.start, e.end], detail: `edge ${e.from}→${e.to} ends at ${e.geoFrom.key} (${e.geoFrom.dist}) → ${e.geoTo.key} (${e.geoTo.dist})` });
      }
    });
  } else if (model.extractor === 'sequence') {
    for (const m of model.messages) {
      if ((m.fromDx ?? 0) > o.seqAttachTol || (m.toDx ?? 0) > o.seqAttachTol) {
        issues.push({ check: 'edge_endpoint', key: `endpoint:message:${m.order}`, points: [m.start, m.end], detail: `message ${m.order} ${m.from}→${m.to} ends ${m.fromDx}/${m.toDx} units from its lifelines` });
      }
    }
  }

  const fonts = labels.map((l) => l.label.fontPx).filter((x) => x > 0);
  const metrics = {
    fontMedianPx: median(fonts),
    fontMinPx: fonts.length ? Math.min(...fonts) : null,
    aspect: model.viewBox && model.viewBox.h ? +(model.viewBox.w / model.viewBox.h).toFixed(3) : null,
    labels: labels.length,
  };
  return { issues, metrics };
}

function multisetDiff(a, b) {
  const count = (xs) => xs.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
  const ca = count(a), cb = count(b);
  const missing = [], extra = [];
  for (const [k, n] of ca) for (let i = 0; i < n - (cb.get(k) || 0); i++) missing.push(k);
  for (const [k, n] of cb) for (let i = 0; i < n - (ca.get(k) || 0); i++) extra.push(k);
  return { missing, extra };
}

/** Structural differences. Each entry is a mismatch in meaning, not looks. */
export function compareStructure(A, B) {
  const diffs = [];
  const notes = [];
  if (A.type !== B.type || A.extractor !== B.extractor) {
    diffs.push({ check: 'diagram_type', detail: `${A.type} → ${B.type}` });
    return { diffs, notes };
  }
  if (A.extractor === 'graph') {
    const na = new Map(A.nodes.map((n) => [n.key, n])), nb = new Map(B.nodes.map((n) => [n.key, n]));
    for (const k of na.keys()) if (!nb.has(k)) diffs.push({ check: 'node_missing', node: k, detail: `node ${k} "${na.get(k).text}" is missing` });
    for (const k of nb.keys()) if (!na.has(k)) diffs.push({ check: 'node_extra', node: k, detail: `node ${k} "${nb.get(k).text}" is new` });
    for (const [k, a] of na) {
      const b = nb.get(k);
      if (!b) continue;
      if (textKey(a.text) !== textKey(b.text)) diffs.push({ check: 'node_text', node: k, detail: `node ${k} text "${a.text}" → "${b.text}"` });
      if (a.shape !== b.shape) notes.push({ check: 'node_shape', node: k, detail: `node ${k} drawn as ${a.shape} → ${b.shape}` });
      if ((a.group || null) !== (b.group || null)) diffs.push({ check: 'group_membership', node: k, detail: `node ${k} in group ${a.group || '(none)'} → ${b.group || '(none)'}` });
    }
    const ga = A.groups.map((g) => g.key + ':' + textKey(g.title)), gb = B.groups.map((g) => g.key + ':' + textKey(g.title));
    const gd = multisetDiff(ga, gb);
    gd.missing.forEach((g) => diffs.push({ check: 'group_missing', detail: `group ${g} is missing or retitled` }));
    gd.extra.forEach((g) => diffs.push({ check: 'group_extra', detail: `group ${g} is new or retitled` }));

    const td = multisetDiff((A.terminals || []).map((t) => textKey(t.text)), (B.terminals || []).map((t) => textKey(t.text)));
    td.missing.forEach((t) => diffs.push({ check: 'edge_terminal', detail: `edge end label "${t}" is missing` }));
    td.extra.forEach((t) => diffs.push({ check: 'edge_terminal', detail: `edge end label "${t}" is new` }));

    // Edges: first who connects to whom, then what each connection looks like.
    const pair = (e) => `${e.from}->${e.to}`;
    const pd = multisetDiff(A.edges.map(pair), B.edges.map(pair));
    pd.missing.forEach((p) => diffs.push({ check: 'edge_missing', edge: p, detail: `edge ${p} is missing` }));
    pd.extra.forEach((p) => diffs.push({ check: 'edge_extra', edge: p, detail: `edge ${p} is new` }));
    const byPair = (es) => es.reduce((m, e) => m.set(pair(e), [...(m.get(pair(e)) || []), e]), new Map());
    const pa = byPair(A.edges), pb = byPair(B.edges);
    for (const [p, ea] of pa) {
      const eb = pb.get(p);
      if (!eb) continue;
      // A state diagram's note connector carries no meaning; its line style is looks.
      const isNote = String(ea[0].to).endsWith('----note') || String(ea[0].from).endsWith('----note');
      for (const [field, check] of [['label', 'edge_label'], ['line', 'edge_line'], ['arrowStart', 'edge_arrow'], ['arrowEnd', 'edge_arrow']]) {
        const f = (e) => (field === 'label' ? textKey(e.label) : String(e[field]));
        const d = multisetDiff(ea.map(f), eb.map(f));
        // Count changes only where both sides have the edge.
        if (d.missing.length && d.extra.length) (isNote && field !== 'label' ? notes : diffs).push({ check: isNote && field !== 'label' ? 'note_connector_style' : check, edge: p, detail: `edge ${p} ${field} ${d.missing.join(',') || '∅'} → ${d.extra.join(',') || '∅'}` });
      }
    }
  } else if (A.extractor === 'sequence') {
    const aa = A.actors.map((a) => a.key + ':' + textKey(a.text)), ab = B.actors.map((a) => a.key + ':' + textKey(a.text));
    const ad = multisetDiff(aa, ab);
    ad.missing.forEach((x) => diffs.push({ check: 'node_missing', detail: `participant ${x} is missing or renamed` }));
    ad.extra.forEach((x) => diffs.push({ check: 'node_extra', detail: `participant ${x} is new or renamed` }));
    const sig = (m) => `${m.from}->${m.to}:${textKey(m.text)}:${m.line}:${m.arrowEnd}:${m.arrowStart}`;
    const ma = A.messages.map(sig), mb = B.messages.map(sig);
    const md = multisetDiff(ma, mb);
    md.missing.forEach((x) => diffs.push({ check: 'edge_missing', detail: `message ${x} is missing or changed` }));
    md.extra.forEach((x) => diffs.push({ check: 'edge_extra', detail: `message ${x} is new or changed` }));
    if (!md.missing.length && !md.extra.length && ma.join('\n') !== mb.join('\n')) {
      const i = ma.findIndex((x, j) => x !== mb[j]);
      diffs.push({ check: 'message_order', detail: `message order differs from #${i}: ${ma[i]} vs ${mb[i]}` });
    }
    const ba = A.blocks.map((b) => b.kind + ':' + textKey(b.text)), bb = B.blocks.map((b) => b.kind + ':' + textKey(b.text));
    const bd = multisetDiff(ba, bb);
    bd.missing.forEach((x) => diffs.push({ check: 'block_missing', detail: `block/note ${x} is missing or changed` }));
    bd.extra.forEach((x) => diffs.push({ check: 'block_extra', detail: `block/note ${x} is new or changed` }));
  } else {
    const td = multisetDiff((A.texts || []).map((t) => textKey(t.text)), (B.texts || []).map((t) => textKey(t.text)));
    td.missing.forEach((x) => diffs.push({ check: 'text_missing', detail: `text "${x}" is missing` }));
    td.extra.forEach((x) => diffs.push({ check: 'text_extra', detail: `text "${x}" is new` }));
  }
  return { diffs, notes };
}

/**
 * Direction of one edge: 'down', 'up', 'right', 'left' or 'level', and
 * whether one axis clearly dominates (major ≥ 2 × minor).
 */
export function edgeDirection(from, to, tol = DEFAULTS.rankTol) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (ax <= tol && ay <= tol) return { dir: 'level', strong: true, dx, dy };
  const dir = ay >= ax ? (dy > 0 ? 'down' : 'up') : (dx > 0 ? 'right' : 'left');
  const major = Math.max(ax, ay), minor = Math.min(ax, ay);
  return { dir, strong: minor <= tol || major >= 2 * minor, dx, dy };
}

/** Most common strong edge direction, when it covers at least 60% of the edges. */
export function flowDirection(model, tol = DEFAULTS.rankTol) {
  const c = new Map(model.nodes.map((n) => [n.key, centre(n.box)]));
  const count = new Map();
  let total = 0;
  for (const e of model.edges) {
    if (e.from === e.to || !c.has(e.from) || !c.has(e.to)) continue;
    const d = edgeDirection(c.get(e.from), c.get(e.to), tol);
    if (!d.strong || d.dir === 'level') continue;
    count.set(d.dir, (count.get(d.dir) || 0) + 1);
    total++;
  }
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 0.6 * total ? best[0] : null;
}

const AXIS = { down: ['y', 1], up: ['y', -1], right: ['x', 1], left: ['x', -1] };

/**
 * Topology of the layout. Per edge: does the target stay on the same side of
 * the source (A upstream of B stays upstream)? Per rank: do nodes side by side
 * keep their left-right order? Plus the main flow direction.
 */
export function compareTopology(A, B, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const changes = [];
  if (A.extractor === 'graph' && B.extractor === 'graph') {
    const fa = flowDirection(A, o.rankTol), fb = flowDirection(B, o.rankTol);
    if (fa && fb && fa !== fb) changes.push({ check: 'flow_direction', detail: `main flow ${fa} → ${fb}` });
    const ca = new Map(A.nodes.map((n) => [n.key, centre(n.box)])), cb = new Map(B.nodes.map((n) => [n.key, centre(n.box)]));
    const pairs = new Set();
    for (const e of A.edges) {
      if (e.from === e.to || !ca.has(e.from) || !ca.has(e.to) || !cb.has(e.from) || !cb.has(e.to)) continue;
      if (!B.edges.some((x) => x.from === e.from && x.to === e.to)) continue;
      const k = e.from + '->' + e.to;
      if (pairs.has(k)) continue;
      pairs.add(k);
      const da = edgeDirection(ca.get(e.from), ca.get(e.to), o.rankTol), db = edgeDirection(cb.get(e.from), cb.get(e.to), o.rankTol);
      if (da.dir === 'level' || db.dir === 'level') continue;
      const [ax, sign] = AXIS[da.dir];
      const along = (ax === 'x' ? db.dx : db.dy) * sign;
      // Reversed along the edge's own direction, or turned 90° with both clear.
      const reversed = along < -o.rankTol;
      const turned = da.strong && db.strong && da.dir !== db.dir;
      if (reversed || turned) changes.push({ check: 'rank_order', nodes: [e.from, e.to], detail: `edge ${k} pointed ${da.dir}, now ${db.dir}` });
    }
    // Side-by-side order on one rank, along the main flow of A.
    const flow = fa || 'down';
    const [axis] = AXIS[flow];
    const cross = axis === 'y' ? 'x' : 'y';
    const sgn = (d) => (Math.abs(d) <= o.rankTol ? 0 : Math.sign(d));
    const keys = [...ca.keys()].filter((k) => cb.has(k)).sort();
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
      const p = ca.get(keys[i]), q = ca.get(keys[j]), r = cb.get(keys[i]), s2 = cb.get(keys[j]);
      if (sgn(q[axis] - p[axis]) !== 0 || sgn(s2[axis] - r[axis]) !== 0) continue;
      const x = sgn(q[cross] - p[cross]), y = sgn(s2[cross] - r[cross]);
      if (x && y && x !== y) changes.push({ check: 'cross_order', nodes: [keys[i], keys[j]], detail: `${keys[i]} and ${keys[j]} on one rank swapped sides` });
    }
    // An edge label that slid far along its own line: still on the line, so not
    // detached, but a reader now finds it near one end instead of where it was.
    const size = Math.max(B.viewBox?.w || 0, B.viewBox?.h || 0);
    const la = new Map(edgeKeys(A.edges).map((k, i) => [k, A.edges[i]]));
    edgeKeys(B.edges).forEach((k, i) => {
      const a = la.get(k), b = B.edges[i];
      const lA = a?.labels?.[0], lB = b.labels?.[0];
      if (!lA || !lB || !(a.route?.length >= 2) || !(b.route?.length >= 2)) return;
      const pa = alongPolyline(centre(lA.box), a.route), pb = alongPolyline(centre(lB.box), b.route);
      const share = Math.abs(pb.share - pa.share), units = share * pb.length;
      if (share >= o.labelMoveShare && size && units >= o.labelMoveSizeShare * size) {
        const pct = (x) => `${Math.round(x * 100)}%`;
        changes.push({ check: 'edge_label_moved', edge: k, boxes: [lB.box], boxesA: [lA.box], detail: `label "${lB.text}" of edge ${b.from}→${b.to} moved along its line from ${pct(pa.share)} to ${pct(pb.share)} of the way (${units.toFixed(0)} units, ${pct(units / size)} of the diagram size)` });
      }
    });
  } else if (A.extractor === 'sequence' && B.extractor === 'sequence') {
    const order = (m) => [...m.actors].sort((a, b) => a.x - b.x).map((a) => a.key).join(',');
    if (order(A) !== order(B)) changes.push({ check: 'cross_order', detail: `participant order ${order(A)} → ${order(B)}` });
  }
  return changes;
}

/** Split B's issues into new (not in A), fixed (only in A) and pre-existing. */
export function diffIssues(ia, ib) {
  const ka = new Map(), kb = new Map();
  for (const i of ia) ka.set(i.key, (ka.get(i.key) || 0) + 1);
  for (const i of ib) kb.set(i.key, (kb.get(i.key) || 0) + 1);
  const used = new Map();
  const fresh = [], pre = [];
  for (const i of ib) {
    const u = used.get(i.key) || 0;
    used.set(i.key, u + 1);
    (u < (ka.get(i.key) || 0) ? pre : fresh).push(i);
  }
  const usedA = new Map();
  const fixed = [];
  for (const i of ia) {
    const u = usedA.get(i.key) || 0;
    usedA.set(i.key, u + 1);
    if (u >= (kb.get(i.key) || 0)) fixed.push(i);
  }
  return { fresh, fixed, preexisting: pre };
}

/**
 * Grade one diagram.
 * @param {{ okA: boolean, okB: boolean, errA?: string, errB?: string, A?: any, B?: any, identicalSvg?: boolean }} input
 */
export function grade(input, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const reasons = [];
  const result = { grade: 'identical', reasons, structure: null, topology: [], readability: null };
  if (!input.okB) {
    reasons.push({ level: 'broken', check: 'render_error', detail: input.okA ? `new version fails: ${input.errB}` : `both versions fail: ${input.errB}` });
    result.grade = 'broken';
    return result;
  }
  if (!input.okA) {
    reasons.push({ level: 'appearance', check: 'render_fixed', detail: `baseline failed (${input.errA}); new version renders` });
    result.grade = 'appearance';
    return result;
  }
  const { A, B } = input;
  const structure = compareStructure(A, B);
  const ra = checkReadability(A, o), rb = checkReadability(B, o);
  const issues = diffIssues(ra.issues, rb.issues);
  const topology = compareTopology(A, B, o);
  result.structure = structure;
  result.topology = topology;
  result.readability = { a: ra.metrics, b: rb.metrics, new: issues.fresh, fixed: issues.fixed, preexisting: issues.preexisting };

  for (const d of structure.diffs) reasons.push({ level: 'broken', ...d });
  for (const i of issues.fresh) reasons.push({ level: 'broken', check: i.check, key: i.key, detail: i.detail });
  for (const t of topology) reasons.push({ level: 'layout', ...t });
  const fa = ra.metrics.fontMedianPx, fb = rb.metrics.fontMedianPx;
  if (fb != null && fb < o.fontMinPx && (fa == null || fb < fa * o.fontDropRatio)) {
    reasons.push({ level: 'layout', check: 'font_too_small', detail: `median effective font ${fa ?? '?'}px → ${fb}px at the display width (threshold ${o.fontMinPx}px)` });
  }
  for (const n of structure.notes) reasons.push({ level: 'appearance', ...n });
  const sizeA = A.viewBox, sizeB = B.viewBox;
  if (sizeA && sizeB && (Math.abs(sizeA.w - sizeB.w) > 0.5 || Math.abs(sizeA.h - sizeB.h) > 0.5)) {
    reasons.push({ level: 'appearance', check: 'size', detail: `viewBox ${sizeA.w.toFixed(0)}×${sizeA.h.toFixed(0)} → ${sizeB.w.toFixed(0)}×${sizeB.h.toFixed(0)}; aspect ${ra.metrics.aspect} → ${rb.metrics.aspect}; display ${A.display.w.toFixed(0)}×${A.display.h.toFixed(0)} → ${B.display.w.toFixed(0)}×${B.display.h.toFixed(0)}` });
  }
  if (!reasons.some((r) => r.level === 'appearance')) {
    const g = geometryDelta(A, B);
    if (g > o.geometryTol) reasons.push({ level: 'appearance', check: 'geometry', detail: `same structure and size; boxes or edge ends move by up to ${Number.isFinite(g) ? g.toFixed(1) : '∞'} units` });
    else if (input.identicalSvg === false) reasons.push({ level: 'appearance', check: 'svg_differs', detail: 'same structure and geometry; the SVG markup or styling differs' });
  }
  const order = ['broken', 'layout', 'appearance'];
  result.grade = order.find((g) => reasons.some((r) => r.level === g)) || 'identical';
  return result;
}
