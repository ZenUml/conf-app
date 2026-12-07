// Gallery and summary for one analyze.mjs run, plus a side-by-side summary of
// several runs (compare.mjs). Pure string building; writes files only in
// writeGallery / writeCombined.
import fs from 'node:fs';
import path from 'node:path';
import { GRADES, GRADE_LABEL } from './analysis.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Type × grade counts. */
export function summarise(rows) {
  const byType = new Map();
  const totals = Object.fromEntries(GRADES.map((g) => [g, 0]));
  for (const r of rows) {
    if (!byType.has(r.type)) byType.set(r.type, Object.fromEntries(GRADES.map((g) => [g, 0])));
    byType.get(r.type)[r.grade]++;
    totals[r.grade]++;
  }
  const types = [...byType.entries()].sort((a, b) => sum(b[1]) - sum(a[1]) || a[0].localeCompare(b[0]));
  return { types: types.map(([type, c]) => ({ type, ...c, total: sum(c) })), totals: { ...totals, total: rows.length } };
}
const sum = (c) => GRADES.reduce((a, g) => a + c[g], 0);

/** The checks that decided the grade, one line each, most severe first. */
export function deciding(row) {
  return row.reasons.filter((r) => r.level === row.grade);
}

const CSS = `:root{--bg:#fff;--fg:#172b4d;--mut:#5e6c84;--bd:#dfe1e6;--head:#f4f5f7;--broken:#de350b;--layout:#ff8b00;--appearance:#0065ff;--identical:#36b37e}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#1d2125;--fg:#dee4ea;--mut:#9fadbc;--bd:#38414a;--head:#22272b}}
:root[data-theme="dark"]{--bg:#1d2125;--fg:#dee4ea;--mut:#9fadbc;--bd:#38414a;--head:#22272b}
body{font:14px/1.45 -apple-system,Segoe UI,sans-serif;background:var(--bg);color:var(--fg);margin:0 16px 40px}
table{border-collapse:collapse;margin:8px 0 16px}td,th{border:1px solid var(--bd);padding:3px 8px;text-align:right}th{background:var(--head)}td:first-child,th:first-child{text-align:left}tr.all td{font-weight:700;background:var(--head)}
.card{border:1px solid var(--bd);border-left:6px solid var(--identical);margin:14px 0;padding:8px 12px}.card.broken{border-left-color:var(--broken)}.card.layout{border-left-color:var(--layout)}.card.appearance{border-left-color:var(--appearance)}
.card h3{margin:2px 0}.g{font-size:12px;color:#fff;border-radius:3px;padding:1px 6px;margin-left:6px}.g.broken{background:var(--broken)}.g.layout{background:var(--layout)}.g.appearance{background:var(--appearance)}.g.identical{background:var(--identical)}
.m{color:var(--mut);margin:4px 0}.why li{margin:2px 0}.why code{font-size:12px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:8px}.pair img{max-width:100%;border:1px solid var(--bd);background:#fff}
summary{cursor:pointer;color:var(--mut)}.legend span{display:inline-block;margin-right:12px}.sw{display:inline-block;width:12px;height:12px;vertical-align:-2px;margin-right:4px;border:2px solid}`;

export function galleryHtml({ labelA, labelB, width, rows }) {
  const s = summarise(rows);
  const order = Object.fromEntries(GRADES.map((g, i) => [g, i]));
  const sorted = [...rows].sort((a, b) => order[a.grade] - order[b.grade] || a.type.localeCompare(b.type) || a.id.localeCompare(b.id));
  const head = `<tr><th>Type</th><th>Total</th>${GRADES.map((g) => `<th>${esc(GRADE_LABEL[g])}</th>`).join('')}</tr>`;
  const body = s.types.map((t) => `<tr><td>${esc(t.type)}</td><td>${t.total}</td>${GRADES.map((g) => `<td>${t[g] || ''}</td>`).join('')}</tr>`).join('')
    + `<tr class="all"><td>ALL</td><td>${s.totals.total}</td>${GRADES.map((g) => `<td>${s.totals[g]}</td>`).join('')}</tr>`;
  const cards = sorted.map((r) => {
    const why = deciding(r);
    const rest = r.reasons.filter((x) => x.level !== r.grade);
    const li = (x) => `<li><code>${esc(x.check)}</code> ${esc(x.detail)}</li>`;
    const m = r.metrics;
    const met = m ? `effective median font ${m.a.fontMedianPx ?? '–'} → ${m.b.fontMedianPx ?? '–'} px · aspect ${m.a.aspect} → ${m.b.aspect}` : '';
    return `<section class="card ${r.grade}" id="${esc(r.id)}"><h3>${esc(r.id)} · ${esc(r.type)}<span class="g ${r.grade}">${esc(GRADE_LABEL[r.grade])}</span></h3>
<p class="m">extractor ${esc(r.extractor || '–')} · ${met} · issues already in ${esc(labelA)}: ${r.preexisting ?? 0} · fixed in ${esc(labelB)}: ${r.fixed ?? 0} · <a href="reports/${esc(r.id)}.json">report JSON</a></p>
${why.length ? `<ul class="why">${why.slice(0, 12).map(li).join('')}${why.length > 12 ? `<li>… ${why.length - 12} more in the report</li>` : ''}</ul>` : ''}
${rest.length ? `<details><summary>${rest.length} lower-level findings</summary><ul class="why">${rest.slice(0, 30).map(li).join('')}</ul></details>` : ''}
<details ${r.grade === 'identical' ? '' : 'open'}><summary>${esc(labelA)} | ${esc(labelB)}</summary><div class="pair"><img loading="lazy" src="shots/${esc(r.id)}.a.png" alt="${esc(labelA)}"><img loading="lazy" src="shots/${esc(r.id)}.b.png" alt="${esc(labelB)}"></div></details></section>`;
  }).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mermaid Structural Compare</title><style>${CSS}</style></head><body>
<h1>${esc(labelA)} vs ${esc(labelB)}: structural comparison</h1>
<p>${rows.length} diagrams, displayed at ${width}px. Grades come from structure, layout topology and readability checks on the rendered SVG, not from pixel differences. A readability issue counts only when it is new in ${esc(labelB)}; issues already present in ${esc(labelA)} are listed but do not lower the grade.</p>
<table>${head}${body}</table>
<p class="legend"><span><i class="sw" style="border-color:#de350b"></i>new issue or structural change</span><span><i class="sw" style="border-color:#ff8b00"></i>layout order changed</span><span><i class="sw" style="border-color:#6b778c;border-style:dashed"></i>issue already in ${esc(labelA)}</span><span><i class="sw" style="border-color:#00875a;border-style:dashed"></i>issue fixed in ${esc(labelB)}</span></p>
${cards}</body></html>`;
}

export function writeGallery(out, run) {
  const s = summarise(run.rows);
  fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ labelA: run.labelA, labelB: run.labelB, width: run.width, ...s, rows: run.rows }, null, 1));
  fs.writeFileSync(path.join(out, 'index.html'), galleryHtml(run));
  return s;
}

/** Several runs (each a summary.json) side by side: one table, one column group per run. */
export function combinedHtml(runs) {
  const types = [...new Set(runs.flatMap((r) => r.types.map((t) => t.type)))];
  const cell = (run, type, g) => { const t = run.types.find((x) => x.type === type); return t ? t[g] || '' : ''; };
  const head1 = `<tr><th rowspan=2>Type</th>${runs.map((r) => `<th colspan=${GRADES.length}>${esc(r.labelA)} vs ${esc(r.labelB)}</th>`).join('')}</tr>`;
  const head2 = `<tr>${runs.map(() => GRADES.map((g) => `<th>${esc(GRADE_LABEL[g])}</th>`).join('')).join('')}</tr>`;
  const body = types.map((t) => `<tr><td>${esc(t)}</td>${runs.map((r) => GRADES.map((g) => `<td>${cell(r, t, g)}</td>`).join('')).join('')}</tr>`).join('')
    + `<tr class="all"><td>ALL</td>${runs.map((r) => GRADES.map((g) => `<td>${r.totals[g]}</td>`).join('')).join('')}</tr>`;
  const ids = [...new Set(runs.flatMap((r) => r.rows.map((x) => x.id)))].sort();
  const per = ids.map((id) => `<tr><td>${esc(id)}</td><td>${esc((runs[0].rows.find((x) => x.id === id) || {}).type)}</td>${runs.map((r) => { const x = r.rows.find((y) => y.id === id); return `<td style="text-align:left"><a href="${esc(r.dir)}/index.html#${esc(id)}"><span class="g ${x ? x.grade : ''}">${x ? esc(GRADE_LABEL[x.grade]) : '–'}</span></a> ${x ? esc(deciding(x).map((d) => d.check).filter((c, j, a) => a.indexOf(c) === j).join(', ')) : ''}</td>`; }).join('')}</tr>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mermaid Compare Summary</title><style>${CSS}</style></head><body>
<h1>Side-by-side summary</h1><table>${head1}${head2}${body}</table>
<h2>Per diagram</h2><table><tr><th>Id</th><th>Type</th>${runs.map((r) => `<th>${esc(r.labelB)}</th>`).join('')}</tr>${per}</table></body></html>`;
}

export function writeCombined(out, runs) {
  fs.writeFileSync(path.join(out, 'index.html'), combinedHtml(runs));
}
