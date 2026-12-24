# PR #1742 • Daily deletion tests

Baseline `96666915941678750effc9091378885b6efaf4db` reproduced a timeout and cross-test writes in the earlier investigation using a temporary 3 s limit on the first bulk test. See the PR for the seed breakdown.

Candidate `b5c1dad335675527ba1b7a9db6c18c802a4a7c8c` ran on macOS with Node v24.20.0, in-memory SQLite and local KV and R2 maps. No customer stores were accessed. The earlier single run under extreme load had two timeouts. This acceptance run measures behavior below a one-minute load average of 60 at launch.

Run the following once for each seed in [the log](loop50.txt), in order, waiting for each process to exit and for load to fall below 60 before starting the next.

```sh
node_modules/.bin/vitest --run scripts/delete-site-data/daily.spec.mjs --sequence.seed="$seed" --reporter=verbose
```

The log records the rounded start load, exit code, Vitest count, slowest reported test and rounded elapsed time. [Screenshot](loop50.png) shows the unchanged log opened as plain text in Chromium. No product UI changed.

All 50 distinct seeds returned exit 0 with 18/18 tests each. Logged start loads ranged from 15 to 39. The slowest reported test took 110 ms. Chromium viewport was 720 × 810.
