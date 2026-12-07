#!/usr/bin/env python3
"""Apply conf-app's Mermaid 12.4.1 fixes to an unpacked mermaid package.

Usage: python3 scripts/mermaid-patch/apply-12.4.1.py <mermaid package dir>
(for example the folder `pnpm patch mermaid@12.4.1` opens), then
`pnpm patch-commit <dir>` writes patches/mermaid@12.4.1.patch.

Every anchor must match exactly once per file, or nothing is written.
See patches/README.md for what each fix is and when to drop it.
"""
import sys
from pathlib import Path

root = Path(sys.argv[1]) / 'dist' / 'chunks'
CORE = root / 'mermaid.core' / 'chunk-MDAHDJXZ.mjs'
MIN = root / 'mermaid.esm.min' / 'chunk-MTL3NAOM.mjs'

UTF8_BTOA = 'btoa(Array.from(new TextEncoder().encode(JSON.stringify({v})),function(b){{return String.fromCodePoint(b)}}).join(""))'

# mermaid-js/mermaid#9076 (issue #9075): followDrawnCurve and its helpers,
# with long names so they cannot collide with minified identifiers.
HELPERS = r'''/* conf-app patch (patches/README.md): edge label on curved edges, mermaid-js/mermaid#9076. Remove when a release contains it. */
function __zenumlFollowDrawnCurve(label, route, drawnPath, size) {
  if (!Array.isArray(route) || route.length < 2 || typeof drawnPath?.getTotalLength !== "function" || typeof drawnPath?.getPointAtLength !== "function" || !Number.isFinite(label?.x) || !Number.isFinite(label?.y)) {
    return label;
  }
  const onRoute = __zenumlNearestPointOnPolyline(label, route);
  const onCurve = __zenumlNearestPointOnPath(onRoute, drawnPath);
  if (!onCurve) {
    return label;
  }
  const shift = { x: onCurve.x - onRoute.x, y: onCurve.y - onRoute.y };
  const t = __zenumlShiftNeeded(label, onCurve, shift, size);
  return { x: label.x + t * shift.x, y: label.y + t * shift.y };
}
function __zenumlShiftNeeded(label, target, shift, size) {
  const halfWidth = size?.width / 4;
  const halfHeight = size?.height / 4;
  if (!(halfWidth > 0) || !(halfHeight > 0)) {
    return 1;
  }
  const covers = (t) => Math.abs(target.x - (label.x + t * shift.x)) <= halfWidth && Math.abs(target.y - (label.y + t * shift.y)) <= halfHeight;
  const steps = 20;
  for (let i = 0; i <= steps; i++) {
    if (covers(i / steps)) {
      return i / steps;
    }
  }
  return 1;
}
function __zenumlNearestPointOnPolyline(p, points) {
  let best = points[0];
  let bestDistance = Infinity;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
    const candidate = { x: a.x + t * dx, y: a.y + t * dy };
    const d = Math.hypot(candidate.x - p.x, candidate.y - p.y);
    if (d < bestDistance) {
      bestDistance = d;
      best = candidate;
    }
  }
  return best;
}
function __zenumlNearestPointOnPath(p, pathNode) {
  const total = pathNode.getTotalLength();
  if (!Number.isFinite(total) || total <= 0) {
    return void 0;
  }
  const distanceAt = (length) => {
    const q = pathNode.getPointAtLength(length);
    return { q, d: Math.hypot(q.x - p.x, q.y - p.y) };
  };
  const steps = Math.min(200, Math.max(16, Math.ceil(total / 4)));
  let step = total / steps;
  let bestLength = 0;
  let best = distanceAt(0);
  for (let i = 1; i <= steps; i++) {
    const candidate = distanceAt(i * step);
    if (candidate.d < best.d) {
      best = candidate;
      bestLength = i * step;
    }
  }
  while (step > 0.25) {
    step /= 2;
    for (const length of [bestLength - step, bestLength + step]) {
      if (length < 0 || length > total) {
        continue;
      }
      const candidate = distanceAt(length);
      if (candidate.d < best.d) {
        best = candidate;
        bestLength = length;
      }
    }
  }
  return { x: best.q.x, y: best.q.y };
}
'''

EDITS = {
    CORE: [
        # UTF-8 safe data-points (mermaid-js/mermaid#8251)
        ('btoa(JSON.stringify(points))', UTF8_BTOA.format(v='points')),
        # #9076: helpers before resolveEdgeLabelPosition
        ('var resolveEdgeLabelPosition = /* @__PURE__ */ __name((edge, paths) => {',
         HELPERS + 'var resolveEdgeLabelPosition = /* @__PURE__ */ __name((edge, paths) => {'),
        # #9076: follow the drawn curve
        ('      x = updatedMid.x;\n      y = updatedMid.y;\n    }\n  }\n  return { x, y };\n}, "resolveEdgeLabelPosition");',
         '      x = updatedMid.x;\n      y = updatedMid.y;\n    }\n    return __zenumlFollowDrawnCurve({ x, y }, paths.updatedPath, paths.drawnPath, edge);\n  }\n  return { x, y };\n}, "resolveEdgeLabelPosition");'),
        # #9076: insertEdge returns the drawn path
        ('  paths.originalPath = edge.points;\n  return paths;\n}, "insertEdge");',
         '  paths.originalPath = edge.points;\n  paths.drawnPath = svgPath.node();\n  return paths;\n}, "insertEdge");'),
    ],
    MIN: [
        ('btoa(JSON.stringify(l))', UTF8_BTOA.format(v='l')),
        ('var pe=i((r,t)=>{let e=r.x,a=r.y;if(t?.updatedPath){',
         HELPERS + 'var pe=i((r,t)=>{let e=r.x,a=r.y;if(t?.updatedPath){'),
        ('else e=s.x,a=s.y}return{x:e,y:a}},"resolveEdgeLabelPosition")',
         'else e=s.x,a=s.y;return __zenumlFollowDrawnCurve({x:e,y:a},t.updatedPath,t.drawnPath,r)}return{x:e,y:a}},"resolveEdgeLabelPosition")'),
        ('b.originalPath=t.points,b},"insertEdge")',
         'b.originalPath=t.points,b.drawnPath=S.node(),b},"insertEdge")'),
    ],
}

out = {}
for path, edits in EDITS.items():
    src = path.read_text()
    for old, new in edits:
        n = src.count(old)
        if n != 1:
            sys.exit(f'{path.name}: anchor matched {n} times, expected 1: {old[:70]!r}')
        src = src.replace(old, new)
    out[path] = src
# The minified insertEdge must call its drawn path S: check it is the path element.
if 'S.attr("d")' not in out[MIN]:
    sys.exit('min chunk: svgPath is no longer named S')
for path, src in out.items():
    path.write_text(src)
    print('patched', path)
