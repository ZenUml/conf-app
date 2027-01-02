# PR 1877 evidence

- BEFORE: origin/main 93c5c4885. AFTER: fb4a2728e.
- The HTML that `handleBundleCheckoutPage` returns for `/bundle-checkout?ref=unknown_atlassian_domain__ENG&space=ENG&surface=plan_usage`, rendered in headless Chromium at 1280 x 640. `render.ts` produces it (bundled with esbuild, `SRC` replaced by the checkout path).
- No CSP nonce was passed, so BEFORE shows the page without its countdown.
- The page for an ordinary site (`ref=example-tenant__ENG`) is byte-identical before and after.
- New tests on BEFORE: 4 failed, 67 passed. On AFTER: all pass.
- Not verified: a real Confluence site on its own domain, and a deployed host.
