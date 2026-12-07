# Mermaid render comparison (structure, not pixels)

Use this before a Mermaid upgrade or a Mermaid config change. It renders the
same diagrams with two Mermaid builds through the app's own `loadMermaid` +
`renderMermaid`, then compares what each SVG **means** and whether it is still
**readable**. A diagram that only got bigger or changed colour is not reported
as broken; a diagram that lost an edge or now has overlapping labels is.

Pixel differences are not used. They called a diagram "very different" when it
was only narrower, because the SVG scales to the container width and every
pixel moves.

```
corpus.json ──render.mjs──▶ out/<arm>/<id>.svg ──┐
                                                  ├─ analyze.mjs ─▶ reports/<id>.json
                     (baseline arm A, new arm B) ─┘                 shots/<id>.{a,b}.png (marked)
                                                                   index.html + summary.json
several analyze runs ──combine.mjs──▶ index.html (runs side by side)
```

## Grades

| Grade | Meaning | Triggered by (check names in the report) |
|---|---|---|
| **坏了 Broken** | The new render is wrong or hard to read in a way the old one was not. | `render_error`; `node_missing`, `node_extra`, `node_text`; `edge_missing`, `edge_extra` (who connects to whom), `edge_label`, `edge_line`, `edge_arrow`, `edge_terminal`; `group_missing`, `group_extra`, `group_membership`; `message_order`, `block_missing`, `block_extra`; `text_missing`, `text_extra`; a **new** `text_clipped`, `text_overflow`, `overlap`, `edge_label_detached` or `edge_endpoint` |
| **布局变了 Layout changed** | Same structure, but the arrangement changed or it became too small to read. | `flow_direction`, `rank_order` (an edge now points the other way, or turned 90°), `cross_order` (nodes on one rank, or sequence participants, swapped sides), `edge_label_moved` (an edge label slid far along its line), `font_too_small` |
| **外观变了 Appearance changed** | Structure, topology and readability are fine; only looks differ. | `size`, `geometry`, `svg_differs`, `node_shape`, `note_connector_style`, `render_fixed` |
| **一致 Identical** | Same structure; every label, node, edge end and drawn shape box within 0.5 units; and the same markup apart from random ids and path data. | – |

Every report lists all triggered checks with their level, so a broken diagram
also shows its layout and appearance changes.

**Readability issues count only when they are new.** Each check runs on both
renders; an issue present in both is "already in A" and does not lower the
grade. One that only A has is "fixed in B". The gallery marks new issues red,
old ones grey dashed and fixed ones green dashed.

## What is extracted from the SVG

The model comes from the rendered SVG only, never from the source.

| Diagram | Extractor | Elements |
|---|---|---|
| flowchart, state, class, ER | `graph` | nodes (id, text, shape, box, outline), edges (ends from the edge id, checked against geometry; label, line type, arrow markers), groups/subgraphs (title, members by containment), class multiplicities |
| sequence | `sequence` | participants (name, text, box, x), messages (from, to, text, line, arrow, order), loop/alt/opt labels and notes |
| all others | `generic` | every text label (multiset compare, clip and overlap checks) |

`generic` means structure is only compared as text; a `一致` there says less
than for the other three. The report says which extractor ran.

## Check details and thresholds

All lengths are SVG user units unless stated. Defaults are in
`lib/analysis.mjs` (`DEFAULTS`).

| Check | Rule |
|---|---|
| `text_clipped` | The label's glyph box runs more than 1.5 units outside the `foreignObject` that clips it, **and** a pixel test (clip on vs off, 1 unit per pixel) shows visible ink was cut. Glyph boxes include side bearings (for example the blank half of a full-width bracket), so geometry alone over-reports. |
| `text_overflow` | A node label extends more than 3 units outside the node box. |
| `overlap` | Node/node and label/node: the intersection exceeds 2×2 units and at least 15% of it lies inside the node's drawn outline (so a label in the empty corner of a diamond's bounding box does not count). Label/label: the intersection is deeper than 25% of the smaller label (line boxes include line spacing). |
| `edge_label_detached` | An edge label is further from its own edge line than 12 units and 1.5 × the label height, so a reader cannot tell which line it names. |
| `edge_endpoint` | An edge end is more than 24 units from any node, or nearest to a node other than the two its id names. 24 covers arrow markers (a class composition diamond is about 18). Sequence: a message end is more than 20 units from its participant's lifeline. |
| `rank_order` | For each edge in both renders: the target is now behind the source along the edge's old direction, or the edge turned from clearly vertical to clearly horizontal (or back). "Clearly" = the major axis is at least twice the minor. Moves under 10 units count as level. |
| `cross_order` | Two nodes on the same rank in both renders swapped sides. |
| `edge_label_moved` | For each labelled edge in both renders (matched by ends, label and occurrence): the label centre's position along its own line, as a share of the line's length, changed by at least 25% **and** that slide is at least 5% of the new diagram's larger viewBox side. Catches a label that stays on its line but moved from the middle to near one end, which `edge_label_detached` and `geometry` do not grade as a layout change. |
| `flow_direction` | The most common clear edge direction (≥ 60% of edges) changed. |
| `font_too_small` | Median effective font size at the display width is below 9 px **and** below 90% of the baseline's. Effective size = CSS font size × the SVG's on-screen scale. |

## Usage

### 1. Build the arms

An arm is a Mermaid package folder that contains `dist/`. The installed one is
`node_modules/mermaid` (with the app's pnpm patch applied). For a new version:

```bash
mkdir -p /tmp/mm-arms/12.4.1 && cd /tmp/mm-arms/12.4.1
npm pack mermaid@12.4.1 && tar xzf mermaid-12.4.1.tgz   # creates ./package
# Apply the app's patch (patches/mermaid@<current>.patch), or a port of it if
# the chunk names changed: it replaces btoa(JSON.stringify(points)) with a
# UTF-8 safe encoding. Check with: grep -c TextEncoder package/dist/chunks/mermaid.esm.min/*.mjs
```

### 2. Get a corpus

A JSON array of `{ "id": "...", "code": "<mermaid source>" }` (`kw` is used
as the type label in the summary when present). The synthetic corpus in
`fixtures/` is safe to share. **Customer diagrams stay on the local machine**:
reports and screenshots contain their text, so keep every output directory
outside the repository.

### 3. Render, analyse, combine

```bash
S=scripts/mermaid-render-compare
OUT=/tmp/mm-compare            # outside the repo
$S/render.mjs --corpus corpus.json --out $OUT/svg \
  --arm base=node_modules/mermaid \
  --arm next=/tmp/mm-arms/12.4.1/package \
  --arm next-classic=/tmp/mm-arms/12.4.1/package,$S/configs/classic-look.json
$S/analyze.mjs --a $OUT/svg/base --b $OUT/svg/next --out $OUT/next --label-a 11.17.2 --label-b 12.4.1 --corpus corpus.json
$S/analyze.mjs --a $OUT/svg/base --b $OUT/svg/next-classic --out $OUT/next-classic --label-a 11.17.2 --label-b "12.4.1 classic" --corpus corpus.json
$S/combine.mjs --out $OUT next next-classic
open $OUT/index.html
```

(Run each with `node` if the files are not executable.) Options:
`analyze.mjs --width 1200` sets the display width (default 1200 px, the width
the previous comparison used); `--ids a,b` limits the run.

**Noise floor first.** Render the baseline twice and analyse it against
itself; everything must grade `一致`. If not, the framework or the render is
not deterministic and the other results cannot be trusted.

### 4. Read the results

Start at the type × grade table, then the `坏了` and `布局变了` cards. Each card
lists the deciding checks; the JSON report has both models, all issues with
their boxes, and the topology changes.

## Config override files

`configs/classic-look.json` keeps Mermaid 12 drawing like 11. It is merged one
level deep over `MERMAID_CONFIG` (`src/utils/mermaid/mermaidConfig.ts`), the
same way `render.mjs` applies any override.

## Tests

| What | Command |
|---|---|
| Pure logic (structure diff, checks, topology, grade, summary) | `pnpm exec vitest --run scripts/mermaid-render-compare` |
| Whole pipeline in Chromium, synthetic diagrams only: self-compare must be identical, 16 seeded faults must each trigger their check | `node scripts/mermaid-render-compare/selftest.mjs [--mermaid <package dir>]` |

`selftest.mjs` needs Chromium from `@playwright/test`; CI does not run it.

## Files

| File | Role |
|---|---|
| `render.mjs`, `harness/` | Render a corpus with one or more arms (Vite + Chromium, app render path). |
| `lib/extract.browser.js` | In-page extractor: SVG → structure model in user units. |
| `lib/analysis.mjs` | Pure: readability checks, structure and topology diff, grade. |
| `lib/gallery.mjs` | Summary table, gallery HTML, side-by-side summary. |
| `analyze.mjs` | Two SVG folders → reports, marked screenshots, gallery. |
| `combine.mjs` | Several analyze runs → one side-by-side summary. |
| `selftest.mjs`, `fixtures/synthetic-corpus.json` | Browser self-test with seeded faults. |
| `configs/classic-look.json` | Mermaid 12 config override that keeps the 11 look. |
