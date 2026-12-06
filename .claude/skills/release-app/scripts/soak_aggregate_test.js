// Run: node --test .claude/skills/release-app/scripts/soak_aggregate_test.js
const test = require('node:test');
const assert = require('node:assert');
const { aggregate } = require('./soak_aggregate.js');

// Export `time` is seconds; windows are milliseconds, half-open [start, end).
const T = 1796500000;
const OPTS = {
  variant: 'lite',
  internal: ['zenuml', 'lite-stg'],
  windows: [[T * 1000, (T + 3600) * 1000], [(T - 604800) * 1000, (T - 604800 + 3600) * 1000]],
};

let id = 0;
function ev(event, props) {
  id += 1;
  return {
    event,
    properties: Object.assign(
      { time: T + 60, distinct_id: 'u1', client_domain: 'acme.atlassian.net', product_type: 'lite', $insert_id: `i${id}` },
      props,
    ),
  };
}

function byKey(rows) {
  const out = {};
  for (const r of rows) out[r.key.join(' || ')] = r.value;
  return out;
}

const SIG = 'save_failed | - | - | - | boom <n>';

test('rows keyed [window, signature, tenant], weighted by 1/sample_rate, as the JQL query returned', () => {
  const rows = aggregate([
    ev('save_failed', { error_message: 'boom 1' }),
    ev('save_failed', { error_message: 'boom 2', sample_rate: 0.1 }),
    ev('save_failed', { error_message: 'boom 3', time: T - 604800 + 10 }),
    ev('save_failed', { error_message: 'boom 4', client_domain: undefined }),
  ], OPTS);
  assert.deepStrictEqual(byKey(rows), {
    [`0 || ${SIG} || acme.atlassian.net`]: { sum: 11, count: 2 },
    [`1 || ${SIG} || acme.atlassian.net`]: { sum: 1, count: 1 },
    [`0 || ${SIG} || (none)`]: { sum: 1, count: 1 },
  });
});

test('windows are half-open and compare seconds with milliseconds', () => {
  const rows = aggregate([
    ev('save_failed', { error_message: 'boom 1', time: T }),            // first second: in
    ev('save_failed', { error_message: 'boom 1', time: T + 3600 }),     // end: out
    ev('save_failed', { error_message: 'boom 1', time: T - 1 }),        // before: out
  ], OPTS);
  assert.deepStrictEqual(byKey(rows), { [`0 || ${SIG} || acme.atlassian.net`]: { sum: 1, count: 1 } });
});

test('applies the exact error rule, product_type, internal sites and $insert_id dedupe', () => {
  const rows = aggregate([
    ev('save_failed_diagnosed', {}),                                  // export prefilter superset
    ev('save_failed', { product_type: 'full' }),                      // another variant
    ev('save_failed', { client_domain: 'lite-stg.atlassian.net' }),   // internal site
    ev('create_attachment_failed', {}),                               // counted as attachment_upload_failed
    ev('save_failed', { $insert_id: 'dup' }),
    ev('save_failed', { $insert_id: 'dup' }),
  ], OPTS);
  assert.deepStrictEqual(byKey(rows), { '0 || save_failed | - | - | - | - || acme.atlassian.net': { sum: 1, count: 1 } });
});
