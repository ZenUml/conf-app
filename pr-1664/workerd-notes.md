# Explicit capture stop in a local Workers runtime

Candidate 8d9af37d6c4239c188c80dd9282dfdc143630b5e. The actual Pages handler ran in a local Miniflare/workerd instance with disposable D1 and R2 bindings and a synthetic fixture. The first configuration included one synthetic site and produced a retained positive-control object. The instance was reconfigured to the comma binding verified in Wrangler's production-environment bundle; the same fixture and storage were preserved.

The authenticated GET denied eligibility. A direct authenticated POST returned HTTP 200 with the existing domain denial and zero calls to the JSON parser. New and old Forge triggers ran from their source revisions with a synthetic Confluence API and fetched against this local runtime. The eligibility-aware caller made no source read or POST, while the old direct caller still made one of each. The updated runtime did not parse that old caller's body. No additional R2 object was written.

This is local Workers runtime evidence. No live Pages binding, hosted proxy, Forge installation, customer content, or shared environment was changed. The repository's per-PR Forge environment delegates its backend to shared staging, while its normal full PR validation deploys to the shared PR slot. Neither path can isolate a synthetic backend allowlist and storage.
