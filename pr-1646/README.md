# PR 1646 evidence: app page workspace

Candidate commit: df6e147 (branch feat/app-page-workspace). Baseline: main 4abe37d.

## Storybook (local, PRODUCT_TYPE=lite, `pnpm exec storybook dev`)

Story file `src/components/AppPage/AppPage.stories.ts`, group "Get started/AppPage".
Fixtures are fictional (site example-tenant; people, spaces and titles invented). The bridge
stub serves the Confluence CQL / body / memberof calls; `/api/plan-usage` is stubbed with fetch.

| File | Story | Viewport |
|---|---|---|
| storybook-1440-before-getstarted.png | Get started/GetStarted Default (the page shown today) | 1440 |
| storybook-1440-lite-over-limit.png | Lite over the limit (Figma 01) | 1440 |
| storybook-1440-lite-within-limit.png | Lite within the limit (Figma 02) | 1440 |
| storybook-1440-empty-site.png | Empty site, examples (Figma 04) | 1440 |
| storybook-1440-no-diagrams-of-mine.png | No own diagrams: Recent on this site first (Figma 07B) | 1440 |
| storybook-1440-admin-site-recent.png | Admin, Recent on this site with last-7-days row (Figma 07A) | 1440 |
| storybook-1440-full.png | Full (Figma 03) | 1440 |
| storybook-1440-create-dialog.png | Create a diagram dialog (Figma 06) | 1440 |
| storybook-375-lite-over-limit.png | Lite over the limit, narrow (Figma 05) | 375 |

Captured with agent-browser from the Storybook manager (`?path=/story/get-started-apppage--<id>&full=1`).
Every story's play function passed in the browser (assertions listed in the story file).

## Live (CI-deployed PR slot)

See live-*.png and the PR body for the tested build.

Live captures: `/tmp/unicornfish-pw/capture.mjs`-style Playwright run with the robot test account's saved
state, Mixpanel fulfilled locally (tests/mixpanel-isolation.ts pattern) and the request bodies logged to
live-litedev-events.json. Build `ci-e01da12…-lite` (candidate of b283259) on lite-dev, Forge env `pr`.
The new page is shown with the dev/staging-only override `localStorage['zenuml.appPageWorkspace']='on'`
in the app iframe (removed again after the run). lite-dev data is our own test site.

At a 375px browser width Confluence itself renders the app iframe 636px wide (left 32px), so
live-litedev-375-flag-on-frame.png is clipped on the right by the browser viewport. Inside the frame the
page has no horizontal overflow (frame scrollWidth 636 = innerWidth) and uses its one-column layout.
storybook-375-lite-over-limit.png shows the page at a true 375px width.
