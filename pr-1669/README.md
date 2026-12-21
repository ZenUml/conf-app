# New Customers comparison

The production board had four new installations this week and two the prior week. A timeout left macro activity blank on the left and kept old stage marks on the right. The candidate renders directly observed installs and current commercial licence counts and identifies the source event for each listed site.

The PNGs use the same six fictional sites, four current installs, two prior installs and six free licence rows. They were served by the production PNG handler on loopback and cropped to the complete 1,404 × 330 panel. No production customer information is included.

- BEFORE `d514edb6cff2497fd36f4075c2102fa075e2d618`: inject the observed timeout and prior stage marks.
- AFTER `9312cf1df50c24d40db245381de5213fa29a1796`: supply the same Forge and Marketplace records. The macro export is no longer part of the fetcher. Both installation figures are explicit, and the site rows show their observed events.
- Separate production release `356561e477b2aff7c007a5341babd8ea6672374d`: served the revised panel on the Mac. That release also retains the board's existing customer intervention and Forge CLI isolation commits.

Run `python render.py /path/to/baseline/ink-display/board before before.png` and `python render.py /path/to/candidate/ink-display/board after after.png` using the board's Python environment with Pillow. The installation and licence records are synthetic.
