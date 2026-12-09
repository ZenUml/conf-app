# Forge user token: anonymous viewers and guests

Moved from the root `CLAUDE.md` on 2026-12-04; the rules stay there in short form.

## Anonymous viewers get no Forge user token (guests: changed 2026-11-10/11)

Forge omits `x-forge-oauth-user` on `invokeRemote` when no user is in session; the token is "only sent for invocations that have a user in session". Every backend endpoint that requires that header then fails: `magic-writeback`, `forge-upload-attachment`, `forge-custom-content`, `metrics-cache/snapshot`, `api/diagram-impact` (and, until its removal on 2026-12-09, `api/architecture-tokens/related`). The FIT carries no account-type claim, so the backend can only observe "user token absent". Macros render for guests since ZEN-1170 (2026-05-22) and for anonymous visitors since `c7fb3658` (2026-10-06). Guests still save diagrams, because the frontend bridge (`requestConfluence`) runs as the guest.

**Before 2026-11-10/11 (observed):** unlicensed (guest) viewers got no token either. Atlassian's [unlicensed-users guide](https://developer.atlassian.com/platform/forge/access-to-forge-apps-for-unlicensed-users/) said Confluence guests "can't make asUser calls" (open suggestion [ECO-1450](https://jira.atlassian.com/browse/ECO-1450)). On 2026-10-08, on one Lite customer site, guests (real accounts, each confined to one space) produced ~95% of all `magic_writeback_completed` `unavailable` outcomes; `magic-writeback.ts` answered them with 401.

**What changed (2026-11-17 diagnosis):**

| Statement | Basis |
|---|---|
| On that site, guests' 403s on `/api/architecture-tokens/related` stopped between 2026-11-10 15:40Z and 2026-11-11 00:27Z, with no deploy or flag change on our side. Before that, Cloudflare 401/403 counts for the path matched Mixpanel `related_diagrams_lookup_failed` `error_kind: network` (19,276 vs 19,013, 10-19 to 11-10). | Observed |
| A production tail on 2026-11-17: 0 of 1,593 requests answered 403. The 67 requests without `x-forge-oauth-user` were all `POST /forge-user-behavior` from `remote-page-behavior-trigger`, a product trigger with no user in session by design. | Observed |
| Atlassian announced on 2026-11-02 that Forge is enabling user tokens for unlicensed users on function and Remote invocations, and that the change does not allow anonymous access ([changelog entry, CHANGE-3536](https://developer.atlassian.com/platform/forge/changelog/#CHANGE-3536); the page states no effective date). | Documented (re-read 2026-11-17; the entry is matched by title, the page does not print the ID) |
| That this change is what stopped the 403s. | Inferred |
| Anonymous viewers still get no token. | Documented only; not measured |

**Telemetry trap:** `callRemote` throws on any non-200, and the removed `RelatedDiagramsFooter.vue` recorded every such throw as `error_kind: network`. Those ~19,000 "network" failures were HTTP 403. Any new caller of `callRemote` that reports failures must read the HTTP status, not assume a network error.

Rules:

- **Frontend:** before any `callRemote` that needs the user token, gate anonymous viewers (no `accountId` in the Forge context). The guest gate (`isGuest: true` from `GET /wiki/rest/api/user/current` via the bridge, cached per site+account in localStorage; `isExternalCollaborator` is deprecated) is possibly redundant now. Keep it until the platform change has proved stable, then re-evaluate. `view.getContext()` documents no `accountType`, and the resolver-context `accountType` does not exist for a remote-only app.
- **Backend:** a valid FIT without `x-forge-oauth-user` is a no-user invocation, not an auth failure. Answer `403 { error: 'no_user_credential' }`, never 401, and never fall back to the app token to act for that viewer.
- **Diagnosis:** `wrangler pages deployment tail <deployment-id> --project-name conf-lite --format json` shows each request's header set; a 401 with `x-forge-oauth-system` present and `x-forge-oauth-user` absent is this case. Do not read wall time as "which branch ran": the same D1-only path takes ~100 ms via SYD and ~480 ms via SIN/ICN/NRT (round trips to the MEL primary), which looks like a Confluence call and is not one.

