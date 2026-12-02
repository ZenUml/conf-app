# PR 1387 evidence

Storybook (local dev server, PRODUCT_TYPE=lite), viewport 1280x400, candidate 33b49a23d.

- before-mermaid.png: `page-banner-inserthintbanner--mermaid` (current banner)
- default.png, word-swapped-to-drawio.png, expanded.png: `page-banner-inserthintstrip--*`

Story fixtures only; no customer data.

## PR environment (lite-dev, Forge env `pr`, PR validation run 46851041984, head 33b49a23d)

Internal test account and an internal test page, viewport 1440x900. Insert-hint state cleared first.

- prenv-default.png: strip in the real pageBanner iframe, height 64 px
- prenv-expanded.png: after Show me, iframe height 256 px
- Hide: back to 64 px. draw.io link: chip reads drawio. ×: iframe height 0.
- Mixpanel (JQL, client_domain lite-dev): insert_hint_shown, insert_hint_expanded, insert_hint_dismissed (visible_ms 42888, tab drawio), all with insert_hint_design=strip; insert_hint_tab_changed 1.
