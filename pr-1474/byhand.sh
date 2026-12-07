#!/bin/bash
# usage: byhand.sh <label>: FlowchartTryByHand, put caret in "Decide", screenshot; then dblclick "Stadium", screenshot
L=$1; S=$(dirname "$0"); O=$S/evidence-$L; mkdir -p $O; A="agent-browser --session sb1299"
$A open "http://localhost:6016/iframe.html?id=editor-diagram-mermaidinlineedit--flowchart-try-by-hand&viewMode=story" >/dev/null
for i in $(seq 1 30); do r=$($A eval "!!document.querySelector('.mie-enabled svg[aria-roledescription=\"flowchart-v2\"]')"); [ "$r" = true ] && break; sleep 1; done
echo "editable=$r"
$A eval "(async () => { const m = await import(new URL('vendor/mermaid/mermaid.esm.min.mjs', document.baseURI).href); const d = await m.default.mermaidAPI.getDiagramFromText('info'); return JSON.stringify({ version: d.db.getVersion(), layout: m.default.mermaidAPI.getConfig().layout }) })()"
xy=$($A eval "(() => { const w = document.createTreeWalker(document.querySelector('.cm-content'), NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const i = n.data.indexOf('Decide'); if (i >= 0) { const r = document.createRange(); r.setStart(n, i + 2); r.setEnd(n, i + 3); const b = r.getBoundingClientRect(); return Math.round(b.left + 1) + ' ' + Math.round(b.top + b.height / 2) } } })()" | tr -d '"')
$A mouse move $xy >/dev/null; $A mouse down >/dev/null; $A mouse up >/dev/null
sleep 1; $A screenshot $O/byhand-caret-decide.png >/dev/null
ring=$($A eval "!!document.querySelector('[data-testid=\"mermaid-source-selection-ring\"]')"); echo "caret ring=$ring"
xy=$($A eval "(() => { const el = [...document.querySelectorAll('#workspace-right g.node span.nodeLabel')].find(e => e.textContent.trim() === 'Stadium'); const b = el.getBoundingClientRect(); return Math.round(b.left + b.width / 2) + ' ' + Math.round(b.top + b.height / 2) })()" | tr -d '"')
$A mouse move $xy >/dev/null; $A eval "(() => { const [x, y] = '$xy'.split(' ').map(Number); const t = document.elementFromPoint(x, y); for (const type of ['mousedown','mouseup','click','mousedown','mouseup','click','dblclick']) t.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, detail: type === 'dblclick' ? 2 : 1 })); return t.tagName })()" >/dev/null
lay=$($A eval "!!document.querySelector('[data-testid=\"mermaid-inline-edit-layer\"]')"); echo "edit layer=$lay"
$A screenshot $O/byhand-dblclick-stadium.png >/dev/null
