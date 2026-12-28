# Dependency security updates, 2026-12-28

C was retested on 990fb6512 against main f0ab6ebfa. Earlier baseline: main 9c6f7688d. A: 40568afdcb94b8ff72780cef0d7dfd64da4b6854. B: 3dec0cd035dc245f7041242b33186677e933381a. C (on top of B): 71446d8fdfbef813fe0513958742b5eb7ad91873.

Local run: macOS, Node 24.20.0, pnpm 10.34.5, headless Chromium, no outside network for the browser. Diagrams and specs are made-up samples.
Mermaid pages come from tests/e2e-tests/mermaid-engines/host.html (900x600), both builds, with Math.random seeded because class and ER outlines are drawn with random strokes.
The OpenAPI pictures are the Storybook story Editor/Diagram/SwaggerEditor/SavedDocument (1200x600).
Built output is compared after removing file-name hashes.
