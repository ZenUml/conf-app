# Lite warning validation for PR #1663

- PR head `c9dcc1b01cac158c8a84ee5c241cd90a8738f0e4`. CI merge candidate `bd42aea46e7e28ab15b75d6e6200195c1d6fe146`.
- Plan: Lite paywall and CSAT page-banner pairs plus smoke and dependencies. Aggregate evidence: 17 planned, 17 passed, zero skipped.
- Screenshot: the real Confluence Forge banner with an ordinary-space fixture at 101 diagrams. The test uses the deployed Pages response and substitutes only the shared CI tenant's confirmed recent-Full paid-rail verdict. The application code and other verdict fields are unchanged.
- The screenshot covers the ordinary warning and its Plan and usage action. The manually exempt no-diagram case passed the offline handler-to-component test. The separate manual Forge Tunnel and long-lived staging checks are pending.

[CI workflow](https://github.com/ZenUml/conf-app/actions/runs/51179337206) · [Aggregate evidence job](https://github.com/ZenUml/conf-app/actions/runs/51179337206/job/158071999343) · [Banner shard](https://github.com/ZenUml/conf-app/actions/runs/51179337206/job/158070173154)
