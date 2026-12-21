# Lite welcome creator verification

Before: aa8a2fa2166b79ae480677888909a9903eaa3bc3 with the candidate's browser and backend regression assertions. After: 6d803f95b1cba2f1a3ca35098fc21d79195ef059. The runtime was verified from the same source tree as that commit.

The before/after images run the real Lite host and welcome modal in isolated Chromium at 1280 × 720 with loopback Forge and Confluence responses. Both use a synthetic published page, a welcome assignment and one diagram from another author. Before, the product queried the site diagram list and closed the welcome host. After, it made one current-user creator search and zero diagram list requests before opening the welcome. The gallery, refresh, account claim, other-author, editor-only, sample and uncertain-query cases are covered by the local browser run.

The Storybook capture shows the actual modal and OpenAPI tab at 950 × 460. It does not exercise the Forge host. The installed-scope output is an authenticated read in an existing internal Lite Forge iframe, obtained from the app bridge using the installed user grant. Both the exact creator CQL and the custom-content V2 endpoint returned HTTP 200. No customer identifiers or content were exported. No additional installation was created. No tunnel run was attempted on the CI-owned development slot.

From the product checkout, run the backend regression suite with `pnpm exec vitest --run functions/api/welcome-pilot.spec.ts --maxWorkers=1 --minWorkers=1`. To reproduce the loopback browser tests, start Vite using `FORGE_TUNNEL=1 PRODUCT_TYPE=lite pnpm exec vite --host 127.0.0.1 --port 4178 --strictPort`. Then run from tests/e2e-tests with `E2E_LITE_WELCOME_LOCAL_ORIGIN=http://127.0.0.1:4178 pnpm exec playwright test --project insert --no-deps --workers=1 lite-welcome-gallery.spec.ts`.

The first candidate split a shared sample helper into the initial HTML preload graph. The built-manifest regression failed. The final candidate uses the existing lazy import path and passes both manifest assertions with the built Lite artifact. No extra creator request is issued before the welcome assignment. The focused unit result includes the manifest assertions.
