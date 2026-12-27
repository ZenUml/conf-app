# PR 1787 evidence

BEFORE: main a2b610125 (src/components/Byline is unchanged since release v2026.12.261914-full).
AFTER: c1b41c3b1 (product code).

- before-production-panel.png: the live panel on an internal Confluence site, read-only, cropped to the panel.
- other before-*/after-*: Storybook stories in src/components/Byline/BylineDiagrams.stories.ts, lite build, 618x529, fixture data.
  BEFORE shots used the same stories on the unchanged component.
- saved-copy-failed: navigator.clipboard.writeText rejects and document.execCommand returns false (request override).

Capture: PRODUCT_TYPE=lite pnpm exec storybook dev -p 6137, then shoot.sh.

Not covered: the editor opening with the example inside Confluence.
