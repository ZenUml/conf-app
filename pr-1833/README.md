# PR 1833 evidence

- BEFORE: main 41bb0368f. AFTER: dbe6b1c85.
- before-main.png: public run page 52452472017 (Build preparation on main), Build and Unit Test failed.
- after-pr.png: public run page 52457021530 (PR checks on dbe6b1c85).
- order-repros.txt: local output, Node 24, pnpm 10.34.5. For each line:
  pnpm exec vitest --run --maxWorkers=1 --minWorkers=1 --sequence.seed=<seed> src/lite-full-conversion.roundtrip.spec.ts <second file>
