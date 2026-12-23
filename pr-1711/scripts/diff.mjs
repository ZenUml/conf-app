import fs from 'node:fs'
const o = JSON.parse(fs.readFileSync('/tmp/core4153/surfaces.json')); const J = JSON.stringify
const top = (s) => s && ({ p: s.participants.map((x) => x.id), m: s.messages.map((m) => [m.kind, m.from, m.to, m.text].join(' ')), f: s.fragments, e: s.errors })
let same = 0
for (const [id, r] of Object.entries(o)) { const a = r['4.13.1'], b = r['4.15.3']; const d = []
  for (const s of ['page', 'fullscreen', 'editor', 'version', 'png']) { const x = a[s], y = b[s]; if (!x || !y) { d.push(s + ' MISSING'); continue }
    if (J(x) === J(y)) continue
    if (s === 'png') d.push(`png ${x} -> ${y}`)
    else if (x.texts) d.push(`${s} size ${x.size ?? x.vb} -> ${y.size ?? y.vb}` + (J(x.texts) === J(y.texts) ? '' : ` TEXT -[${x.texts.filter((t) => !y.texts.includes(t))}] +[${y.texts.filter((t) => !x.texts.includes(t))}] n ${x.texts.length}->${y.texts.length}`))
    else { const X = top(x), Y = top(y); d.push(`${s} ` + (J(X) === J(Y) ? 'same nodes+links, ' : `TOPOLOGY ${J(X)} => ${J(Y)}, `) + `size ${x.size}->${y.size}`) } }
  if (d.length) console.log(id + '\n   ' + d.join('\n   ')); else same++ }
console.log('identical in all surfaces:', same, 'of', Object.keys(o).length)
