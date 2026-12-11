# PR #1615 — More menu frame fit
     
- Before: internal Lite staging, bundle `index-Ci9TcpA0.js`, using a synthetic Sequence fixture. At 99 px, the Embed menu occupied x −181.8…28.2. At 197 px it occupied x −93.8…116.2. See [browser measurements](before/sequence-measurements.json).
- After: Storybook, PR head `0d8752d00`. The same menu and its labels fit and the final action remains keyboard-reachable at 99 and 197 px. The suite passed 163 browser checks.
- The live PR matrix is being collected. Baseline fixtures have been purged.
