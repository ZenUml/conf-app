# New Customers comparison

The PNGs show the original New Customers format on the local reMarkable board. The scenario uses six fictional sites, four current installs, two prior installs and six free licence rows. The full original panel is rendered through the production PNG handler on loopback. The test does not expose production tenant information.

- BEFORE `aa8a2fa2166b79ae480677888909a9903eaa3bc3`: inject the observed Mixpanel timeout and a previous cached stage result for each site.
- AFTER `db1ebd2c19c29f4cce700ad7aa6441c83984f601`: use the same Forge and Marketplace data. The left side keeps the original counts, five rows, date ranges, legend and bars. The right side keeps the original five numbered stage squares and uses its outlined dash for unverified activity.
- Production release `e3350be2251463d91440820e3387593b67045a52`: the original and repaired live panel match pixel for pixel outside the 15 behavior squares. The served PNG and freshly written source cache show 4 vs 2 installed and 0 vs 0 currently commercial. The live release preserves the separately deployed customer intervention and pinned Forge CLI code.

Run `python render.py /path/to/baseline/ink-display/board before before.png` and `python render.py /path/to/candidate/ink-display/board after after.png` in the board's Python environment with Pillow. Run `python compare.py before.png after.png` to check that only behavior squares can differ.
