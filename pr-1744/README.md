# Release history checks for PR #1744

Base 96666915941678750effc9091378885b6efaf4db. Candidate d33368659dbaddef649fbe52cce972f42e2b4430.

The before and after files contain the first 21 lines of the Node test output. Run `node --test scripts/ci/release-history.node-test.mjs` on the candidate. To reproduce the baseline, copy just that test file to the base revision and run the same command. The shell entry points use a local GitHub substitute for these tests.

The incident file contains redacted excerpts from separate GitHub requests before this change. The failing page returned HTTP 422. Subsequent reads of that page returned 200. The original incorrect Full selection is shown separately. The cause of the upstream response is unknown.

The preflight file contains actual read-only output from this branch on 2026-12-24 in Melbourne. The first block compares IDs, tags, creation and publication dates, draft flags and target commits against a separate full REST capture. The following blocks retain only the result, tag, SHA, previous tag, gate, source and change counts. They omit log comments, local paths and other drafts. No production publish was attempted.

The PNGs are offline Chromium screenshots of the adjacent plain text files at 1040 CSS pixels wide. The browser uses a dark background and 17 px Menlo text for readability. No app UI is changed.
