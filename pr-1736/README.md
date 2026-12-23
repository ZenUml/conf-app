# PR #1736: first-view parallel download

- BEFORE: `f0925b62b` (main). AFTER: `6fc5b548b`. Both are real Lite production builds (`dist`), served over local HTTP/2 with brotli.
- The app runs in an iframe with a fake Forge bridge. Content request: 700 ms on the server. Forge context: 150 ms. Headless Chromium, 1440x900. Fictional diagrams only.
- Every run is a new browser context (cold cache). BEFORE and AFTER alternate, and the order flips on each round.
- Networks: none; 10 Mbps with 40 ms latency; Fast 3G (1.6 Mbps, 150 ms latency).
- `snap-<network>-<before|after>.png`: same moment after navigation (10 Mbps: 2.2 s; Fast 3G: 7.55 s).
- `fetch.jsonl` (content must be fetched), `cached.jsonl` (content already in the browser): one row per run, `drawn` = ms until the diagram is visible. `python3 stats.py fetch.jsonl cached.jsonl` prints `summary.txt`.
- `not-adopted-all-at-once.jsonl`: the first variant, which started the viewer and Mermaid together.
- `bench.mjs` timing, `snap.mjs` screenshots, `checks.mjs` multi-diagram and failure checks. Replace the `/path/to/...` paths before running; `run/k.pem` and `run/c.pem` are a self-signed certificate.
- Limits: a lab host, not Confluence. Absolute times are not production times.
