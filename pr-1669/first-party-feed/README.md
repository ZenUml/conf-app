# First-party activity feed on the original e-ink layout

Both images use the production HTTP PNG handler with the same six fictional Forge and Marketplace sites. BEFORE uses PR head `bca904445` with only the expired historical snapshot. AFTER uses PR head `53cbfa451` with two observed events and zero certified intervals. It confirms Opened for one row and three observed Sydney dates for another. The current cohort remains unknown for all three behavior metrics. The fully covered prior cohort retains 1 Opened, 1 Created and 0 Active 3d+.

Production e-ink release `0f2a1732d` showed those same cohort totals. Authenticated production reads succeeded for Diagramly, Lite, and Full, with null certification watermarks for all three. The actual tenant-level files stay private.

Generate each PNG with `python render.py /path/to/checkout/ink-display/board before before.png` and the matching `after` invocation from the board's Python environment. The reproducer uses no credentials or external data.
