# PR 1662 evidence

Baseline: `da5c63b7cccf8572d546c6eb3cbc8eb284933e57`. Candidate: `b5b7cd310c480e499f25c5d53fa39620e6878ed7`.

The PNG captures actual aggregate stdout in a local Chromium browser at 1180×980. The two columns use the same read-only Raw Export snapshot with the cutoff fixed at 2026-12-17 22:36:03 UTC. The original page-ID diagnostic returns two candidate events. The candidate joins on site and page, excludes one same-site backend export and an earlier event from another site, and leaves each seven-day outcome unknown at this cutoff. An independently retained 48-row creation archive matches all 48 site-and-page keys. The later controlled outcomes were not evaluated.

Reproduce the portable tests in the candidate checkout:

```sh
python3 -B -m unittest discover -s .claude/skills/onboarding-funnel/scripts
node --test scripts/ci/agent-text/*.node-test.mjs
```

The regression fixtures are fictional. The actual historical run uses a private manifest and archived exports. Customer identifiers, raw data, authentication, and the private manifest are absent from this evidence bundle.
