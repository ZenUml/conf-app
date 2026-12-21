# Lite welcome second review · ab43b4dd8

Baseline d851cd7cd. The [unassigned and previously exposed browser trace](direct.log) uses real Vue and the Mixpanel SDK with a local Forge bridge fixture and intercepted transport. A new Apps visit and card click wrote no welcome markers, emitted no welcome events and made no survey lookup. After the same account saw and dismissed the welcome, a direct visit and card click carried the welcome arm and experiment without fetching attribution. The marker is scoped to the browser, account, site and experiment. A claim alone does not set it.

## Claim write

Inject a Full installation between the preliminary lookup and SQLite INSERT. [Before](race-original.log), the in-flight claim won. [After](race-after.log), the write rejected it. The endpoint suite covers both bare and ARI IDs on both first admission and a same-ID retry. A missing install event, an exemption still propagating or a later upgrade remains outside this statement's guarantees.

## Variant boundaries

[Variant scan and build fingerprints](variants.json). The former non-Lite builds failed the added Vite check. Each final archive was built from the same clean head, checked against its embedded product and Git revision, then rehashed file by file. File counts include the generated manifest. A branch name containing the word welcome is metadata. The modal check matches the exact mode. These measurements replace the earlier mixed-revision archive.

| Variant | Files | Entry HTML | Entry JS | HTML + direct assets | Gallery key, modal mode and six events |
|---|---:|---:|---:|---:|---|
| Lite | 3,618 | 3,466 | 1,233,846 | 1,836,052 | All present |
| Full | 3,603 | 3,466 | 1,232,058 | 1,832,966 | Zero matches |
| Diagramly | 3,574 | 3,046 | 1,195,839 | 1,761,921 | Zero matches |
| AsyncAPI | 3,596 | 3,387 | 1,229,823 | 1,829,242 | Zero matches |

## Survey timing

Local Miniflare Workers runtime, same handler harness, empty survey namespace and separate assignment namespace. Timings include dispatch and reading JSON. The no-read control omits the site URL. Alternating 200 samples per case after warmup. The slow case injects 100 ms only into the assignment read, 30 requests. Positive checks use a synthetic assigned site and stubbed negative Full status. [Baseline](runtime-before.log) and [candidate](runtime.log).

| Case | Before median / p95 ms | After median / p95 ms |
|---|---:|---:|
| Skip assignment read | 0.60 / 1.27 | 0.63 / 2.01 |
| No assignment | 0.69 / 1.56 | 0.74 / 2.11 |
| Slow assignment | 102.53 / 107.33 | 0.53 / 1.14 |

The extra read still costs work. The survey and assignment reads now overlap. A real survey wins immediately. On an empty response a zero-delay timer lets queued assignment completions run. A late result skips that page without claiming. A subsequent page retries. Only an assigned site starts the additional verification. Normal eligible responses were 200/200 in both builds. These local results do not predict production timing or the rate of skipped welcomes.

## Validation

394 focused tests passed with one worker. [Storybook](story/sb-independent.png) and matching-account Forge Tunnel with scoped remote fixtures [welcome](final-welcome.png), [loading](final-loading.png), [gallery](final-gallery.png) and [survey](final-survey.png). No new installed DEV build. [PR validation run](https://github.com/ZenUml/conf-app/actions/runs/50724977732).
