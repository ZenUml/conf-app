# PR 1617 — shared saved-diagram warning

The only runtime change is the sentence “If the diagram was deleted, remove this macro from the page and insert a new one.” No button, failure classification, or write path changed.

- BEFORE: `477e28de8`, Lite staging, deployed by [Staging validation](https://github.com/ZenUml/conf-app/actions/runs/48743796568).
- AFTER: `1ab056b8`, Lite PR environment `pr-1617`, deployed by [PR dev environment](https://github.com/ZenUml/conf-app/actions/runs/48744135576).
- Storybook: CodeEditor and GraphEditor at 1440, 320 and 280 CSS px, built from the candidate source. The canvas contains the full copy and both action buttons. Focus starts on Close editor, the editor behind is inert, and Publish remains disabled or hidden.

## Reproduce the live check

1. On the internal Lite site, create one disposable page for each family with an existing macro pinned to the installation under test. Use fictional sequence source, one DrawIO shape, or a sample OpenAPI spec. Wait for the reader to render and expose Edit. For the native code editor, edit the Confluence page, select the macro, and use its toolbar Edit button.
2. In headless Chrome, immediately before clicking Edit, override the saved custom-content GET and its named snapshot attachment lookup to return HTTP 404. Do not delete the source to cause the failure.
3. At 1440×900 and 1728×1117, check the failed-load warning in the editor iframe. It must show the correct version of the copy and only Close editor and Try again. Publish is disabled for code and OpenAPI. Graph's DrawIO frame has `saveAndExit=0` and `publishClose=0`.
4. For the candidate, temporarily constrain the mounted editor iframe to 320 CSS px without changing its content. Verify the card, wrapped body, and actions fit. Restore the width, close the editor and remove the request override.
5. Delete then purge every fixture page and custom content. A direct GET must return 404 afterward.

The screenshots are the actual warning cropped from the editor iframe. They do not assert the behavior of failed loads outside these editor surfaces. Full, Diagramly and AsyncAPI were not live-tested for this copy-only change. Forge Tunnel UI was blocked: the matching Forge-owner headless profiles redirected to sign-in; the robot session cannot serve tunneled assets. The CI-deployed preview evidence is separate.
