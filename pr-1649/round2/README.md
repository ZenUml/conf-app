# Lite welcome and gallery · `6859adb2c`

## Copy and layout

The installed Forge modal is 460 px tall at all three widths. Each row uses the same title, macro explanation and keyboard treatment. Screenshots include only our iframe content.

| Modal width | Preview | Storybook | Isolated DEV |
|---|---|---|---|
| 648 | Mermaid | ![Mermaid at 648](after/sb-648Mermaid.png) | ![Mermaid at 648](native/dialog-768Mermaid.png) |
| 648 | draw.io | ![draw.io at 648](after/sb-648draw.io.png) | ![draw.io at 648](native/dialog-768draw.io.png) |
| 648 | OpenAPI | ![OpenAPI at 648](after/sb-648OpenAPI.png) | ![OpenAPI at 648](native/dialog-768OpenAPI.png) |
| 904 | Mermaid | ![Mermaid at 904](after/sb-904Mermaid.png) | ![Mermaid at 904](native/dialog-1024Mermaid.png) |
| 904 | draw.io | ![draw.io at 904](after/sb-904draw.io.png) | ![draw.io at 904](native/dialog-1024draw.io.png) |
| 904 | OpenAPI | ![OpenAPI at 904](after/sb-904OpenAPI.png) | ![OpenAPI at 904](native/dialog-1024OpenAPI.png) |
| 950 | Mermaid | ![Mermaid at 950](after/sb-950Mermaid.png) | ![Mermaid at 950](native/dialog-1280Mermaid.png) |
| 950 | draw.io | ![draw.io at 950](after/sb-950draw.io.png) | ![draw.io at 950](native/dialog-1280draw.io.png) |
| 950 | OpenAPI | ![OpenAPI at 950](after/sb-950OpenAPI.png) | ![OpenAPI at 950](native/dialog-1280OpenAPI.png) |

## Slow loading and zoom

| Before | After |
|---|---|
| ![Dialog outside the visible window](before-zoom.png) | ![Scrollable content and hint at 150 percent](after-zoom.png) |

The Storybook frame was 840 CSS pixels tall in a 425 px viewport at 1.5× device scale. The original dialog crossed the visible boundary. The new dialog measures the intersection with the host viewport, keeps the controls visible and removes the scroll cue at the end.

[Forge Tunnel welcome](final-welcome.png) · [Loading shell](final-loading.png) · [Gallery](final-gallery.png). The tunnel used a matching CLI account and scoped test eligibility. Gallery content still renders live. The draw.io source uses slate edges and ZenUML uses the renderer's own purple theme.


![gallery-02-skeleton-app](slow/gallery-02-skeleton-app.png)


![gallery-03-rendering-app](slow/gallery-03-rendering-app.png)


![gallery-04-ready-app](slow/gallery-04-ready-app.png)


![welcome-02-dialog-app](slow/welcome-02-dialog-app.png)


![welcome-03-ready-app](slow/welcome-03-ready-app.png)


[POST recovery](slow/POST-recovered.png)


[GET recovery](slow/GET-recovered.png)


The host can still be blank before it loads the iframe. Once the Lite document and Forge context arrive, the shell no longer waits on the app entry bundle. The controlled test held the entry script for 6 s, the gallery route for 2.5 s and selected renderer scripts for 3 s. It held the first welcome PNG for 2.2 s. These delays isolate the app phases and do not represent typical production latency.

## Admission checks

The earlier client could miss a successful claim when the reply arrived after 1.5 s. The original timeout test delayed a successful reply to 2,458 ms. Two subsequent requests returned false. D1 contained one row, but no modal appeared. A late GET had written no row. The regression tests cover retrying only the same pending attempt, checking saved diagrams again and accepting the old empty POST body. An independent browser cannot recover another browser's attempt.

The isolated build uses the test assignment, an analytics sink and a local D1/KV worker. Live feature flag delivery, live analytics and theme adaptation remain outside these checks.

### Installed DEV 2.7.0 results

In Chromium with the top-level page throttled to 50 KB/s and 400 ms latency, the first Forge gallery frame appeared at 190.1 s. The title and six placeholders appeared at 191.6 s, six loading cards at 192.7 s, and the last renderer finished at 202.8 s. The host accounts for most of this cold load. Cross-origin frames may have separate network targets.

The isolated browser delayed the first successful response of each type by 2.2 s **after** the real worker had replied. The POST took 168 ms and was delivered at 2,373 ms. A second visit also hit a slow eligibility query (3,846 ms). The next eligible visit recovered the original claim and opened the welcome. Another reload did not open it. A separate delayed GET reached the client at 2,384 ms and left zero rows before the retry. Each test ended with one row. Timings below are in milliseconds. Each round begins with a fresh navigation and the final repeat check runs after the successful round.

#### POST

```text
round 1
8037 timing GET reply 509
8037 timing status 200 undefined
8037 timing GET delivered 509
8302 timing POST reply 168
8303 timing status 200 true
10110 timing closed
10507 timing POST delivered 2373
seen banner true shown false 24096
round 2
11772 timing closed
14113 timing GET reply 3846
14114 timing status 200 undefined
14114 timing GET delivered 3846
seen banner true shown false 24743
round 3
3706 timing GET reply 221
3706 timing status 200 undefined
3706 timing GET delivered 221
4465 timing POST reply 438
4465 timing status 200 true
4465 timing POST delivered 438
seen banner true shown true 4703
9252 timing GET reply 323
9252 timing status 200 undefined
9253 timing GET delivered 323
9253 timing closed
Repeated after confirmation false
D1 rows after test: 1
```

#### GET

```text
round 1
11475 timing GET reply 183
11476 timing status 200 undefined
13272 timing closed
13677 timing GET delivered 2384
seen banner true shown false 23674
round 2
6040 timing GET reply 480
6040 timing status 200 undefined
6041 timing GET delivered 480
6725 timing POST reply 338
6725 timing status 200 true
6725 timing POST delivered 338
seen banner true shown true 7087
12520 timing GET reply 156
12521 timing status 200 undefined
12521 timing GET delivered 156
12521 timing closed
Repeated after confirmation false
D1 rows after test: 1
```

