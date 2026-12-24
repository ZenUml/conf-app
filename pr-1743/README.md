# Publish step regression results

Run `pnpm exec vitest --run tests/unit/pagesBranchPlumbing.spec.ts --reporter=verbose` using the tests from 8f63efe0681efbe118d26d6fd285f9c970e1eb75 against the action from 760cd358b5c982870800b11e6620198a38d08e3b and then the action from 8f63efe0681efbe118d26d6fd285f9c970e1eb75.

Bash ran the action script with synthetic stdout and stderr and a stubbed deploy command on macOS. The two failure cases for the filter use a stub that drains stdin and returns 23. No live release was run.

The screenshot shows the Vitest output excerpts in before.txt and after.txt. Repeated suite prefixes, fixture URLs and unrelated test lines are omitted. The initial run changed part of a longer host and returned 23 instead of 7 for simultaneous failures. Both cases passed after the change.
