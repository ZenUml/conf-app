# Lite welcome and diagram gallery

The welcome dialog can open on published Confluence pages after existing prompts decline. A site needs an active KV assignment. No record means no welcome. All Lite sites get the read-only ZenUML Diagram Gallery in Apps, including sites outside the pilot. Full, Diagramly and AsyncAPI do not include this entry. The gallery uses the existing Forge initialization and loads its skeleton only on its own route.

Operators choose the Lite sites to enroll and write the assignment as `welcome:pilot:v1:<lowercase subdomain>` in `KV_FEATURE_FLAGS` with `arm`, `experiment: "lite-welcome-v1"` and `expires_at` in UTC. Record the cohort, assignment time and observation window.

A site installed before first-touch records began (2026-12-08) has none, so its assignment returns `pilot_first_touch_missing`. When the owner approves such a site by name, add `first_touch_waived_for: "<cloud ID>"` to its assignment. Do not write a first-touch record by hand: it would misstate the source and can turn on the insert hint.

| First-touch record | Waiver in the assignment | Result |
| --- | --- | --- |
| Absent | Same cloud ID as the verified request | Continue with the exemption and Full checks |
| Absent | None, another cloud ID or any other value | `pilot_first_touch_missing` |
| Valid | Any | Record decides, including the 3-day wait |
| Wrong site, source, product or start date | Any | `pilot_first_touch_ineligible` |
| Unreadable | Any | `pilot_verification_failed` |

The waiver also skips the 3-day wait, which needs the record's start date. The operator confirms the installation date before writing it. The server never returns the field to the browser.

The existing authenticated `GET /api/targeted-survey` returns a matching survey immediately. Only when no survey matches can it return `WELCOME_PILOT`. It uses verified Lite identity, the signed-in user credential and the first-touch Lite record, or its waiver. A missing, expired or invalid assignment, a failed or timed-out request, or an absent field suppresses the welcome. The survey keeps priority. A failed assignment read cannot suppress it. The site assignment and survey KV reads start in parallel. A matching survey never waits for the assignment. When there is no survey, the assignment read gets at most 500 ms more. The survey key is absent and hot at every edge (about 3 ms). A site's assignment is often a cold read: in production from 2026-12-22 14:58 to 2026-12-23 00:30 UTC, cold reads in this namespace took 84 ms at P50 and 340 ms at P99. A later result skips this page without consuming the claim. The next page tries again. Only a valid assignment starts the extra first-touch, exemption and Full checks. They start as soon as the assignment arrives, alongside the survey reads. After the survey read, the assignment still gets at most 500 ms. Assignment plus checks run until 1800 ms after the request starts, or 1000 ms after the survey read if that is later, under the client’s 2.5 s request deadline. The 1800 ms case leaves about 700 ms for the network and authentication, which has not been measured: past it the visit records `targeted_survey_timeout`, which carries no assignment and is not sent on that visit. A matching survey does not wait for them. A check that runs out of time reports `pilot_verification_timeout` with the reads still in flight. On a normal signed-in Lite page where earlier banners yield, a non-participant adds one KV read and no frontend request. Without a verified site URL, the welcome skips both KV and D1. Gallery visits never fetch survey data. `POST /api/welcome-pilot` rechecks eligibility before claiming. Both the lookup and claim require a confirmed negative Lite paywall exemption decision and no Full installation in D1. A recent trial, an older paid installation, a wildcard or site exemption, and missing or unreadable decisions all suppress the welcome. After receiving a welcome assignment on a published page, the host checks for an independently mounted unplaced notice and asks Confluence to find diagrams created by the signed-in user, with one CQL search across the Lite custom-content types and a result limit of one. A sole matching install sample is ignored when its marker matches its parent page ID. A failed, timed-out or incomplete search skips that page without claiming. The next eligible load tries again. A site outside the cohort never makes this request. The search uses existing Confluence read scopes. The claim does not read saved diagrams.

D1 keeps one admission per experiment, cloud ID and account ID. A slow eligibility read suppresses only that page. A pending POST stores a random attempt ID in scoped local storage before sending. A later page in the same browser can recover a lost reply with that ID after all eligibility checks run again. A Web Lock serializes tabs. On confirmation the host replaces the pending ID with a final marker before opening the modal. Each POST requires a UUID v4 attempt ID. Missing storage or Web Locks suppress the welcome. Migration `0048` adds a nullable attempt ID. Old claims remain final. There is no backfill or Confluence write.

## Limitations

Confluence creator search finds diagrams the signed-in user can currently see. Users whose creations were deleted or are now in spaces they cannot see can get the welcome once. Editing another person’s diagram does not count as creating one.

Switching tabs after confirmation or a Forge failure to open the dialog can consume the one opportunity without showing it. A different device or browser, or clearing storage, loses the pending ID needed to recover a lost response. The Full installation mirror can retain uninstalled apps. This deliberately excludes some former Full users. The claim statement checks both forms of the Full app ID in the same write, including a retry with the same attempt ID. It cannot see an installation event that has not arrived, an exemption still propagating or an upgrade after the claim. There is no live Marketplace license request.

## Stop admissions

Deleting the site's assignment stops new admissions only. Exposure records already saved in a visitor's browser can still attribute later gallery visits to the pilot. Deletion does not erase those records or past events. First stop the enrollment workflow from writing that site again. For production, set `SITE` to the verified lowercase subdomain without the hostname suffix. Run from the repository root.

```sh
pnpm exec wrangler kv key delete "welcome:pilot:v1:${SITE:?set the site subdomain}" --binding KV_FEATURE_FLAGS --config wrangler-prod.toml --env production --remote
```

Repeat for each affected site. [Cloudflare KV propagation](https://developers.cloudflare.com/kv/concepts/how-kv-works/) typically takes about 60 seconds and can take longer. Existing dialogs stay open. Do not delete D1 claims.

## Welcome previews

The dialog loads only the selected PNG. The gallery still renders live. To change a preview, edit `examples/shipping.mmd`, `store.drawio` or the gallery’s shared `orders.openapi.json` under `src/features/liteWelcome`. Install the locked dependencies and Playwright Chromium, then run `pnpm build:welcome-previews`. Review and commit the images and manifest together. Lite builds check the input and image hashes. `pnpm test:welcome-previews` renders again with the bundled Plex font and compares pixels in Chromium. The OpenAPI capture includes just the two collapsed operations from the read-only gallery viewer.

## Reporting

Filter the welcome events to Lite, production, `welcome_experiment = lite-welcome-v1`, and the real pilot cohort and dates. Use `cloud_id` and the existing account identifier together for participant counts. Only verified welcome handoffs carry the experiment and arm in the gallery. Direct visits omit both and fall outside the experiment reports. Use distinct sites for site-level outcomes. Keep the existing `macro_create_started` and `macro_create_succeeded` definitions and exclude `surface = viewer` from the create-success conversion. Count first and second distinct creators on each site with the operations data. A participant's gallery activity does not indicate diagram creation.

| Event | Meaning and properties |
| --- | --- |
| `welcome_skipped` | A terminal welcome gate with a fixed `reason` and the confirmed experiment and arm. A `pilot_verification_timeout` also carries `welcome_pending_reads`: any of `first_touch`, `exemptions`, `full_status`. When the Full status read finished, `welcome_skipped` and `welcome_shown` carry its duration in `welcome_full_status_ms`, for both arms. An unfinished read has no duration. Each reason is sent once per browser, site and account, so this is not a sample of every lookup. See coverage and limits below. |
| `welcome_shown` | The welcome dialog became visible. The default Mermaid tab adds no selection event. |
| `welcome_tab_changed` | An active mouse or keyboard tab change. `welcome_tab` is `mermaid`, `drawio` or `openapi`. `welcome_selection` holds the fixed display label, such as `Preview · OpenAPI`. |
| `welcome_gallery_clicked` | The primary gallery button was clicked. Navigation may fail, so use the next event for arrivals. |
| `welcome_dismissed` | A known close carries `welcome_visible_ms`, `welcome_interacted` and `welcome_close_method`. The gallery button adds no dismissal. |
| `welcome_gallery_viewed` | The gallery mounted and its visit could be distinguished from refresh. `welcome_source=welcome` uses the validated handoff. An independent Apps visit (`direct`) requires a local record of a visible welcome for this experiment, account and site in the same browser. Both sources carry the experiment and arm. Direct visits without that record write no visit marker and emit no welcome events. A copied or expired handoff does not count. `welcome_return_visit=true` means an independent entry in a new tab session on a later UTC day, with an earlier measured visit in the same browser for that account and site. Same-tab, cross-device and storage-denied returns are undercounted. |
| `welcome_example_opened` | Active example open or explicit OpenAPI switch after a validated welcome handoff or a direct visit with the same local exposure record. `welcome_source`, `welcome_example` and `welcome_selection` identify the entry and fixed example. The example values are `payment_to_shipping`, `one_login_two_apps`, `store_services`, `look_up_order`, `order_openapi`, `order_status`, and `product_release`. Each distinct example counts at most once per gallery mount. |

When breaking down dismissals in Mixpanel, use `close_button_pointer` for clicks with nonzero click detail (mouse or other pointer), `close_button_keyboard` for zero detail (keyboard and some assistive or programmatic activations), `escape` for Escape handled inside the dialog, and `host_close` for Forge's native close callback. Forge can handle Escape itself and report `host_close`. Historical `close_button` events grouped both button activation methods. Include all three button values for a comparison that spans the change.

The two selection events share `welcome_selection` for a fixed-title breakdown. A true OpenAPI selection in the gallery refers to the Order API docs; the default sequence view adds no extra event. Page titles, URLs, diagram source and email are excluded from custom properties.

Events are kept at 100% for the short pilot and use no forced session replay. As a planning bound, 150 welcome recipients with three manual tab changes each yield at most 750 dialog events at that interaction rate. A measured gallery visit can add one view and seven distinct examples. If those 150 recipients each make one measured visit and open every example, that adds up to 1,200 events. Repeat visits can increase this estimate. The site-wide Apps entry by itself generates no welcome events. Recheck actual traffic before expanding or changing this sampling policy.


### Skip diagnostics and event volume

The existing survey lookup proves an active pilot assignment. A known pilot can report a terminal gate on that visit. When an earlier banner or a failed lookup prevents confirmation, the browser keeps up to 12 recent unique reasons per browser, site and account for 14 days. A later lookup that verifies membership can send all 12 plus the current reason. A conclusive miss or expiry of the current assignment clears the queue. No confirmation means no upload. Survey priority, client GET failures and an assignment timeout can remain unknown for people who never return.

For a backfill, use `welcome_skip_backfilled` and group by `welcome_skip_occurred_at_ms`. The `welcome_arm` value comes from the confirming visit, so membership at the original time is unknown. Mixpanel's Track endpoint uses the first submission time and [accepts timestamps from the last five days](https://docs.mixpanel.com/docs/tracking-methods/sdks/javascript#importing-historical-events).

The browser persists the event ID before beacon submission and marks the reason sent after acceptance. A failed marker write leaves the same ID and submission time available on retry. Browser acceptance does not prove Mixpanel ingestion. The best-effort limit is one distinct event per reason per browser, site, account and experiment. With 66 reason codes and an assumed 150 confirmed browser/account/site units, that scenario allows 9,900 distinct events. Two browsers per account would allow 19,800. New browsers, cleared storage and concurrent tabs can increase that number. There is no additional sampling, server event or forced replay.
