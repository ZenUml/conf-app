# Clarity opt-out

The privacy policy (section 6, "How to opt out") says: "email support@zenuml.com with your Confluence site or account, and we will exclude it from Clarity recording."

To honour a request, add the site or account to the `CLARITY_OPT_OUT` value in the `KV_FEATURE_FLAGS` namespace (`fe9042cb20994651b0a2ef9e68f9037c`, the same namespace as `PAYWALL_EXEMPTIONS`):

- Value: one JSON object with boolean values only. Keys are a client domain (the site subdomain, e.g. `acme` for `acme.atlassian.net`) or an Atlassian account id.
- Read first, then write the merged object back. Never put the list in this repository.

```bash
npx wrangler kv key get --remote --namespace-id fe9042cb20994651b0a2ef9e68f9037c CLARITY_OPT_OUT
npx wrangler kv key put --remote --namespace-id fe9042cb20994651b0a2ef9e68f9037c CLARITY_OPT_OUT '{"acme":true,"<account id>":true}'
```

Effect: `/feature-flags?features=CLARITY_OPT_OUT` answers `true` for that site or account, and `src/utils/analytics/clarityReplay.ts` records nothing (`clarity_replay_outcome = skipped_opt_out`). A missing key means nobody opted out. A malformed value, a failed lookup, or a site on a custom domain also means no recording.
