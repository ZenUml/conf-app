#!/usr/bin/env node
// Browser self-test of the whole pipeline on synthetic diagrams only.
//
// 1. Renders fixtures/synthetic-corpus.json with the installed Mermaid.
// 2. Compares the render with itself: every diagram must grade "identical".
// 3. Seeds one fault at a time into a copy of the SVGs (edge removed, label
//    changed, node moved onto another, label box shrunk, messages reordered,
//    diagram made too wide to read...) and checks that the named check fires.
//
// Exits 1 on any failure. Needs Chromium from @playwright/test.
// usage: node scripts/mermaid-render-compare/selftest.mjs [--mermaid <package dir>] [--keep <dir>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const mermaidDir = opt('--mermaid') || path.join(repo, 'node_modules/mermaid');
const work = opt('--keep') || fs.mkdtempSync(path.join(os.tmpdir(), 'mermaid-render-compare-'));
const corpus = path.join(here, 'fixtures/synthetic-corpus.json');
const node = (script, ...a) => execFileSync(process.execPath, [path.join(here, script), ...a], { stdio: ['ignore', 'pipe', 'inherit'] }).toString();

node('render.mjs', '--corpus', corpus, '--out', work, '--arm', `base=${mermaidDir}`);

// Each fault: which diagram, a DOM mutation run in the page, and the check
// that must appear in the reasons (and the grade, when it is the deciding one).
const FAULTS = [
  { name: 'edge removed', id: 'flow', expect: 'edge_missing', grade: 'broken',
    mutate: () => { document.querySelector('path[data-id="L_check_err_0"]').remove(); } },
  { name: 'node text changed', id: 'flow', expect: 'node_text', grade: 'broken',
    mutate: () => { const g = [...document.querySelectorAll('g.node')].find((n) => n.id.includes('-save-')); g.querySelector('.nodeLabel').textContent = 'Save draft'; } },
  { name: 'node moved onto another', id: 'flow', expect: 'overlap', grade: 'broken',
    mutate: () => { const n = (k) => [...document.querySelectorAll('g.node')].find((g) => g.id.includes(`-${k}-`)); n('err').setAttribute('transform', n('save').getAttribute('transform')); } },
  { name: 'two ranks swapped', id: 'flow', expect: 'rank_order',
    mutate: () => { const n = (k) => [...document.querySelectorAll('g.node')].find((g) => g.id.includes(`-${k}-`)); const a = n('start'), b = n('done'); const t = a.getAttribute('transform'); a.setAttribute('transform', b.getAttribute('transform')); b.setAttribute('transform', t); } },
  { name: 'label box too small', id: 'flow', expect: 'text_clipped', grade: 'broken',
    mutate: () => { const g = [...document.querySelectorAll('g.node')].find((n) => n.id.includes('-save-')); const fo = g.querySelector('foreignObject'); fo.setAttribute('width', '30'); fo.firstElementChild.style.maxWidth = '30px'; fo.firstElementChild.style.width = '30px'; fo.firstElementChild.style.whiteSpace = 'nowrap'; } },
  { name: 'edge label moved off its line', id: 'flow', expect: 'edge_label_detached', grade: 'broken',
    mutate: () => { const l = document.querySelector('g.edgeLabel .label[data-id="L_check_save_0"]').parentElement; const t = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(l.getAttribute('transform')); l.setAttribute('transform', `translate(${+t[1] + 250}, ${+t[2]})`); } },
  { name: 'edge end moved off its node', id: 'flow', expect: 'edge_endpoint', grade: 'broken',
    mutate: () => { const p = document.querySelector('path[data-id="L_save_db_0"]'); p.setAttribute('d', p.getAttribute('d').replace(/L([\d.]+),([\d.]+)$/, (_m, x, y) => `L${+x + 200},${+y + 200}`)); } },
  { name: 'subgraph membership', id: 'flow', expect: 'group_membership', grade: 'broken',
    mutate: () => { const n = (k) => [...document.querySelectorAll('g.node')].find((g) => g.id.includes(`-${k}-`)); const c = document.querySelector('g.cluster rect'); const b = n('err').getBBox(); const t = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(n('err').getAttribute('transform')); c.setAttribute('x', Math.min(+c.getAttribute('x'), +t[1] + b.x - 5)); c.setAttribute('width', +c.getAttribute('width') + 400); } },
  { name: 'diagram too wide to read', id: 'flow', expect: 'font_too_small', grade: 'layout',
    mutate: () => { const s = document.querySelector('svg'); const v = s.viewBox.baseVal; s.setAttribute('viewBox', `${v.x} ${v.y} ${v.width * 6} ${v.height * 6}`); s.style.maxWidth = `${v.width * 6}px`; } },
  { name: 'messages reordered', id: 'seq', expect: 'message_order', grade: 'broken',
    mutate: () => {
      const L = document.querySelectorAll('.messageLine0, .messageLine1'), T = document.querySelectorAll('text.messageText');
      for (const a of ['data-from', 'data-to', 'class', 'marker-end']) { const x = L[0].getAttribute(a); L[0].setAttribute(a, L[1].getAttribute(a)); L[1].setAttribute(a, x); }
      const t = T[0].textContent; T[0].textContent = T[1].textContent; T[1].textContent = t;
    } },
  { name: 'participant renamed', id: 'seq', expect: 'node_missing', grade: 'broken',
    mutate: () => { for (const t of document.querySelectorAll('text.actor')) if (t.textContent.trim() === 'API') t.textContent = 'Gateway'; } },
  { name: 'transition label lost', id: 'state', expect: 'edge_label', grade: 'broken',
    mutate: () => { for (const s of document.querySelectorAll('g.edgeLabel span.edgeLabel')) if (s.textContent === 'submit') s.textContent = 'send'; } },
  { name: 'multiplicity lost', id: 'class', expect: 'edge_terminal', grade: 'broken',
    mutate: () => { const t = [...document.querySelectorAll('g.edgeTerminals')].find((x) => x.textContent.trim() === 'many'); t.remove(); } },
  { name: 'relationship cardinality changed', id: 'er', expect: 'edge_arrow', grade: 'broken',
    mutate: () => { const p = [...document.querySelectorAll('path[data-edge="true"]')][0]; p.setAttribute('marker-end', p.getAttribute('marker-end').replace('zeroOrMoreEnd', 'onlyOneEnd')); } },
  { name: 'pie slice redrawn (no label change)', id: 'pie', expect: 'geometry', grade: 'appearance',
    mutate: () => { const p = document.querySelector('path.pieCircle'); p.setAttribute('d', 'M0,0 L10,10 L0,20 Z'); } },
  { name: 'pie label lost', id: 'pie', expect: 'text_missing', grade: 'broken',
    mutate: () => { for (const t of document.querySelectorAll('text')) if (t.textContent === 'Chat') t.textContent = ''; } },
];

let failed = 0;
const report = (ok, msg) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); };

// Self-comparison: the noise floor of the framework itself.
node('analyze.mjs', '--a', path.join(work, 'base'), '--b', path.join(work, 'base'), '--out', path.join(work, 'self'), '--corpus', corpus);
const self = JSON.parse(fs.readFileSync(path.join(work, 'self/summary.json'), 'utf8'));
for (const r of self.rows) report(r.grade === 'identical', `self-compare ${r.id}: ${r.grade}`);

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [i, f] of FAULTS.entries()) {
  const dir = path.join(work, `fault${i}`);
  fs.mkdirSync(dir, { recursive: true });
  const svg = fs.readFileSync(path.join(work, 'base', f.id + '.svg'), 'utf8');
  await page.setContent(`<div id="host" style="width:1200px;padding:8px;display:inline-block">${svg}</div>`);
  try {
    await page.evaluate(`(${f.mutate.toString()})()`);
  } catch (e) {
    report(false, `${f.name}: mutation failed (${e.message.split('\n')[0]})`);
    continue;
  }
  fs.writeFileSync(path.join(dir, f.id + '.svg'), await page.evaluate(() => document.querySelector('#host svg').outerHTML));
  node('analyze.mjs', '--a', path.join(work, 'base'), '--b', dir, '--out', path.join(dir, 'out'), '--ids', f.id);
  const r = JSON.parse(fs.readFileSync(path.join(dir, 'out/reports', f.id + '.json'), 'utf8'));
  const checks = r.reasons.map((x) => x.check);
  report(checks.includes(f.expect) && (!f.grade || r.grade === f.grade), `${f.name}: grade ${r.grade}, checks ${[...new Set(checks)].join(', ')} (want ${f.expect}${f.grade ? ' / ' + f.grade : ''})`);
}
await browser.close();
console.log(failed ? `${failed} failed; output in ${work}` : `all passed; output in ${work}`);
process.exit(failed ? 1 : 0);
