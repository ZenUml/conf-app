# PR 1727 evidence

Product commit f62ddeb3a; baseline 73cd06fc7.

- `simulated-429-before-after.txt`: both handlers given the same synthetic Confluence answers with a fake clock. Script: `probe.spec.ts` (it expects the baseline `src/export.js` saved as `src/__base_export.js`).
- `before-fix-test-output.txt`: the new tests run on the baseline source.
- `pdf-export.png`: a real PDF export, rendered with pdftoppm and cropped to the content. `word-export-image.png`: the image taken out of a real Word export. Both come from one synthetic page in this PR's own environment, 2026-12-23 18:45 to 18:49 UTC. No 429 occurred there. The page was deleted afterwards.
