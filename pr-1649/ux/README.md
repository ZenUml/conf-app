# Lite welcome follow-up

Chrome Storybook captures of 3ccd67a55 and 82a86a261. The installed DEV modal measured 648 × 460, 904 × 460 and 950 × 460 in 768, 1024 and 1280 px windows. At 648 px, the original drawing area ended 122 px beyond the frame and the final sentence ended 20 px below the viewport. The candidate fits all three measured sizes. At less than 600 px it stacks and allows vertical scrolling.

| Storybook | Before | After |
|---|---|---|
| 648 px · Mermaid | ![Before](before/sb-648Mermaid.png) | ![After](after/sb-648Mermaid.png) |
| 648 px · draw.io | ![Before](before/sb-648draw.io.png) | ![After](after/sb-648draw.io.png) |
| 648 px · OpenAPI | ![Before](before/sb-648OpenAPI.png) | ![After](after/sb-648OpenAPI.png) |
| Tab after selected preview | ![Before](before/sb-tab1.png) | ![After](after/sb-tab1.png) |
| Next Tab | ![Before](before/sb-tab2.png) | ![After](after/sb-tab2.png) |
| Swagger import held | ![Before](before/sb-loading.png) | ![After](after/sb-loading.png) |
| ZenUML sequence | ![Before](before/sb-seq.png) | ![After](after/sb-seq.png) |

[Stacked](after/sb-480Mermaid.png) · [904 px](after/sb-904Mermaid.png) · [950 px](after/sb-950Mermaid.png) · [API ready](after/sb-ready.png) · [Gallery](after/sb-gallery.png)

The local iframe test caught clipping on all three tabs at 648 px, the inert focus stop, missing loading status and default sequence theme. The built manifest test found a stale swagger-ui-CBSJsBAI.js entry. Both tests pass after the fixes. The Lite build and 45 focused unit tests passed.

Back to page still returns to the article, without its scroll offset. On independent DEV the unanchored host scrolled 631 px and reset after both explicit return and browser Back. The iframe cannot access the cross-origin scroll container. Forge history is app-relative. No guessed heading or scroll restoration is applied. Forge Tunnel and CI staging remain unverified.
