# PR #1432 evidence

- Candidate: PR head `80669c769b0f`, CI merge candidate `39d95ce` (version label seen in the live macro).
- Storybook (local, PRODUCT_TYPE=lite, head `80669c7`): `sb-<story-id>-<width>.png`, viewports 1440×900 and 1728×1117.
- Live: per-PR Forge environment `pr-1432` (Lite) on the whimet6 dev site, page "PR 1432 local-first check", test account.
  - `live-f70-<width>-debug-off.png`: More menu without `zenumlDebug` — no Versions.
  - `live-f70-<width>-debug-on.png`: with `zenumlDebug` — Versions listed.
  - `live-f15-before-switch-1440.png` / `live-f15-after-switch-1440.png`: Mermaid tab held `flowchart TD / Mine-->Kept`; erDiagram typed into Sequence; after "Switch to Mermaid" the Mermaid tab holds both (own source first). The trailing `}` is CodeMirror's auto-closed brace from typing, not the app.
