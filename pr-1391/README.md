# PR #1391 evidence: Fullscreen ZenUML zoom clip

- Baseline: `main` 048cddbba. Candidate: branch `MrCoder/zenuml-zoom-bug` 5e5842a3c.
- `tunnel-*`: Forge tunnel, Lite `development` environment on an internal site, Chrome window 1568x759, real Fullscreen modal, synthetic 22-participant diagram, Zoom in clicked 5 times. BEFORE = `GenericViewer.vue` from `main` served by the same Vite; AFTER = candidate.
- `sb-*`: Storybook stories `Viewer/GenericViewer` "Fullscreen — ZenUML …", window 1600x600 (byline/watermark story 1600x1300), captured with agent-browser.
- Limitation: `tests/ui-details` is not run in CI; the new spec was run locally (red on `main`'s GenericViewer.vue, green on the candidate).
- `ci-pr-env-*`: CI-deployed PR build (Forge environment `pr` on lite-dev, from PR validation run 47028666679), robot test account, agent-browser 1600x800, Fullscreen, Zoom in x5. Build identity: the macro iframe's stylesheet contains `clip-path: inset(0px -100vw)`, which only this PR adds. Hit test 30px outside both column edges lands on `.zenuml`.
