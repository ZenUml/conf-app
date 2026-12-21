# Lite welcome and diagram gallery

The welcome dialog can open on published Confluence pages after existing prompts decline. A site needs an active KV assignment. No record means no welcome. All Lite sites get the read-only ZenUML Diagram Gallery in Apps, including sites outside the pilot. Full, Diagramly and AsyncAPI do not include this entry. The gallery uses the existing Forge initialization and loads its skeleton only on its own route.

The operations workflow enrolls eligible new Lite team installations at least three days after installation, with three or more distinct page editors in the prior seven days and no user-created diagram. The earlier Insert Hint holdout stays outside this pilot. The workflow writes the site assignment as `welcome:pilot:v1:<lowercase subdomain>` in `KV_FEATURE_FLAGS` with `arm`, `experiment: "lite-welcome-v1"` and `expires_at` in UTC. Start with at most three displaying sites. Halt if a displaying site uninstalls within seven days of its first exposure. Review installs and outcomes by site and use the operations workflow's observation window.

The existing authenticated `GET /api/targeted-survey` returns a matching survey immediately. Only when no survey matches can it return `WELCOME_PILOT`. It uses verified Lite identity, the signed-in user credential and the first-touch Lite record. A missing, expired or invalid assignment, a failed or timed-out request, or an absent field suppresses the welcome. The survey keeps priority. A failed assignment read cannot suppress it. The optional assignment has a 500 ms budget within the client’s 2.5 s request deadline. On a normal signed-in Lite page where earlier banners yield, a non-participant adds one KV read and no frontend request. Without a verified site URL, the welcome skips both KV and D1. Gallery visits never fetch survey data. `POST /api/welcome-pilot` rechecks eligibility before claiming. Both the lookup and claim require a confirmed negative Lite paywall exemption decision and no Full installation in D1. A recent trial, an older paid installation, a wildcard or site exemption, and missing or unreadable decisions all suppress the welcome. The host checks for an independently mounted unplaced notice and accessible saved Lite custom content on a welcome site. It checks only the first bounded listing for each Lite type and never reads a Confluence page body. Both the live listing and the indexed D1 mirror exclude the original install samples using each diagram’s marker and parent page ID. A user’s new diagram on the sample page, a copy on another page, a partial listing, or an unclear candidate suppresses admission. D1 also excludes known saves visible to a different user. A simultaneously saved, private diagram can be outside the viewer's access until the existing best-effort mirror sees it. Operations should remove assignments when real create data arrives.

D1 keeps one admission per experiment, cloud ID and account ID. A slow eligibility read suppresses only that page. A pending POST stores a random attempt ID in scoped local storage before sending. A later page in the same browser can recover a lost reply with that ID after all eligibility checks run again. A Web Lock serializes tabs. On confirmation the host replaces the pending ID with a final marker before opening the modal. Each POST requires a UUID v4 attempt ID. Missing storage or Web Locks suppress the welcome. Migration `0048` adds a nullable attempt ID. Old claims remain final. There is no backfill or Confluence write.

## Limitations

Switching tabs after confirmation or a Forge failure to open the dialog can consume the one opportunity without showing it. A different device or browser, or clearing storage, loses the pending ID needed to recover a lost response. The Full installation mirror can retain uninstalled apps. This deliberately excludes some former Full users. The check relies on installation events and operator exemptions, not a live Marketplace license request.

## Stop admissions

Deleting the site's assignment is the only operator control for stopping new welcomes. First stop the enrollment workflow from writing that site again. For production, set `SITE` to the verified lowercase subdomain without the hostname suffix. Run from the repository root.

```sh
pnpm exec wrangler kv key delete "welcome:pilot:v1:${SITE:?set the site subdomain}" --binding KV_FEATURE_FLAGS --config wrangler-prod.toml --env production --remote
```

Repeat for each affected site. [Cloudflare KV propagation](https://developers.cloudflare.com/kv/concepts/how-kv-works/) typically takes about 60 seconds and can take longer. Existing dialogs stay open. Do not delete D1 claims.

## Welcome previews

The dialog loads only the selected PNG. The gallery still renders live. To change a preview, edit `examples/shipping.mmd`, `store.drawio` or the gallery’s shared `orders.openapi.json` under `src/features/liteWelcome`. Install the locked dependencies and Playwright Chromium, then run `pnpm build:welcome-previews`. Review and commit the images and manifest together. Lite builds check the input and image hashes. `pnpm test:welcome-previews` renders again with the bundled Plex font and compares pixels in Chromium. The OpenAPI capture includes just the two collapsed operations from the read-only gallery viewer.

## Reporting

Filter the six events to Lite, production, `welcome_experiment = lite-welcome-v1`, and the real pilot cohort and dates. Use `cloud_id` and the existing account identifier together for participant counts. Only verified welcome handoffs carry the experiment and arm in the gallery. Direct visits omit both and fall outside the experiment reports. Use distinct sites for site-level outcomes. Keep the existing `macro_create_started` and `macro_create_succeeded` definitions and exclude `surface = viewer` from the create-success conversion. Count first and second distinct creators on each site with the operations data. A participant's gallery activity does not indicate diagram creation.

| Event | Meaning and properties |
| --- | --- |
| `welcome_shown` | The welcome dialog became visible. The default Mermaid tab adds no selection event. |
| `welcome_tab_changed` | An active mouse or keyboard tab change. `welcome_tab` is `mermaid`, `drawio` or `openapi`. `welcome_selection` holds the fixed display label, such as `Preview · OpenAPI`. |
| `welcome_gallery_clicked` | The primary gallery button was clicked. Navigation may fail, so use the next event for arrivals. |
| `welcome_dismissed` | A known close carries `welcome_visible_ms`, `welcome_interacted` and `welcome_close_method` of `close_button`, `escape` or `host_close`. Forge may report native escape as `host_close`. The primary gallery click adds no dismissal. |
| `welcome_gallery_viewed` | The gallery mounted and its visit could be distinguished from refresh. `welcome_source=welcome` uses the validated handoff. `direct` includes the native Apps entry and other independent visits to that same URL. These visits send only the gallery view without pilot attribution. `welcome_return_visit=true` means an independent entry in a new tab session on a later UTC day, with an earlier measured visit in the same browser for that account and site. Same-tab, cross-device and storage-denied returns are undercounted. |
| `welcome_example_opened` | Active example open or explicit OpenAPI switch after a validated welcome handoff. `welcome_source`, `welcome_example` and `welcome_selection` identify the entry and fixed example. The example values are `payment_to_shipping`, `one_login_two_apps`, `store_services`, `look_up_order`, `order_openapi`, `order_status`, and `product_release`. Each distinct example counts at most once per gallery mount. |

The two selection events share `welcome_selection` for a fixed-title breakdown. A true OpenAPI selection in the gallery refers to the Order API docs; the default sequence view adds no extra event. Page titles, URLs, diagram source and email are excluded from custom properties.

Events are kept at 100% for the short pilot and use no forced session replay. As a planning bound, 150 welcome recipients with three manual tab changes each yield at most 750 dialog events at that interaction rate. A measured gallery visit can add one view and seven distinct examples; 1,000 monthly visits with all examples opened would produce up to 8,000 events. The first estimate is for the limited pilot and the second is a scenario for the site-wide Lite Apps entry, not measured traffic. Recheck actual traffic before expanding or changing this sampling policy.
