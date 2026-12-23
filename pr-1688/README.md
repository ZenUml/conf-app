# Lite to Full conversion: before and after output

Real output of the unit tests that run whole conversion ticks against an in-memory Confluence. All pages and ids are synthetic. No site was contacted.

| PR | Tests at | BEFORE implementation | AFTER implementation |
|---|---|---|---|
| #1688 | `61d2ecbf6` | `c38990abc` (main) | `61d2ecbf6` |
| #1689 | `b79d1ec88` | `61d2ecbf6` | `b79d1ec88` |
| #1698 | `94f377230` | `b79d1ec88` | `94f377230` |

BEFORE puts the older `src/lite-full-conversion.ts` and `functions/conversion/service.ts` under the new tests. `render.cjs` draws each `.txt` as the `.png` beside it; timings are removed and file paths shortened in the image.

Limits: this shows our code against a simulated Confluence, not Confluence itself. No conversion job was queued on any site.
