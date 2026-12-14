# Lite PR slot checks

[PR 1638](https://github.com/ZenUml/conf-app/pull/1638) at 1a5753382, base c763b48b6. [Forge deployment 2.601.0](https://github.com/ZenUml/conf-app/actions/runs/49258811615/job/151547638390) deployed c2597cce53cb510e5c5f6a75127e5f6a44b71dae. Its tree a8809d30b9b9c2526f1ff056aed84830ef35f7e4 matches the PR head and both [E2E test plans](https://github.com/ZenUml/conf-app/actions/runs/49259473338).

## Independent browser check

Run [probe.cjs](probe.cjs) from a project checkout with the E2E dependencies present. It uses an isolated Chromium context per case, the deployed PR Pages frontend with the built-in seq-edit and openapi-edit samples, and a no-op Forge bridge. It blocks external requests and checks the deployed source SHA before and after each case. A later deployment will change this shared slot. The local test account lacked site access, so the independent authenticated Confluence check was skipped. The signed-in tests run separately in CI.

| Saved sample | DOM observations | Expanded error | Fullscreen review |
| --- | --- | --- | --- |
| Sequence 1440×900 | [Results](sequence-1440.json) | [Actions](sequence-1440-error.png) | [Publish](sequence-1440-review.png) · [Publish all](sequence-1440-multiple.png) |
| Sequence 1728×1117 | [Results](sequence-1728.json) | [Actions](sequence-1728-error.png) | [Publish](sequence-1728-review.png) · [Publish all](sequence-1728-multiple.png) |
| OpenAPI 1440×900 | [Results](openapi-1440.json) | [Actions](openapi-1440-error.png) | [Publish](openapi-1440-review.png) |
| OpenAPI 1728×1117 | [Results](openapi-1728.json) | [Actions](openapi-1728-error.png) | [Publish](openapi-1728-review.png) |

Enter invalid syntax. All three right-side error actions passed center hit testing. The hidden Feedback control could not take focus. Minimize and restore the error, toggle AI Chat and correct the input. Feedback returned whenever the error details disappeared. Open Review and check the left, middle and right of Publish. Escape preserved the input. For Sequence, also edit Mermaid and check Publish all. Confirm discard. The original input returned without a new draft.

## Signed-in CI test locations

The plan assigned [Sequence review](https://github.com/ZenUml/conf-app/actions/runs/49259473338/job/151550080177) and [OpenAPI review](https://github.com/ZenUml/conf-app/actions/runs/49259473338/job/151550080167) to shards 1 and 8. The [Mermaid](https://github.com/ZenUml/conf-app/actions/runs/49259473338/job/151550080096), [PlantUML](https://github.com/ZenUml/conf-app/actions/runs/49259473338/job/151550080137), [Sequence](https://github.com/ZenUml/conf-app/actions/runs/49259473338/job/151550080069) and [OpenAPI](https://github.com/ZenUml/conf-app/actions/runs/49259473338/job/151550080140) syntax tests went to shards 4 through 7. See the PR body for the final CI outcome.
