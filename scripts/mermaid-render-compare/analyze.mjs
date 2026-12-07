#!/usr/bin/env node
// Compare two directories of rendered Mermaid SVGs (A = baseline, B = new) by
// structure, layout topology and readability, not by pixels.
//
// Each directory holds <id>.svg files and, optionally, the results.json that
// render.mjs writes ({ <id>: { ok, err } }). For every id this loads both SVGs
// in headless Chromium at a fixed display width, extracts a structure model
// from each (lib/extract.browser.js), grades the pair (lib/analysis.mjs), and
// writes:
//   <out>/reports/<id>.json   grade, reasons, structure/topology/readability diff, both models
//   <out>/shots/<id>.a.png, <id>.b.png   screenshots with the triggering checks marked
//   <out>/summary.json, <out>/index.html  type × grade table and the gallery
//
// Reports and screenshots contain the diagrams' text. Keep output made from
// customer diagrams out of the repository.
//
// usage: node scripts/mermaid-render-compare/analyze.mjs --a <dir> --b <dir> --out <dir>
//          [--label-a 11.17.2] [--label-b 12.4.1] [--width 1200] [--corpus <json>] [--ids flow,seq]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { grade, normaliseSvg } from './lib/analysis.mjs';
import { writeGallery } from './lib/gallery.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const dirA = opt('--a'), dirB = opt('--b'), out = opt('--out');
if (!dirA || !dirB || !out) {
  console.error('usage: analyze.mjs --a <dir> --b <dir> --out <dir> [--label-a A] [--label-b B] [--width 1200] [--corpus <json>] [--ids a,b]');
  process.exit(2);
}
const labelA = opt('--label-a', path.basename(dirA)), labelB = opt('--label-b', path.basename(dirB));
const width = Number(opt('--width', '1200'));
const corpus = opt('--corpus') ? JSON.parse(fs.readFileSync(opt('--corpus'), 'utf8')) : null;
const kindOf = new Map((corpus || []).map((d) => [String(d.id ?? d.n), d.kw ?? d.type]));

const readResults = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8')); } catch { return {}; } };
const resA = readResults(dirA), resB = readResults(dirB);
const svgIds = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4));
let ids = [...new Set([...Object.keys(resA), ...Object.keys(resB), ...svgIds(dirA), ...svgIds(dirB)])].sort();
if (opt('--ids')) ids = opt('--ids').split(',');

fs.mkdirSync(path.join(out, 'reports'), { recursive: true });
fs.mkdirSync(path.join(out, 'shots'), { recursive: true });
const extractor = fs.readFileSync(path.join(here, 'lib/extract.browser.js'), 'utf8');

function readSvg(dir, id) {
  const p = path.join(dir, id + '.svg');
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: width + 100, height: 900 }, deviceScaleFactor: 1 });

async function load(svg) {
  const page = await context.newPage();
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#fff"><div id="host" style="width:${width}px;padding:8px;display:inline-block;position:relative">${svg}</div></body></html>`);
  await page.evaluate(() => document.fonts.ready);
  await page.addScriptTag({ content: extractor });
  const model = await page.evaluate(() => window.__extractMermaidModel(document.querySelector('#host svg')));
  await verifyClips(page, model);
  return { page, model };
}

// Pixels that differ by more than this in a channel count as ink; fewer than
// CLIP_MIN_PIXELS of them is anti-aliasing at the clip edge, not cut text.
const CLIP_MIN_DELTA = 96;
const CLIP_MIN_PIXELS = 4;
async function inkDiff(page, a, b) {
  return page.evaluate(async ([a, b, min]) => {
    const load = async (b64) => {
      const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const x = c.getContext('2d');
      x.drawImage(bmp, 0, 0);
      return x.getImageData(0, 0, bmp.width, bmp.height).data;
    };
    const [p, q] = await Promise.all([load(a), load(b)]);
    let n = 0;
    for (let i = 0; i < p.length; i += 4) if (Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2])) > min) n++;
    return n;
  }, [a.toString('base64'), b.toString('base64'), CLIP_MIN_DELTA]);
}

// For each label whose geometry runs outside its clipping box, compare pixels
// with the clip on and off, at 1 user unit per pixel. Equal pixels mean
// nothing visible is cut off (the overrun was blank glyph advance).
async function verifyClips(page, model) {
  const labels = (model.texts || []).filter((l) => l.clipRef);
  if (!labels.length) return;
  const saved = await page.evaluate(() => {
    const svg = document.querySelector('#host svg');
    const vb = svg.viewBox.baseVal;
    const before = { style: svg.getAttribute('style'), width: svg.getAttribute('width'), host: document.getElementById('host').style.width };
    document.getElementById('host').style.width = 'auto';
    svg.setAttribute('style', `max-width:none;width:${vb.width}px;height:${vb.height}px`);
    svg.removeAttribute('width');
    return before;
  });
  for (const l of labels) {
    const sel = `[data-mrc-clip="${l.clipRef}"]`;
    const rect = await page.evaluate((sel) => {
      const fo = document.querySelector(sel);
      const r = fo.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(fo);
      const u = range.getBoundingClientRect();
      const x = Math.min(r.left, u.left) - 4, y = Math.min(r.top, u.top) - 4;
      return { x: Math.max(0, x + scrollX), y: Math.max(0, y + scrollY), width: Math.max(r.right, u.right) - x + 8, height: Math.max(r.bottom, u.bottom) - y + 8 };
    }, sel);
    // Backgrounds of the label would also spill out; compare text ink only.
    await page.evaluate((sel) => {
      const st = document.createElement('style');
      st.id = 'mrc-clip-style';
      st.textContent = `${sel}, ${sel} * { background: transparent !important; box-shadow: none !important; }`;
      document.head.appendChild(st);
    }, sel);
    const shot = () => page.screenshot({ clip: rect, fullPage: true });
    const clipped = await shot();
    await page.evaluate((sel) => { document.querySelector(sel).style.overflow = 'visible'; }, sel);
    const free = await shot();
    await page.evaluate((sel) => { document.querySelector(sel).style.overflow = ''; document.getElementById('mrc-clip-style').remove(); }, sel);
    l.clipVisible = clipped.equals(free) ? false : (await inkDiff(page, clipped, free)) >= CLIP_MIN_PIXELS;
  }
  await page.evaluate((b) => {
    const svg = document.querySelector('#host svg');
    if (b.style == null) svg.removeAttribute('style'); else svg.setAttribute('style', b.style);
    if (b.width != null) svg.setAttribute('width', b.width);
    document.getElementById('host').style.width = b.host;
  }, saved);
}

// Draw marks in SVG user units on top of the page, then screenshot the host.
async function shoot(page, marks, file) {
  await page.evaluate((marks) => {
    const svg = document.querySelector('#host svg');
    const host = document.getElementById('host');
    const c = svg.getScreenCTM(), h = host.getBoundingClientRect();
    const s = Math.hypot(c.a, c.b);
    const ox = c.e - h.left, oy = c.f - h.top, vx = 0, vy = 0;
    for (const m of marks) {
      const d = document.createElement('div');
      const pad = m.point ? 7 : 2;
      const x = m.point ? m.point.x : m.box.x, y = m.point ? m.point.y : m.box.y;
      const w = m.point ? 0 : m.box.w, hh = m.point ? 0 : m.box.h;
      Object.assign(d.style, {
        position: 'absolute', left: ox + (x - vx) * s - pad + 'px', top: oy + (y - vy) * s - pad + 'px',
        width: w * s + 2 * pad + 'px', height: hh * s + 2 * pad + 'px', boxSizing: 'border-box',
        border: `3px ${m.dashed ? 'dashed' : 'solid'} ${m.color}`, borderRadius: m.point ? '50%' : '3px', pointerEvents: 'none',
        background: m.color + '22',
      });
      if (m.tag) {
        const t = document.createElement('span');
        t.textContent = m.tag;
        Object.assign(t.style, { position: 'absolute', left: '-3px', top: '-18px', font: 'bold 11px sans-serif', color: '#fff', background: m.color, padding: '0 3px', whiteSpace: 'nowrap' });
        d.appendChild(t);
      }
      host.appendChild(d);
    }
  }, marks);
  await page.locator('#host').screenshot({ path: file });
}

const RED = '#de350b', ORANGE = '#ff8b00', GREY = '#6b778c', GREEN = '#00875a';
function marksFor(side, r, A, B) {
  const marks = [];
  const model = side === 'a' ? A : B;
  const boxOf = (key) => model && model.nodes && (model.nodes.find((n) => n.key === key) || {}).box;
  const issueMarks = (list, color, dashed, prefix) => {
    for (const i of list) {
      for (const b of i.boxes || []) if (b) marks.push({ box: b, color, dashed, tag: prefix + i.check });
      for (const p of i.points || []) if (p) marks.push({ point: p, color, dashed, tag: prefix + i.check });
    }
  };
  if (!r.readability) return marks;
  if (side === 'b') {
    issueMarks(r.readability.preexisting, GREY, true, 'old ');
    issueMarks(r.readability.new, RED, false, '');
    for (const t of r.topology) for (const k of t.nodes || []) { const b = boxOf(k); if (b) marks.push({ box: b, color: ORANGE, tag: t.check }); }
    for (const t of r.topology) for (const b of t.boxes || []) marks.push({ box: b, color: ORANGE, tag: t.check });
    for (const d of r.structure.diffs) { const b = d.node && boxOf(d.node); if (b && d.check !== 'node_missing') marks.push({ box: b, color: RED, tag: d.check }); }
  } else {
    issueMarks(r.readability.fixed, GREEN, true, 'fixed ');
    for (const t of r.topology) for (const k of t.nodes || []) { const b = boxOf(k); if (b) marks.push({ box: b, color: ORANGE, dashed: true, tag: t.check }); }
    for (const t of r.topology) for (const b of t.boxesA || []) marks.push({ box: b, color: ORANGE, dashed: true, tag: t.check });
    for (const d of r.structure.diffs) { const b = d.node && boxOf(d.node); if (b) marks.push({ box: b, color: RED, dashed: true, tag: d.check }); }
  }
  return marks;
}

const rows = [];
let next = 0;
async function worker() {
  while (next < ids.length) {
    const id = ids[next++];
    const svgA = readSvg(dirA, id), svgB = readSvg(dirB, id);
    const okA = !!svgA && resA[id]?.ok !== false, okB = !!svgB && resB[id]?.ok !== false;
    let la = null, lb = null;
    try {
      if (okA) la = await load(svgA);
      if (okB) lb = await load(svgB);
      const identicalSvg = okA && okB ? normaliseSvg(svgA) === normaliseSvg(svgB) : false;
      const r = grade({ okA, okB, errA: resA[id]?.err || (svgA ? '' : 'no SVG'), errB: resB[id]?.err || (svgB ? '' : 'no SVG'), A: la?.model, B: lb?.model, identicalSvg });
      const type = kindOf.get(id) || lb?.model?.type || la?.model?.type || 'unknown';
      if (la) await shoot(la.page, marksFor('a', r, la.model, lb?.model), path.join(out, 'shots', id + '.a.png'));
      if (lb) await shoot(lb.page, marksFor('b', r, la?.model, lb.model), path.join(out, 'shots', id + '.b.png'));
      const report = { id, type, labelA, labelB, width, grade: r.grade, reasons: r.reasons, structure: r.structure, topology: r.topology, readability: r.readability, identicalSvg, models: { a: la?.model ?? null, b: lb?.model ?? null } };
      fs.writeFileSync(path.join(out, 'reports', id + '.json'), JSON.stringify(report, null, 1));
      rows.push({ id, type, extractor: lb?.model?.extractor || la?.model?.extractor || null, grade: r.grade, reasons: r.reasons, metrics: r.readability ? { a: r.readability.a, b: r.readability.b } : null, preexisting: r.readability ? r.readability.preexisting.length : 0, fixed: r.readability ? r.readability.fixed.length : 0 });
    } catch (e) {
      rows.push({ id, type: kindOf.get(id) || 'unknown', grade: 'broken', reasons: [{ level: 'broken', check: 'analysis_error', detail: String(e && e.message || e).slice(0, 300) }] });
    } finally {
      await la?.page.close();
      await lb?.page.close();
    }
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);
await browser.close();
rows.sort((a, b) => a.id.localeCompare(b.id));
const summary = writeGallery(out, { labelA, labelB, width, rows });
console.log(`${labelA} vs ${labelB}: ${rows.length} diagrams`, JSON.stringify(summary.totals));
