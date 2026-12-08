// Runs inside a browser page (Playwright `addScriptTag`). Reads one rendered
// Mermaid SVG that is already laid out in the page and returns a plain JSON
// structure model. Every box is in SVG user units (viewBox space), so models of
// two renders can be compared even when they display at different scales.
//
// It reads only the rendered SVG, never the Mermaid source.
//
// Defines: window.__extractMermaidModel(svgElement) -> model
(() => {
  // Largest gap between an edge end and the box it attaches to: arrow markers
  // (class composition diamonds are ~18 units) sit between the two.
  const ATTACH_TOL = 24;
  let clipSeq = 0;
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  function frame(svg) {
    const vb = svg.viewBox && svg.viewBox.baseVal && svg.viewBox.baseVal.width ? svg.viewBox.baseVal : null;
    const r = svg.getBoundingClientRect();
    // The root CTM maps user units to client pixels, whatever preserveAspectRatio does.
    const m = svg.getScreenCTM();
    const scale = m ? Math.hypot(m.a, m.b) : 1;
    const ex = m ? m.e : r.left, ey = m ? m.f : r.top;
    const toUser = (cr) => ({ x: (cr.left - ex) / scale, y: (cr.top - ey) / scale, w: cr.width / scale, h: cr.height / scale });
    const pointToUser = (px, py) => ({ x: (px - ex) / scale, y: (py - ey) / scale });
    return {
      vb: { x: vb ? vb.x : 0, y: vb ? vb.y : 0, w: vb ? vb.width : r.width, h: vb ? vb.height : r.height },
      display: { w: r.width, h: r.height },
      origin: { x: (r.left - ex) / scale, y: (r.top - ey) / scale },
      scale, toUser, pointToUser,
    };
  }

  const round = (b) => b && ({ x: +b.x.toFixed(2), y: +b.y.toFixed(2), w: +b.w.toFixed(2), h: +b.h.toFixed(2) });

  function unionRects(rects) {
    let l = Infinity, t = Infinity, rr = -Infinity, bb = -Infinity;
    for (const c of rects) {
      if (!c || (c.width === 0 && c.height === 0)) continue;
      l = Math.min(l, c.left); t = Math.min(t, c.top); rr = Math.max(rr, c.right); bb = Math.max(bb, c.bottom);
    }
    if (l === Infinity) return null;
    return { left: l, top: t, width: rr - l, height: bb - t, right: rr, bottom: bb };
  }

  // Line boxes of the text nodes only: a range over an element would also
  // return the boxes of the elements inside it.
  function textRects(el) {
    const out = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!t.textContent.trim()) continue;
      range.selectNodeContents(t);
      for (const c of range.getClientRects()) if (c.width && c.height) out.push(c);
    }
    return out;
  }

  // Extent of the glyphs only (not the padding of the element that holds them).
  function inkRect(el) {
    return unionRects(textRects(el));
  }

  function visibleText(el) {
    if (!el) return '';
    if (el.namespaceURI === 'http://www.w3.org/1999/xhtml') return norm(el.innerText || el.textContent);
    // SVG <text>: tspans are wrapped lines.
    const spans = el.querySelectorAll('tspan');
    if (spans.length) return norm(Array.from(spans).map((s) => s.textContent).join(' '));
    return norm(el.textContent);
  }

  function screenScale(el) {
    let g = el;
    while (g && !(g instanceof SVGGraphicsElement)) g = g.parentElement;
    const m = g && g.getScreenCTM && g.getScreenCTM();
    return m ? Math.hypot(m.a, m.b) : 1;
  }

  // One text label: its text, ink box, effective on-screen font size and, for
  // HTML labels inside <foreignObject>, how far the ink runs outside the box
  // that clips it.
  function readLabel(F, el, kind) {
    const text = visibleText(el);
    if (!text) return null;
    const ink = inkRect(el) || el.getBoundingClientRect();
    const fontCss = parseFloat(getComputedStyle(el.querySelector('span,div,p,tspan') || el).fontSize) || 0;
    const label = { kind, text, box: round(F.toUser(ink)), fontPx: +(fontCss * screenScale(el)).toFixed(2) };
    // One rectangle per line of text, for checks against curved outlines.
    if (el.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      const rows = [];
      for (const c of textRects(el)) {
        const row = rows.find((r) => Math.abs(r.top - c.top) < c.height / 2);
        if (row) { row.left = Math.min(row.left, c.left); row.right = Math.max(row.right, c.right); row.bottom = Math.max(row.bottom, c.bottom); }
        else rows.push({ left: c.left, right: c.right, top: c.top, bottom: c.bottom });
      }
      if (rows.length > 1 || (rows.length === 1 && kind === 'node')) label.lines = rows.slice(0, 20).map((r) => round(F.toUser({ left: r.left, top: r.top, width: r.right - r.left, height: r.bottom - r.top })));
    }
    const fo = el.closest('foreignObject');
    if (fo) {
      const fr = fo.getBoundingClientRect();
      const s = F.scale;
      const over = {
        left: (fr.left - ink.left) / s,
        right: (ink.right - fr.right) / s,
        top: (fr.top - ink.top) / s,
        bottom: (ink.bottom - fr.bottom) / s,
      };
      // Content that scrolls inside a fixed box is also cut off.
      const inner = fo.firstElementChild;
      // (scroll sizes are in the foreignObject's own units, which are user units)
      if (inner) {
        over.right = Math.max(over.right, inner.scrollWidth - inner.clientWidth);
        over.bottom = Math.max(over.bottom, inner.scrollHeight - inner.clientHeight);
      }
      label.clipBox = round(F.toUser(fr));
      label.clipOverflow = +Math.max(0, over.left, over.right, over.top, over.bottom).toFixed(2);
      // A foreignObject that does not clip cannot cut text off.
      if (getComputedStyle(fo).overflow === 'visible') label.clipOverflow = 0;
      // Geometry over-reports: glyph advance boxes include side bearings, e.g.
      // the blank half of a full-width bracket. Mark the element so the caller
      // can check by pixels whether anything visible is cut.
      if (label.clipOverflow > 1) { label.clipRef = String(++clipSeq); fo.setAttribute('data-mrc-clip', label.clipRef); }
    }
    return label;
  }

  function stripPrefix(id, svgId) {
    if (!id) return '';
    return svgId && id.startsWith(svgId + '-') ? id.slice(svgId.length + 1) : id.replace(/^mm[a-z0-9]+-/, '');
  }
  const nodeKey = (id, svgId) => stripPrefix(id, svgId).replace(/-\d+$/, '');
  const markerName = (url, svgId) => {
    if (!url || url === 'none') return null;
    const m = /#([^)"']+)/.exec(url);
    if (!m) return null;
    let n = m[1];
    if (svgId && n.startsWith(svgId + '_')) n = n.slice(svgId.length + 1);
    n = n.replace(/^mm[a-z0-9]+[_-]/, '');
    // 12 adds a '-margin' variant of each marker (before any colour suffix).
    return n.replace(/-margin(?=$|_)/, '');
  };

  function shapeOf(g) {
    const c = g.querySelector(':scope > .label-container, :scope > .basic, :scope > rect, :scope > polygon, :scope > circle, :scope > ellipse, :scope > path, :scope > g > rect, :scope > g > path');
    if (!c) return 'unknown';
    const tag = c.tagName.toLowerCase();
    if (tag === 'polygon') return 'polygon' + (c.getAttribute('points') || '').trim().split(/\s+/).length;
    if (tag === 'rect') return Number(c.getAttribute('rx') || 0) > 0 ? 'rect-rounded' : 'rect';
    return tag;
  }

  // Drawn parts of a node: geometry that is not inside a text label.
  const drawn = (g) => Array.from(g.querySelectorAll('rect, path, polygon, circle, ellipse, line, polyline'))
    .filter((el) => !el.closest('foreignObject, text, .label, marker, defs'));

  // The node's box: all of its drawn parts (an ER table or class box has several).
  function shapeRect(g) {
    const r = unionRects(drawn(g).map((el) => el.getBoundingClientRect()));
    return r || g.getBoundingClientRect();
  }

  // The node's drawn outline as a polygon in user units, so overlap checks
  // see a diamond as a diamond and not as its bounding box. Only for a single
  // part that spans the whole node; multi-part shapes use the box.
  function outlineOf(F, g) {
    const whole = shapeRect(g);
    const geo = drawn(g).find((el) => { const b = el.getBoundingClientRect(); return b.width >= 0.9 * whole.width && b.height >= 0.9 * whole.height; });
    if (!geo || !(geo instanceof SVGGeometryElement)) return null;
    // A path with several sub-paths (table rows, dividers) is not one outline.
    if (geo.tagName.toLowerCase() === 'path' && ((geo.getAttribute('d') || '').match(/[Mm]/g) || []).length > 1) return null;
    try {
      const len = geo.getTotalLength();
      if (!(len > 0)) return null;
      const m = geo.getScreenCTM();
      const pts = [];
      const N = 64;
      // i = N adds the end point: an open path (no Z) then closes on its own last corner.
      for (let i = 0; i <= N; i++) {
        const p = geo.getPointAtLength((len * i) / N);
        const q = new DOMPoint(p.x, p.y).matrixTransform(m);
        const u = F.pointToUser(q.x, q.y);
        pts.push([+u.x.toFixed(1), +u.y.toFixed(1)]);
      }
      return pts;
    } catch { return null; }
  }

  function lineType(el) {
    const cls = el.getAttribute('class') || '';
    const pat = /edge-pattern-(\w+)/.exec(cls);
    const th = /edge-thickness-(\w+)/.exec(cls);
    return [pat ? pat[1] : 'solid', th ? th[1] : 'normal'].join('/');
  }

  // The edge route as a polyline in user units.
  function pathPoints(F, el, n = 48) {
    try {
      const len = el.getTotalLength();
      const m = el.getScreenCTM();
      const pts = [];
      for (let i = 0; i <= n; i++) {
        const p = el.getPointAtLength((len * i) / n);
        const q = new DOMPoint(p.x, p.y).matrixTransform(m);
        const u = F.pointToUser(q.x, q.y);
        pts.push([+u.x.toFixed(1), +u.y.toFixed(1)]);
      }
      return pts;
    } catch { return null; }
  }

  function pathEnds(F, el) {
    try {
      const len = el.getTotalLength();
      const m = el.getScreenCTM();
      const pt = (p) => { const q = new DOMPoint(p.x, p.y).matrixTransform(m); return F.pointToUser(q.x, q.y); };
      return { start: pt(el.getPointAtLength(0)), end: pt(el.getPointAtLength(len)) };
    } catch { return null; }
  }

  function distToBox(p, b) {
    const dx = Math.max(b.x - p.x, 0, p.x - (b.x + b.w));
    const dy = Math.max(b.y - p.y, 0, p.y - (b.y + b.h));
    return Math.hypot(dx, dy);
  }

  // Nearest node (or group) box to a point; inside wins, smallest area first.
  function nearest(p, cands) {
    let best = null;
    for (const c of cands) {
      const d = distToBox(p, c.box);
      const a = c.box.w * c.box.h;
      if (!best || d < best.d - 1e-6 || (Math.abs(d - best.d) < 1e-6 && a < best.a)) best = { key: c.key, d, a };
    }
    return best ? { key: best.key, dist: +best.d.toFixed(2) } : null;
  }

  function graphModel(F, svg, svgId, type) {
    const nodes = [];
    for (const g of svg.querySelectorAll('g.node')) {
      if (g.closest('defs, marker')) continue;
      const key = nodeKey(g.id, svgId) || 'anon' + nodes.length;
      const box = round(F.toUser(shapeRect(g)));
      const labelEls = Array.from(g.querySelectorAll('.nodeLabel, foreignObject > div, text'))
        .filter((el) => !el.parentElement.closest('.nodeLabel, foreignObject > div, text'));
      const labels = labelEls.map((el) => readLabel(F, el, 'node')).filter(Boolean);
      nodes.push({ key, domId: g.id, text: labels.map((l) => l.text).join(' | '), shape: shapeOf(g), box, outline: outlineOf(F, g), labels });
    }
    const groups = [];
    for (const g of svg.querySelectorAll('g.cluster')) {
      const rect = g.querySelector(':scope > rect, :scope > path') || g;
      const labelEl = g.querySelector('.cluster-label .nodeLabel, .cluster-label foreignObject > div, .cluster-label text');
      const label = labelEl ? readLabel(F, labelEl, 'group') : null;
      groups.push({ key: stripPrefix(g.id, svgId) || 'cluster' + groups.length, title: label ? label.text : '', box: round(F.toUser(rect.getBoundingClientRect())), labels: label ? [label] : [] });
    }
    // Direct parent: the smallest group that contains the node's centre.
    for (const n of nodes) {
      const cx = n.box.x + n.box.w / 2, cy = n.box.y + n.box.h / 2;
      let best = null;
      for (const gr of groups) {
        const b = gr.box;
        if (cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h && !(Math.abs(b.w - n.box.w) < 1 && Math.abs(b.h - n.box.h) < 1)) {
          if (!best || b.w * b.h < best.box.w * best.box.h) best = gr;
        }
      }
      n.group = best ? best.key : null;
    }
    for (const gr of groups) gr.members = nodes.filter((n) => n.group === gr.key).map((n) => n.key).sort();

    const nodeIds = new Map(nodes.map((n) => [stripPrefix(n.domId, svgId).replace(/^(flowchart|state|classId|entity)-/, '').replace(/-\d+$/, ''), n.key]));
    const domIds = new Map(nodes.map((n) => [stripPrefix(n.domId, svgId), n.key]));
    // Edge id -> declared endpoints, when the id names them.
    function declared(dataId) {
      if (!dataId) return null;
      let m = /^id_(.+)_(\d+)$/.exec(dataId);
      if (m && m[1].startsWith('entity-')) {
        const s = m[1];
        for (let i = 1; i < s.length; i++) if (s[i] === '_' && domIds.has(s.slice(0, i)) && domIds.has(s.slice(i + 1))) return [domIds.get(s.slice(0, i)), domIds.get(s.slice(i + 1))];
      }
      m = /^(?:L|id)_(.+)_(\d+)$/.exec(dataId);
      if (!m) return null;
      const s = m[1];
      const hits = [];
      for (let i = 1; i < s.length; i++) if (s[i] === '_' && nodeIds.has(s.slice(0, i)) && nodeIds.has(s.slice(i + 1))) hits.push([nodeIds.get(s.slice(0, i)), nodeIds.get(s.slice(i + 1))]);
      return hits.length === 1 ? hits[0] : null;
    }

    const labelById = new Map();
    for (const l of svg.querySelectorAll('g.edgeLabel .label[data-id], g.edgeLabel[data-id]')) {
      const el = l.querySelector('.edgeLabel, foreignObject > div, text') || l;
      const lab = readLabel(F, el, 'edge');
      if (lab) labelById.set(l.getAttribute('data-id'), lab);
    }
    const nodeCands = nodes.map((n) => ({ key: n.key, box: n.box }));
    // Edges to a subgraph end on its border: distance to the border, not the box.
    const borderDist = (p, b) => {
      const inside = p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
      return inside ? Math.min(p.x - b.x, b.x + b.w - p.x, p.y - b.y, b.y + b.h - p.y) : distToBox(p, b);
    };
    const attach = (p) => {
      const n = nearest(p, nodeCands);
      if (n && n.dist <= ATTACH_TOL) return n;
      let g = null;
      for (const gr of groups) { const d = borderDist(p, gr.box); if (!g || d < g.dist) g = { key: 'group:' + gr.key, dist: +d.toFixed(2) }; }
      return g && (!n || g.dist < n.dist) ? g : n;
    };
    const edges = [];
    const paths = svg.querySelectorAll('g.edgePaths > path, path[data-edge="true"], path.relation, path.transition, path.flowchart-link');
    const seen = new Set();
    for (const p of paths) {
      if (seen.has(p) || p.closest('defs, marker')) continue;
      seen.add(p);
      const dataId = p.getAttribute('data-id') || stripPrefix(p.id, svgId);
      const ends = pathEnds(F, p);
      const geoFrom = ends && attach(ends.start);
      const geoTo = ends && attach(ends.end);
      const dec = declared(dataId);
      const from = dec ? dec[0] : geoFrom && geoFrom.key;
      const to = dec ? dec[1] : geoTo && geoTo.key;
      const label = labelById.get(dataId) || null;
      edges.push({
        id: dataId,
        from, to,
        declared: !!dec,
        geoFrom, geoTo,
        start: ends && { x: +ends.start.x.toFixed(2), y: +ends.start.y.toFixed(2) },
        end: ends && { x: +ends.end.x.toFixed(2), y: +ends.end.y.toFixed(2) },
        label: label ? label.text : '',
        labels: label ? [label] : [],
        route: label ? pathPoints(F, p) : null,
        line: lineType(p),
        arrowStart: markerName(p.getAttribute('marker-start'), svgId),
        arrowEnd: markerName(p.getAttribute('marker-end'), svgId),
      });
    }
    // Class diagram multiplicities ("1", "many") at the edge ends.
    const terminals = [];
    for (const t of svg.querySelectorAll('g.edgeTerminals')) {
      const el = t.querySelector('.edgeLabel, foreignObject > div, text') || t;
      const lab = readLabel(F, el, 'terminal');
      if (lab) terminals.push({ text: lab.text, box: lab.box, labels: [lab] });
    }
    return { type, extractor: 'graph', nodes, edges, groups, terminals };
  }

  function sequenceModel(F, svg) {
    const actors = [];
    const seenNames = new Set();
    for (const l of svg.querySelectorAll('line.actor-line')) {
      const name = l.getAttribute('name') || l.getAttribute('data-id') || '';
      if (seenNames.has(name)) continue;
      seenNames.add(name);
      const lb = F.toUser(l.getBoundingClientRect());
      const x = lb.x + lb.w / 2;
      // Top box of this participant: the nearest box or icon above the lifeline.
      let best = null;
      for (const r of svg.querySelectorAll('rect.actor, g.actor-man, rect.actor-top')) {
        const b = F.toUser(r.getBoundingClientRect());
        if (b.y > lb.y + 1) continue;
        if (x < b.x - 1 || x > b.x + b.w + 1) continue;
        if (!best || b.y > best.y) best = b;
      }
      let label = null;
      for (const t of svg.querySelectorAll('text.actor, text.actor-man')) {
        const tb = F.toUser(t.getBoundingClientRect());
        if (tb.y > lb.y + 1 || Math.abs(tb.x + tb.w / 2 - x) > 3 + tb.w / 2 || (best && tb.y + tb.h < best.y - 30)) continue;
        const lab = readLabel(F, t, 'actor');
        if (lab && (!label || tb.y > label.box.y)) label = lab;
      }
      actors.push({ key: name, text: label ? label.text : name, x: +x.toFixed(2), box: round(best || lb), labels: label ? [label] : [] });
    }
    const byName = new Map(actors.map((a) => [a.key, a]));
    const lines = Array.from(svg.querySelectorAll('.messageLine0, .messageLine1'));
    const texts = Array.from(svg.querySelectorAll('text.messageText'));
    const messages = lines.map((l, i) => {
      const ends = l.tagName.toLowerCase() === 'line'
        ? (() => { const b = l.getBoundingClientRect(); const x1 = +l.getAttribute('x1'), x2 = +l.getAttribute('x2'); const p = F.toUser(b); return { start: { x: x1 <= x2 ? p.x : p.x + p.w, y: p.y }, end: { x: x1 <= x2 ? p.x + p.w : p.x, y: p.y } }; })()
        : pathEnds(F, l);
      const t = texts[i];
      const lab = t ? readLabel(F, t, 'message') : null;
      const from = l.getAttribute('data-from');
      const to = l.getAttribute('data-to');
      /** @type {Record<string, any>} */
      const msg = {
        order: i, from, to,
        text: lab ? lab.text : '',
        labels: lab ? [lab] : [],
        line: (l.getAttribute('class') || '').includes('messageLine1') ? 'dotted' : 'solid',
        arrowEnd: markerName(l.getAttribute('marker-end')),
        arrowStart: markerName(l.getAttribute('marker-start')),
        start: ends && ends.start, end: ends && ends.end,
      };
      // Geometric check: line ends on the lifelines it names.
      if (ends && byName.has(from) && byName.has(to)) {
        msg.fromDx = +Math.abs(ends.start.x - byName.get(from).x).toFixed(2);
        msg.toDx = from === to ? 0 : +Math.abs(ends.end.x - byName.get(to).x).toFixed(2);
      }
      return msg;
    });
    const blocks = [];
    for (const t of svg.querySelectorAll('text.labelText, text.loopText, text.noteText')) {
      const lab = readLabel(F, t, 'block');
      if (lab) blocks.push({ kind: (t.getAttribute('class') || '').split(/\s+/)[0], text: lab.text, labels: [lab] });
    }
    return { type: 'sequence', extractor: 'sequence', actors, messages, blocks };
  }

  function genericModel(F, svg, type) {
    const texts = [];
    const els = Array.from(svg.querySelectorAll('text, foreignObject > div'))
      .filter((el) => !el.closest('defs, marker, style') && !(el.parentElement && el.parentElement.closest('text')));
    for (const el of els) {
      const lab = readLabel(F, el, 'text');
      if (lab) texts.push(lab);
    }
    return { type, extractor: 'generic', texts };
  }

  function detectType(svg) {
    const rd = (svg.getAttribute('aria-roledescription') || '').toLowerCase();
    const cls = (svg.getAttribute('class') || '').toLowerCase();
    const s = rd || cls;
    if (s.startsWith('flowchart')) return 'flowchart';
    if (s.startsWith('state')) return 'state';
    if (s.startsWith('class')) return 'class';
    if (s.startsWith('er')) return 'er';
    if (s.startsWith('sequence')) return 'sequence';
    return s || 'unknown';
  }

  window.__extractMermaidModel = (svg) => {
    const F = frame(svg);
    const svgId = svg.id || '';
    const type = detectType(svg);
    let m;
    if (['flowchart', 'state', 'class', 'er'].includes(type)) m = graphModel(F, svg, svgId, type);
    else if (type === 'sequence') m = sequenceModel(F, svg);
    else m = genericModel(F, svg, type);
    // Every label, for the text-level checks that apply to all types.
    if (!m.texts) {
      m.texts = [];
      for (const coll of [m.nodes, m.edges, m.groups, m.terminals, m.actors, m.messages, m.blocks]) for (const it of coll || []) for (const l of it.labels || []) m.texts.push(l);
    }
    // Every drawn shape's box, in document order: lets "identical" also cover
    // geometry the semantic model does not name (pie slices, bands, edge routes).
    m.shapes = Array.from(svg.querySelectorAll('path, rect, circle, ellipse, polygon, polyline, line'))
      .filter((el) => !el.closest('defs, marker, foreignObject'))
      .map((el) => { const b = F.toUser(el.getBoundingClientRect()); return [+b.x.toFixed(1), +b.y.toFixed(1), +b.w.toFixed(1), +b.h.toFixed(1)]; });
    m.viewBox = { w: +F.vb.w.toFixed(2), h: +F.vb.h.toFixed(2) };
    m.display = { w: +F.display.w.toFixed(2), h: +F.display.h.toFixed(2) };
    m.scale = +F.scale.toFixed(5);
    m.frame = { vbx: F.vb.x, vby: F.vb.y, originX: +F.origin.x.toFixed(2), originY: +F.origin.y.toFixed(2) };
    return m;
  };
})();
