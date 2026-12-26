# PR #1768: real-page check of the stale comment pin

- Tested build: PR dev environment `pr-1768`, head `726c802aaebd15670ef2266b10f34e19b913791e`, on the team's test site. Confirmed by the Forge environment id in the macro iframe URL.
- Date: 2026-12-26. Browser: headless Chromium (Playwright 1.59.1), 1400×1000.
- Baseline: **`main` was not run on the real page.** The BEFORE behaviour is shown only by the unit test in the PR.
- Fixtures: two test pages (sequence macro, Embed macro) titled "PR 1768 check - stale comment pin …", invented diagram content. The custom content was created by REST API; versions 2 and later were published from the editor or the API.
- Flags, KV, D1: unchanged.

## Steps

1. Version 1: place one pin, reload. The pin is current.
2. Publish version 2 from the editor. Place a second pin. Publish version 3.
3. Copy the warm browser profile three times; reload each 10 times.
4. Forced loads: a Playwright route delays the content fetch, so the cached diagram draws before the answer. Cache variants: current, one version old (seeded), no version field (seeded).
5. Embed macro: pin at version 3, publish version 4, 5 warm reloads, then 3 forced loads with the version 3 entry seeded.
6. Comments off: the script overrides the browser's read of the day-saved flag answer (`zenuml.flagsOfDay:*`), in that browser only. 3 loads per macro: no Comment button, no comment element, no pin; diagram drawn.

## Results

See [loads.md](loads.md) for every load. No load ended with a green pin that was older than the diagram on screen.

In forced loads a pin was green while the **older cached diagram that it belongs to** was on screen, then turned amber when the new version arrived. For the Embed macro, a separate probe counted the drawn `audit()` messages (1 before the answer: version 3; 2 after: version 4). The screenshots are `4-` and `5-`.

## Limits

- None of the 30 warm sequence loads or 5 warm Embed loads drew the diagram before the fetch answered, so they do not exercise the failing order. Only the forced loads do.
- The first forced batch lost 7 of 15 loads to a harness wait that was too short (8 s delay). The second batch (20 s) read 15 of 15.
- The "no version" cache entry was seeded, not written by an older build.
- One diagram type (ZenUML sequence), one browser, one signed-in user.

## Files

`loads.md`, seven screenshots (footer cropped, comment author masked), `lib.js`, `loads.js`, `off.js` (capture scripts; they need a signed-in session file that is not included).
