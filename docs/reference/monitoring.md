We have four monitoring tools:
1. Google Analytics (to be deprecated);
2. Sentry (to be deprecated);
3. Cloudflare Zaraz;
4. Persistent events in Cloudflare R2.

In this document, we will discuss how to use Cloudflare Zaraz and R2.

## Cloudflare Zaraz

## Cloudflare R2

### Create a R2 bucket

Dashboard -> R2 -> Create a bucket: `atlassian-events` (production) and
`atlassian-events-stg` (staging and PR preview). Both expire objects after 7 days.

### Bind it to Pages Functions

The binding is in the repository, not set in the dashboard. CI deploys each Pages
project with a `wrangler.toml` built from the environment's config file
(`.github/actions/wrangler-publish/action.yml`), and that file's bindings replace
the dashboard ones:

| Pages project and environment | Config | `EVENT_BUCKET` bucket |
|---|---|---|
| `conf-lite`, `conf-full` (production) | `wrangler-prod.toml` `[env.production]` | `atlassian-events` |
| `conf-stg-lite`, `conf-stg-full` (production branch = staging) | `wrangler-stg.toml` `[env.production]` | `atlassian-events-stg` |
| `conf-stg-lite` PR preview (branch `pr`) | `wrangler-stg.toml` `[env.preview]` | `atlassian-events-stg` |
| Local `wrangler pages dev` (`pnpm wrangler:link`) | `wrangler-dev.toml` top level and `[env.production]` | `atlassian-events-dev` |

`tests/unit/eventBucketConfig.spec.ts` checks this table. A binding change takes
effect when the next deploy of that project finishes.
