# PR 1575, real Confluence check, head 4ad26c069

Build under test: PR preview environment, merge candidate e86a181 (4ad26c069 into main 6c32e7e49).
Site: internal test site. Account: a test robot account. Browser: headless Chrome 1400x900, run 2026-12-26/27.
Flag: on for the preview environment; "off" runs override the cached flag answer in the test browser only. No flag was changed.
Images are cropped to page content. All data shown is test data.

Some early shots (02-16) have a debug bar on, and show small dark dashes and orange blocks on the sequence diagram.
They were not seen in shots taken with the debug bar off. The cause was not examined.

| File | Shows |
|---|---|
| 02-comment-mode | comment mode hint and frame |
| 04-posted | new pin and card |
| 07-reply-reload | reply still there after reload |
| 10-resolved | resolved thread |
| 16-card-copied | copy link |
| 30-reader-page, 32-reader-card | reader without comment permission: read only |
| 40-flag-off, 42-flag-off-more | flag off: no Comment, pins or menu item |
| 58-moved-reload | moved pin after reload |
| 77-stale-card | pins after the diagram was edited |
| 81-after-cleanup | one load where edited-diagram pins were drawn as current (see PR body) |
