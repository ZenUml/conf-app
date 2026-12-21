# Recovered macro activity in the original board format

The production PNG handler renders the same six fictional Forge sites and free Marketplace licence records in both images. The reference has no usable activity source. The candidate reads the matching local fixture snapshot and counts observed macro events by Sydney day. The site layouts, axes, bars, date legend and original stage markers are shared. Both PNGs are 1404 × 330 crops of the entire panel.

- [Before](before.png): `db1ebd2c1` and the existing source with no activity coverage.
- [After](after.png): `bca904445` with a synthetic snapshot reproducing the audited totals. Installed 4 vs 2, Opened 3 vs 1, Created 3 vs 1, Active 3d+ 0 vs 0, Commercial 0 vs 0.
- Production release `8cda16f35` served the same aggregates after its refresh. Its actual site names, activity data and raw export are private.

To reproduce, run `python render.py /path/to/old/ink-display/board before before.png` and `python render.py /path/to/new/ink-display/board after after.png` with the board's Python environment and Pillow.
