/** Runs the whole procedure on synthetic sites in a local D1, KV and R2. It has no access to staging or production. */
import { deepStrictEqual } from 'node:assert/strict';
import { deleteSiteData } from './delete.mjs';
import { currentInstalls, everything, installHistory, NEIGHBOUR, NOW, openLocal, seed, TARGET } from './fixture.mjs';
import { report } from './report.mjs';

export async function rehearse() {
  const { env, dispose } = await openLocal();
  try {
    await seed(env);
    const others = await everything(env, TARGET);
    const run = (options) => deleteSiteData({
      cloudId: TARGET, env, readInstalls: async () => currentInstalls(), history: installHistory(), now: NOW, batchSize: 2, record: () => {}, ...options,
    });

    console.log('1. Default run for the site that is gone: count only');
    report(await run());

    console.log('\n2. --execute for the neighbour, which is still installed');
    report({ ...await run({ cloudId: NEIGHBOUR, execute: true }), counts: {} });

    console.log('\n3. --execute, stopped after 12 batches');
    let batches = 0;
    const stop = ({ event }) => { if (event === 'deleted' && ++batches === 12) throw new Error('stopped after 12 batches'); };
    await run({ execute: true, record: stop }).catch((error) => console.log(`  ${error.message}`));

    console.log('\n4. --execute again');
    const records = [];
    report(await run({ execute: true, record: (line) => records.push(line) }));

    deepStrictEqual(await everything(env), others);
    console.log(`\n5. All ${Object.values(others).flat().length} rows and objects of other owners are unchanged`);
    console.log(`\n6. Last line of the record\n  ${JSON.stringify(records.at(-1))}`);
  } finally {
    await dispose();
  }
}
