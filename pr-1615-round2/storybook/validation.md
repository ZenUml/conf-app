# Local Storybook validation after merging #1607

- Candidate head: `f40e8b04`. Both new Sequence Embed More tests passed at 99 and 197 px. The previously red geometry and menu-label assertions, plus keyboard reachability of the final menu item, passed.
- Candidate full header suite: 159/163 passed. Four pre-existing first-paint row assertions fail at 760, 560, 440 and 260 px because Rename becomes actionable after the page permission response.
- Clean default branch `477e28de`: targeted rerun reproduced exactly the same four failures, with exactly the same late Rename control. No menu positioning change was present in that checkout.

Commands:

```sh
pnpm test:ui-details header-more-fit header-settle header-sweep --workers=4
pnpm test:ui-details header-settle --grep 'sequence-like row|staged-header-source-zoom at 260 px: the first painted frame' --workers=2
```
