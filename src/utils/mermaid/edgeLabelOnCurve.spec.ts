import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

// Mermaid 12.1.0 to 12.4.1 leave a flowchart edge label where the layout put it.
// dagre puts it on a vertex of the edge's route, and the default `basis` curve
// cuts the corner at a bend, so at a sharp bend the label floats tens of units
// beside its line and readers cannot tell which line it names.
//
// patches/mermaid@12.4.1.patch carries the upstream fix (mermaid-js/mermaid
// #9076, issue #9075) into both runtime builds: resolveEdgeLabelPosition moves
// the label towards the drawn curve, and insertEdge hands it the drawn path.
// These cases are the upstream unit cases, run against the shipped dist code.
// Remove this spec with the patch hunks once a Mermaid release contains #9076.

type Point = { x: number; y: number };
type PathLike = { getTotalLength(): number; getPointAtLength(d: number): Point };
type Resolve = (
  edge: Point & { width?: number; height?: number },
  paths: { originalPath?: Point[]; updatedPath?: Point[]; drawnPath?: unknown },
) => Point;

const mermaidDist = join(
  dirname(createRequire(import.meta.url).resolve('mermaid/package.json')),
  'dist',
);

// The production viewer loads the esm.min build (dist/vendor/mermaid);
// specs and anything importing 'mermaid' resolve mermaid.core. Both must carry the fix.
const RUNTIME_CHUNK_DIRS = ['chunks/mermaid.esm.min', 'chunks/mermaid.core'];

function chunksOf(dir: string) {
  const full = join(mermaidDist, dir);
  return readdirSync(full)
    .filter((name) => name.endsWith('.mjs'))
    .map((name) => ({ file: join(full, name), source: readFileSync(join(full, name), 'utf8') }));
}

// Minified exports keep their real name through Mermaid's __name helper.
async function resolveEdgeLabelPositionIn(dir: string): Promise<Resolve> {
  const chunk = chunksOf(dir).find(({ source }) => source.includes('"resolveEdgeLabelPosition"'));
  if (!chunk) throw new Error(`no chunk in ${dir} defines resolveEdgeLabelPosition`);
  const mod: Record<string, unknown> = await import(/* @vite-ignore */ pathToFileURL(chunk.file).href);
  const fn = Object.values(mod).find(
    (value) => typeof value === 'function' && value.name === 'resolveEdgeLabelPosition',
  );
  if (!fn) throw new Error(`${chunk.file} does not export resolveEdgeLabelPosition`);
  return fn as Resolve;
}

/**
 * A stand-in for the drawn `<path>` of a d3 `curveBasis` line through `points`
 * (same segments d3 emits), sampled the way a browser measures an
 * SVGPathElement. jsdom has no path geometry.
 */
function basisPath(points: Point[]): PathLike {
  const samples: Point[] = [points[0]];
  let last = points[0];
  const lineTo = (p: Point) => {
    for (let t = 1; t <= 50; t++) {
      samples.push({ x: last.x + ((p.x - last.x) * t) / 50, y: last.y + ((p.y - last.y) * t) / 50 });
    }
    last = p;
  };
  const bezierTo = (c1: Point, c2: Point, p: Point) => {
    const p0 = last;
    for (let t = 1; t <= 50; t++) {
      const s = t / 50;
      const u = 1 - s;
      samples.push({
        x: u * u * u * p0.x + 3 * u * u * s * c1.x + 3 * u * s * s * c2.x + s * s * s * p.x,
        y: u * u * u * p0.y + 3 * u * u * s * c1.y + 3 * u * s * s * c2.y + s * s * s * p.y,
      });
    }
    last = p;
  };
  const basis = (p0: Point, p1: Point, p: Point) =>
    bezierTo(
      { x: (2 * p0.x + p1.x) / 3, y: (2 * p0.y + p1.y) / 3 },
      { x: (p0.x + 2 * p1.x) / 3, y: (p0.y + 2 * p1.y) / 3 },
      { x: (p0.x + 4 * p1.x + p.x) / 6, y: (p0.y + 4 * p1.y + p.y) / 6 },
    );
  for (let i = 2; i < points.length; i++) {
    if (i === 2) lineTo({ x: (5 * points[0].x + points[1].x) / 6, y: (5 * points[0].y + points[1].y) / 6 });
    basis(points[i - 2], points[i - 1], points[i]);
  }
  const n = points.length;
  basis(points[n - 2], points[n - 1], points[n - 1]);
  lineTo(points[n - 1]);

  const lengths = [0];
  for (let i = 1; i < samples.length; i++) {
    lengths.push(lengths[i - 1] + Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y));
  }
  return {
    getTotalLength: () => lengths[lengths.length - 1],
    getPointAtLength(distance) {
      const i = lengths.findIndex((l) => l >= distance);
      return samples[i === -1 ? samples.length - 1 : i];
    },
  };
}

const distanceToPath = (point: Point, path: PathLike) => {
  let best = Infinity;
  const total = path.getTotalLength();
  for (let d = 0; d <= total; d += 0.25) {
    const p = path.getPointAtLength(d);
    best = Math.min(best, Math.hypot(p.x - point.x, p.y - point.y));
  }
  return best;
};

// dagre puts the label on its own vertex. Here that vertex is the tip of a sharp
// bend, which a basis curve cuts: it passes (p0 + 4·p1 + p2) / 6 = (-40, 50).
const bent: Point[] = [
  { x: 0, y: 0 },
  { x: -60, y: 50 },
  { x: 0, y: 100 },
];

describe.each(RUNTIME_CHUNK_DIRS)('%s resolveEdgeLabelPosition keeps the label on the drawn curve', (dir) => {
  it('moves a label that sits on a bend vertex onto the curve that cuts the bend', async () => {
    const resolve = await resolveEdgeLabelPositionIn(dir);
    const path = basisPath(bent);
    const { x, y } = resolve({ x: -60, y: 50 }, { originalPath: bent, updatedPath: bent, drawnPath: path });
    expect(distanceToPath({ x, y }, path)).toBeLessThan(1);
    expect(x).toBeCloseTo(-40, 0);
    expect(y).toBeCloseTo(50, 0);
  });

  it('moves a label of known size only until the curve crosses its middle', async () => {
    const resolve = await resolveEdgeLabelPositionIn(dir);
    // A 40 × 20 label: the curve must pass within 10 × 5 of its centre.
    const { x, y } = resolve(
      { x: -60, y: 50, width: 40, height: 20 },
      { originalPath: bent, updatedPath: bent, drawnPath: basisPath(bent) },
    );
    expect(x).toBeGreaterThan(-60);
    expect(x).toBeLessThanOrEqual(-40 - 10 + 1);
    expect(y).toBeCloseTo(50, 0);
  });

  it('keeps a label that the layout put beside a straight stretch of its line', async () => {
    const resolve = await resolveEdgeLabelPositionIn(dir);
    const straight: Point[] = [
      { x: 0, y: 0 },
      { x: 0, y: 50 },
      { x: 0, y: 100 },
    ];
    const { x, y } = resolve(
      { x: 30, y: 50 },
      { originalPath: straight, updatedPath: straight, drawnPath: basisPath(straight) },
    );
    expect(x).toBeCloseTo(30, 1);
    expect(y).toBeCloseTo(50, 1);
  });

  it('keeps the layout position when no drawn path can be measured', async () => {
    const resolve = await resolveEdgeLabelPositionIn(dir);
    expect(resolve({ x: -60, y: 50 }, { originalPath: bent, updatedPath: bent, drawnPath: {} })).toEqual({
      x: -60,
      y: 50,
    });
    expect(resolve({ x: -60, y: 50 }, { originalPath: bent, updatedPath: bent })).toEqual({ x: -60, y: 50 });
  });

  it('insertEdge hands the drawn path to the label placement', () => {
    // Without it the fix above has no path to measure and changes nothing.
    // A browser render (Storybook MermaidEdgeLabelOnCurve) proves it end to end.
    const writers = chunksOf(dir).filter(({ source }) => /\.drawnPath\s*=\s*[\w$]+\.node\(\)/.test(source));
    expect(writers).toHaveLength(1);
  });
});
