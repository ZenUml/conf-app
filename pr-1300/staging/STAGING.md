# PR #1300 PR-slot staging check (2026-11-29)

- Head `bb9481bdf`; CI candidate merge commit `9a167b7` (shown in the zenumlDebug build label of every macro).
- Forge app Lite, environment `pr` (page byline shows "Diagrams Lite - pr (Dev)"), site lite-dev, page created through REST with three macros (fictional content), viewed as the non-admin robot test user in agent-browser.

| Check | Result | Image |
|---|---|---|
| OpenAPI viewer (React swagger-ui, js-yaml parse) | renders title, block-scalar description, 2 operations | stg-page.png |
| OpenAPI editor (swagger-editor) opens | editor + preview load with the spec | stg-openapi-editor.png |
| OpenAPI save (title edit, js-yaml dump, Publish) | saved as custom content version 2; stored YAML has the new title and the block scalar intact | stg-after-save.png |
| Mermaid viewer (Vue) | renders | stg-viewers.png |
| Mermaid editor (Vue) opens | editor + live preview render; closed without saving | stg-mermaid-editor.png |
| ZenUML sequence viewer (Vue) | renders (16 svg elements) | text probe |

Not covered on the PR slot (Lite only): AsyncAPI macro (asyncapi variant) and the styled-components AI Aide panel (Diagramly only). AI Aide was checked by a local jsdom render with styled-components 6.6.0: 9 styled elements, 20 injected CSS rules.
