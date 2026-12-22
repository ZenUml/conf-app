# Approved New Customers lower-bound layout

Both images use the same fictional site names, current and prior installation counts and page geometry. They were served by the actual board PNG handler and cropped to the full 1404 × 330 panel.

- BEFORE `63f609637`, with first-party observations and no certified aggregate. The current activity figures appear as dashes.
- AFTER `56ef7d828`. Current activity figures show lower bounds with floored, parenthesized percentages at the original coordinates. The comparison bars annotate their own bounds, and a covered read with no observation says Not seen.
- Production board release `aebd96f2e` used the same rendering code. The local production PNG and refresh cache matched an independent reconciliation. The verification date was 22 December 2026.

To reproduce, run `python render.py /path/to/board before before.png` and the matching `after` invocation with Pillow installed. This fixture needs no credentials.
