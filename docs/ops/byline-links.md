# Hide the Lite links under page titles on one site

Lite shows "Diagrams Lite" under every page title and "View as diagram" on some pages. We can hide both on a whole Confluence site when a customer asks. The customer has no switch. Existing diagrams are not affected.

## Commands

```bash
node scripts/byline-links.mjs set --env production --cloud-id <cloudId> --state hidden --by <name> --ref <ticket>          # preview
node scripts/byline-links.mjs set --env production --cloud-id <cloudId> --state hidden --by <name> --ref <ticket> --apply  # write
node scripts/byline-links.mjs status --env production --cloud-id <cloudId>
```

Sign in first with `npx wrangler login`, and set `CLOUDFLARE_ACCOUNT_ID` to the account that has the conf-app databases if the login has more than one. `--ref` is a ticket or message number, never a customer name. Keep the customer name and its cloudId in `private/` only.

## Steps

1. Check that production runs a Lite release with this feature, and that the site has the current major version of Lite ([forge-installs](../../.claude/skills/forge-installs/SKILL.md)). An older installed version does not read the property, so nothing changes there.
2. Run `set --state hidden` without `--apply`, read the line, then run it again with `--apply`.
3. Wait for the site. The change is made on its next page update, at the latest by the daily job. Run `status` until it says `In effect since`.
4. Tell the customer to reload pages that are already open.

**To show the links again**, run `set --state shown --apply` and wait for `In effect since` in the same way. Do not delete the KV key: without a key the backend leaves the site as it is, so the links stay hidden.

## How it works

`set` writes one row to D1 `BylineLinksLog` (`configured`) and then the key `byline-links:<cloudId>` in `KV_FEATURE_FLAGS`. The property that hides the links can be written only with an app token of that site, and we store none. So [`functions/service/bylineLinks.ts`](../../functions/service/bylineLinks.ts) does it in the background of three requests that the site sends by itself: a page update, the daily job, and an install event. It reads the list, compares it with Confluence, changes the property when they differ, and adds an `applied` row.

- Site, app and environment come from the verified Forge token. Only Lite is handled.
- A site without a key costs one KV read for each of these requests and nothing else.
- A failure never affects the request. The next one tries again.
- KV can take about a minute to show a new value everywhere. A page update in that minute can still apply the old one; the next request corrects it.
- After a reinstall the property is gone. The install event or the daily job hides the links again.

## If something is wrong

| Problem | What to do |
|---|---|
| `status` says `Not in effect yet` for more than a day | Nobody updated a page and the daily job did not run, or Confluence refused the write. Look for `[byline-links] not applied` in the backend log |
| In effect, but the links still show | The page was not reloaded, or the site has an older major version of Lite |
| Lite is rolled back to a version before this feature | The links show again on all sites, because the old manifest does not read the property. The list stays and works again after the next release |
