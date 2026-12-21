import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
const root = process.cwd();
const fromWrangler = createRequire(realpathSync(resolve(root, 'workers/cron-aggregate/node_modules/wrangler/package.json')));
const { Miniflare, createFetchMock } = fromWrangler('miniflare');
const { build } = fromWrangler('esbuild');
const before = '8267c6e8f';
const migrations = [
  '0013_add_analytics_platform.sql', '0025_add_feedback_report.sql',
  '0026_add_feedback_screenshot_metadata.sql', '0027_store_feedback_screenshot_in_d1.sql',
  '0032_agent_link_oauth_refresh_ledger.sql', '0049_macro_dashboard_coverage.sql',
  '0050_macro_dashboard_isolation.sql', '0051_macro_dashboard_receipt_time.sql',
];
const step1 = '2026-12-24T02:00:00.000Z';
const step2 = '2026-12-25T02:00:00.000Z';
const token = 'local-test-only';

async function migrate(db, name) {
  const text = readFileSync(resolve(root, 'functions/migrations', name), 'utf8')
    .split('\n').filter(line => !line.trim().startsWith('--')).join('\n').trim();
  const statements = [];
  let statement = '';
  for (const line of text.split('\n')) {
    statement += '\n' + line;
    const trigger = /^\s*CREATE TRIGGER\b/i.test(statement);
    if (trigger ? /^END;\s*$/.test(line) : /;\s*$/.test(line)) {
      statements.push(db.prepare(statement));
      statement = '';
    }
  }
  assert.equal(statement.trim(), '');
  await db.batch(statements);
}

async function scenario(mode) {
  const result = await build({
    stdin: { resolveDir: root, sourcefile: 'local-coverage-probe.ts', contents: `
      import cron from './workers/cron-aggregate/src/index.ts';
      import { onRequest } from './functions/api/macro-dashboard.ts';
      export default {
        async fetch(request, env, ctx) {
          const url = new URL(request.url);
          if (url.pathname === '/test-cron') {
            await cron.scheduled({ scheduledTime: Date.parse(url.searchParams.get('time')) }, env, ctx);
            return Response.json({ ok: true });
          }
          return onRequest({ request, env });
        }
      };
    ` },
    write: false, bundle: true, format: 'esm',
    plugins: mode === 'before' ? [{
      name: 'main-baseline',
      setup(builder) {
        builder.onLoad({ filter: /(?:workers\/cron-aggregate\/src\/index|functions\/api\/macro-dashboard)\.ts$/ }, args => {
          const relative = args.path.slice(root.length + 1);
          return {
            contents: execFileSync('git', ['show', before + ':' + relative], { encoding: 'utf8' }),
            loader: 'ts',
            resolveDir: dirname(args.path),
          };
        });
      },
    }] : [],
  });
  const agent = createFetchMock();
  agent.disableNetConnect();
  const cloudflare = agent.get('https://api.cloudflare.com');
  cloudflare.intercept({ path: '/client/v4/accounts/00000000000000000000000000000000/analytics_engine/sql', method: 'POST' })
    .reply(200, { data: [{ product: 'lite', hour: '2026-12-21 13:00:00', requests: 50, errors: 6, disabled: 0 }] }).persist();
  const sampleViews = Array.from({ length: 5 }, () => JSON.stringify({
    event: 'macro_viewed', properties: { product_type: 'lite', time: Date.parse('2026-12-21T14:01:00.000Z') },
  })).join('\n');
  const mixpanel = agent.get('https://data.mixpanel.com');
  mixpanel.intercept({ path: path => path.startsWith('/api/2.0/export?') }).reply(200, opts =>
    opts.path.includes('from_date=2026-12-21') ? sampleViews : '').persist();
  const runtime = new Miniflare({
    modules: true, script: result.outputFiles[0].text,
    compatibilityDate: '2024-11-11', compatibilityFlags: ['nodejs_compat'],
    d1Databases: ['DB'],
    bindings: {
      MACRO_DASHBOARD_READ_TOKEN: token,
      MACRO_DASHBOARD_ROUTE_DATASET: 'macro_dashboard_route_prod',
      MACRO_DASHBOARD_ANALYTICS_ACCOUNT_ID: '00000000000000000000000000000000',
      MACRO_DASHBOARD_ANALYTICS_READ_TOKEN: token,
      MIXPANEL_SA_USER: 'fictional', MIXPANEL_SA_SECRET: token,
    },
    fetchMock: agent,
  });
  try {
    const db = await runtime.getD1Database('DB');
    for (const file of migrations) await migrate(db, file);
    await db.prepare(`INSERT INTO MacroDashboardFirstIngest VALUES
      ('diagramly','2026-12-21T11:16:59.271Z'), ('lite','2026-12-21T11:34:30.187Z'),
      ('full','2026-12-21T23:26:52.818Z'), ('asyncapi','2026-12-21T11:34:30.187Z')`).run();
    await db.prepare(`INSERT INTO MacroDashboardCoverageInterval
      VALUES (42,'lite','example-quiet-site','2026-12-21T16:00:00.000Z','2026-12-21T17:00:00.000Z')`).run();
    if (mode === 'after') {
      await migrate(db, '0052_macro_dashboard_product_coverage.sql');
      const site = await db.prepare('SELECT id, cloudId, isComplete FROM MacroDashboardCoverageInterval WHERE id = 42').first();
      assert.deepEqual(site, { id: 42, cloudId: 'example-quiet-site', isComplete: 1 });
      console.log('AFTER migration preserved', JSON.stringify(site));
    }
    for (const time of [step1, step2]) {
      const cron = await runtime.dispatchFetch('http://localhost/test-cron?time=' + encodeURIComponent(time));
      assert.equal(cron.status, 200, await cron.text());
      for (const product of ['diagramly', 'lite', 'full', 'asyncapi']) {
        const response = await runtime.dispatchFetch('http://localhost/api/macro-dashboard?' + new URLSearchParams({
          kind: 'coverage', product, start: '2026-12-21T11:00:00Z', end: '2026-12-23T02:00:00Z', limit: '20',
        }), { headers: { Authorization: 'Bearer ' + token } });
        const data = await response.json();
        assert.equal(response.status, 200);
        console.log(mode.toUpperCase(), time, product, response.status, JSON.stringify(data));
        const globalRows = data.rows.filter(row => row.scope === 'product');
        if (mode === 'before' || product === 'asyncapi') {
          assert.equal(globalRows.length, 0);
        } else {
          const end = time === step1 ? '2026-12-22T02:00:00.000Z' : '2026-12-23T02:00:00.000Z';
          assert.equal(data.lastCompleteAt, end);
          assert.equal(globalRows.at(-1).end, end);
          if (product === 'lite') {
            assert.equal(globalRows[0].end, '2026-12-21T13:00:00.000Z');
            assert.equal(globalRows[1].start, '2026-12-21T15:00:00.000Z');
            assert.equal(globalRows[1].end, '2026-12-22T00:00:00.000Z');
          }
        }
      }
    }
  } finally {
    await runtime.dispose();
    await agent.close();
  }
}
await scenario('before');
await scenario('after');
