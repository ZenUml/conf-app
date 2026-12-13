# PR 1635 · Repair suggestions and source visibility

Compare 07d73545b6e482912fcb05dd3b4bde6fcaf98932 with 5563d18adac76e23ad284e9f933f3a33908430f6. The candidate has the same application tree as cff7a3bc51263f3a9213b0a207a01dea012db62b. The last commit documents product impact.

## Matched component screenshots

Lite Storybook in Chromium, 1440 × 900, synthetic fixtures, no remote repair service. Open Editor / Diagram / SyntaxErrorBox / SingleError and SwaggerEditor / WithErrorBar. The latter mounts the bundled Swagger editor with a duplicate paths key. For the old checkout only, copy the candidate's SwaggerEditor.stories.ts fixture into the same directory to mount the old product components. Use the same viewport with each revision. The included capture.cjs uses the project's E2E Playwright installation, with the old Storybook on port 6133 and the new one on 6134. Use separate dependency caches.

| Step | Before | After |
|---|---|---|
| Single error | ![Original diagnostic](before-bar.png) | ![Copy and minimize](after-bar.png) |
| Invalid Swagger fixture | ![Original Swagger](before-swagger.png) | ![Updated Swagger](after-swagger.png) |
| Minimize, then hide source | ![Only the corner controls](after-minimized.png) | ![Source hidden](after-hidden.png) |

[Show source again at 1728 × 1117](after-restored-1728.png). The error stays minimized until Show error details is selected. The last row shows consecutive candidate states. The original version lacks these controls.

## Browser checks

- [Lower-left corner on the installed Diagramly development build](installed-corner.png) at cff7a3bc5, Chrome, 1536 × 732 CSS pixels. The two 28 px controls have an 8 px gap. The minimized footer has zero height. The preview expands from 768 to 1536 px and the same source returns on keyboard activation.
- Earlier development checks on the feature before the final Swagger toggle fix used synthetic order and API examples. These images document the interaction and are separate from the matched comparison above. They show [the preference](settings.png), a [Mermaid suggestion](mermaid-suggestion.png), [navigation to the last change](mermaid-diff.png), an [OpenAPI suggestion](openapi-suggestion.png) and its [source diff](openapi-diff.png). The earlier OpenAPI capture predates the source toggle.
- [Selected local results](results.txt) include the two new Swagger assertions failing on 3ce7cc435 before the fix, the focused rerun and the full unit suite. After updating the impact map, 70 Vitest checks and 131 Node checks passed. The Node mock expects empty Git configuration variables. One test initially saw a host credential helper configuration and passed under an isolated environment. No test changes were needed.

PR CI and live variant coverage are reported separately in the PR description. Component screenshots do not establish deployment, live service behavior or results on other variants.
