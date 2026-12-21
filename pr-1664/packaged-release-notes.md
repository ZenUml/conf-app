# Explicit empty Pages binding

The production TOML generation step from the repository's actual Pages action was executed offline. The same fixture was packaged with Wrangler 4.60.0, the version in the lockfile, using a minimal Pages function and no deployment. The worker bundle metadata retained the comma as a plain-text binding. An empty input was omitted by the action.

The runtime probe applied each packaged binding to a fixture environment that initially had one allowed site. This models a binding overlay locally and does not verify Cloudflare control-plane replacement. The comma yields zero sites, denies the GET, keeps a current Forge trigger from reading or sending a page, and returns the existing POST denial without consuming the request or writing a snapshot. The prior allowlist passed the positive control. A regular nonmatching string denies the site's GET but still parses direct POST because the list has one entry.

All inputs are synthetic. No customer data, deployment, or environment change was used.
