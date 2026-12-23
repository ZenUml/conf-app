# PR 1726: welcome dialog with and without the first-touch waiver

Head `36d93a14a`, deployed by [PR validation run 51407695567, attempt 2](https://github.com/ZenUml/conf-app/actions/runs/51407695567) to our own test site. 2026-12-23 19:07 to 19:10 UTC, 1440x900, one agent-browser session driven over CDP.

1. `1-no-waiver.png`: the site has an active assignment and no first-touch record. The backend answers `pilot_first_touch_missing`. No dialog.
2. `2-waiver.png`: same page and build. The assignment now also has `first_touch_waived_for` with this site's cloud ID (it was rewritten, so its expiry is two minutes later). The dialog opens.
3. `3-waiver-again.png`: reload after step 2. No second dialog.

`backend.json` holds the real response bodies. Limits: the test account has created diagrams, so in this browser only the "diagrams created by me" search was replaced with an empty result. Step 3 is stopped by the browser's own marker, so it does not test the server's one-per-user claim. Analytics requests were intercepted. The page byline is masked. An earlier load, about 15 seconds after the first key write, still got the cached "no assignment" answer and was discarded. The staging KV key was deleted afterwards and read back as absent; one claim row for the test account remains in staging D1.
