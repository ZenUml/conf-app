# Empty capture allowlist regression

Baseline `da5c63b7cccf8572d546c6eb3cbc8eb284933e57`. Candidate `8d9af37d6c4239c188c80dd9282dfdc143630b5e`.

Run `node --no-warnings --experimental-vm-modules probe.mjs <revision>` from a Conf App checkout with Node 24. The probe executes the exact Pages handler at that revision with a synthetic authenticated Request and in-memory D1/R2 bindings. The PNGs render the actual text results. No browser or deployed environment was exercised.

The baseline consumes the body with all four empty-effective configurations. The candidate returns the same status and JSON denial without touching the body. The listed-site control still parses once and writes once. The separate regression also checks no D1 lookup and no R2 HEAD call.

Baseline Vitest result was 4 failed and 16 passed. Candidate Vitest result was 45 passed across capture, Forge trigger, custom content and macro publish tests. The summaries contain synthetic test names and observations only.
