/** Plans the owners of synthetic diagrams and compares them with an answer key that the planner does not get. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, generate } from './fixture.mjs';
import { makePlan } from './plan.mjs';
import { openReadOnly, readInput } from './queries.mjs';

const folder = mkdtempSync(join(tmpdir(), 'find-diagram-owners-'));
try {
  const file = join(folder, 'synthetic.sqlite');
  const { rows, key } = generate(538);
  createDatabase(file, rows).close();
  const { totals, results, existing } = makePlan(readInput(openReadOnly(file)));
  const answer = ({ contentId, appId }) => key.get(`${contentId}/${appId}`);
  const findings = {};
  for (const { finding } of existing) findings[finding] = (findings[finding] ?? 0) + 1;
  console.log(JSON.stringify({
    totals,
    wrongOwners: results.filter((row) => row.owner && row.owner !== answer(row).owner).length,
    unexpectedResults: results.filter((row) => row.result !== answer(row).result).length,
    filledRowsToLookAt: findings,
  }, null, 2));
} finally {
  rmSync(folder, { recursive: true });
}
