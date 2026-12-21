# PR 1575 main update

Main before: `ce32ea4be`. Candidate: `d40e52ccc`. Comparison ran in desktop Chromium. The product screenshots are cropped from the Confluence test page to the viewer or comments modal.

## Storybook

Ran `tests/ui-details/header-comment-more.spec.ts` with one Chromium worker. Main passed all 8 flag-off comparisons after Storybook warmed up. The first cold run did not find More within 5 seconds in one 99 px case. The candidate passed all 24 cases. The off records, including menu labels, position, and visible row, match byte for byte. With comments enabled, More fit the visible frame and kept words whole. Its last action stayed reachable. An editor could see Edit in inline and embedded viewers, and a commenter could not. Tested widths were 99, 197, 261 and 400 px.

## Development Forge Tunnel

Verified the Lite app on an isolated Confluence test page. The macro iframe used `localhost:8000` and its debug bar showed `feat/diagram-comments-post:d40e52ccc`. At an iframe width of 99 px, More opened with Comment first and End focused Download debug info. At 197 px, selecting Comment and clicking the diagram opened the Forge comments modal. Posting a test note saved a link with `px=41.08` and `py=37.02`, showed the thread in the modal, and rendered its pin after reload.

The existing modal unit regression held the first read open and confirmed that a post during that read retains the pin and remains visible after the read returns. The Tunnel run exercised the real posting and reload path. It did not measure whether the first read remained open at submit time.

With a browser-local false value, a fresh load showed Send feedback and hid the comments entry and pin. The Confluence footer comment remained. The original browser-local value was restored and the throwaway page was moved to Trash. Shared Forge flag settings were untouched.

## Local checks and CI scope

Lint and type-check ratchet passed. Node 24 Vitest passed 12,406 tests, with 3 skipped, after installing the locked E2E subproject dependencies. The Lite and MCP app bundles built with the existing Studio export at its pinned source revision. Targeted CI decision 7900493730 selects inline feedback, Edit, Fullscreen, PNG export and zoom, plus the embedded Edit path and the automatic floor. Diagnostic download has a separate Viewer preview component check. The dedicated PR deployment and selected E2E are tracked separately on PR 1575.


## CI-deployed PR environment

The dedicated PR environment completed deployment in run 50719698184. The actual Lite viewer bundle `index-CwxEKvTa.js` identified the candidate head `d40e52ccc`. This manual check used the PR fixtures in Confluence and fresh Chromium contexts.

- Inline More fit at 99, 197, 261 and 400 px. Words stayed intact and the last menu item was keyboard reachable. At 99 px the menu ran from x=4 to x=95, Comment was first, and selecting it entered comment mode.
- The existing cross-page Embed retained its disabled Edit action and direction to edit on the source page. Its iframe rendered at 309 px with either local comments setting. A reused browser session had first reported 0 px. Fresh contexts reproduced neither the zero height nor a dependency on the comments setting.
- Inline with a browser-local false answer had zero comment controls and pins, retained Send feedback, and rendered at 463 px. No shared feature-flag setting changed.
- At 197 px, the test automatically submitted in the same turn that the modal text area appeared, before the picture loaded. The persisted link had `px=64.08` and `py=59.15`. The pin was visible after reload, and the temporary footer comment was deleted (204). The unit case separately forces the first read to remain in flight.
