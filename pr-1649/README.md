# Lite welcome review evidence

Candidate `54e70c6910187d9f138912cd1177dbd85d30fd41` is based on main `c03df6908`. The tested product sources are identical to `74c0f5102`; the newer commit changes only a test hostname and the generated manifest snapshot.

- Headless Storybook, `Modal/Welcome`, 950 × 460. Open Mermaid by default, use Arrow Right for draw.io, then click OpenAPI.
- Headless Storybook, `Diagram gallery/Gallery`, 1220 × 880. Open each card, zoom to the Order API details, close with Escape and return keyboard focus. Compare From Welcome and Independent to see the Back to page affordance.
- `intercepted-analytics.json` records real browser HTTP requests from the Mixpanel SDK, intercepted in a fresh context before any external network request. The Forge view and test identity were simulated locally. No test data went to Mixpanel.
- `check-local-cloudflare.log` exercises real local Wrangler KV and D1 using the actual route handler with a synthetic trusted identity injected by a loopback-only fixture. The separate Pages server verifies that requests without a signed FIT are rejected.
- The previous Confluence app has no welcome or gallery surface to capture. These files show the new product UI hosted in Storybook. Forge runtime evidence is pending.
