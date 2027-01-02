# PR 1881 evidence

- BEFORE: `c1d1776ad` version of `AppPageUsage.vue`. AFTER: `e1f28e254`.
- Source: Storybook 10 (Lite), stories `Get started/AppPage`, "Lite — over the limit" and "Lite — exempt over-limit site". Fictional fixture data.
- Viewport 1440x900, headless Chromium (Playwright 1.59.1). Steps: open the story, wait for the ENG row, capture.
- Row text before: `8,144 / 100 diagrams · new diagrams are blocked in this space`
- Row text after: `8,144 / 100 diagrams · over the Lite limit`
- Exempt row, unchanged: `8,144 / 100 diagrams`, `Exempt from the Lite limit`
- Not shown here: a live Confluence site.

## Live test site (lite-dev, Forge env `pr`)

- `live-before.png`: the build deployed before this PR. `live-after.png`: after the PR's `Deploy: Lite / deploy` job passed for `e1f28e254`.
- Same page, test account and viewport. The app page was forced on with `localStorage['zenuml.appPageWorkspace']='on'`.
- Both over-limit spaces there are licensed, so the browser rewrote `isPaid` to false in the `/api/space-status` answer. Everything else is the site's own data. No purchase button was clicked.
