/** Runs the whole procedure on synthetic sites in a local D1, KV and R2. It has no access to staging or production. */
import { deepStrictEqual } from 'node:assert/strict';
import { completedDeletions, runDaily } from './daily.mjs';
import { countWithoutSite, deleteSiteData } from './delete.mjs';
import { currentInstalls, dailyHistory, everything, insert, installHistory, NEIGHBOUR, NOW, openLocal, seed, TARGET } from './fixture.mjs';
import { formatReconcile, reconcile } from './reconcile.mjs';
import { report, reportDaily } from './report.mjs';

export async function rehearse() {
  const { env, dispose } = await openLocal();
  try {
    await seed(env);
    const others = await everything(env, TARGET);
    const run = (options) => deleteSiteData({
      cloudId: TARGET, env, readInstalls: async () => currentInstalls(), history: installHistory(), now: NOW, batchSize: 2, record: () => {}, ...options,
    });

    console.log('1. Default run for the site that is gone: count only');
    report({ ...await run(), withoutSite: await countWithoutSite(env.DB) });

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

    await rehearseDaily(env);
    await rehearseExcluded(env, run);
    await rehearseReconcile(env);
  } finally {
    await dispose();
  }
}

async function rehearseDaily(env) {
  await seed(env);
  const others = await everything(env, TARGET);
  const records = [];
  const goneFor = (days) => dailyHistory((_product, daysAgo) => daysAgo > days);
  const day = async (title, options) => {
    console.log(`\n${title}`);
    try {
      reportDaily(await runDaily({
        env, readInstalls: async () => currentInstalls(), history: goneFor(80), now: NOW, completed: completedDeletions(records), record: (line) => records.push(line), ...options,
      }));
    } catch (error) {
      console.log(`${error.message} Nothing was counted or deleted.`);
    }
  };
  const elevenMore = (daysAgo) => (daysAgo > 90 ? Array.from({ length: 11 }, (_, i) => ({ id: `bulk-${i}`, site: `example-bulk-${i}.atlassian.net`, cloudId: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}` })) : []);
  const lateList = goneFor(80);
  lateList.lite = lateList.lite.filter(({ daysAgo }) => daysAgo >= 3);
  let batches = 0;
  const stop = (line) => { records.push(line); if (line.event === 'deleted' && ++batches === 20) throw new Error('stopped after 20 batches'); };

  await day('7. Daily run, day 79', { history: goneFor(79) });
  await day('8. Daily run, day 80, with D1 alone: count only', { env: { DB: env.DB } });
  await day('9. Daily run with --execute, but the Lite list is 3 days old', { execute: true, history: lateList });
  await day('10. Daily run with --execute, 11 other sites are due', { execute: true, history: dailyHistory((_product, daysAgo) => daysAgo > 5, elevenMore) });
  await day('11. Daily run with --execute, stopped after 20 batches', { execute: true, record: stop });
  await day('12. Daily run with --execute again', { execute: true });
  await day('13. Daily run with --execute on the next day', { execute: true });
  deepStrictEqual(await everything(env), others);
  console.log(`\n14. All ${Object.values(others).flat().length} rows and objects of other owners are unchanged`);
}

async function rehearseExcluded(env, run) {
  await seed(env);
  const version = { appId: '8ad26115-211f-4216-971b-0540f606303d', contentId: 'example-gone-diagram-0', versionNumber: 3, createdAt: '2026-12-28T00:00:00.000Z', seed: 3 };
  await insert(env.DB, 'CustomContentVersion', version).run();
  const contents = async () => {
    const { CustomContent, CustomContentVersion } = await everything(env);
    return [CustomContent, CustomContentVersion].map((rows) => rows.filter(({ contentId }) => contentId === version.contentId));
  };
  const before = await contents();
  console.log('\n15. One diagram has a version with a date of its own: count only');
  report(await run());
  console.log('\n16. The same with --execute');
  report(await run({ execute: true }));
  deepStrictEqual(await contents(), before);
  console.log('\n17. The excluded diagram and its versions are unchanged');
}

async function rehearseReconcile(env) {
  await seed(env);
  const before = await everything(env);
  const compare = async (title, options) => {
    console.log(`\n${title}`);
    console.log(formatReconcile(await reconcile({
      db: env.DB, readInstalls: async () => currentInstalls(), history: dailyHistory((_product, daysAgo) => daysAgo > 80), now: NOW, ...options,
    })));
  };
  await compare('18. The lists compared with D1');
  const broken = { prepare: () => ({ bind: () => ({ all: async () => { throw new Error('no answer'); } }) }) };
  await compare('19. The same when D1 gives no answer', { db: broken });
  deepStrictEqual(await everything(env), before);
  console.log('\n20. The comparison changed nothing');
}
