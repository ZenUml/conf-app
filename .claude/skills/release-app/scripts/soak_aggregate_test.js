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

test('a renamed leading error class does not make a new signature; a different message still does', () => {
  const old = 'Error: HTTP 400: {"error":"Missing required fields"}';
  const renamed = 'RemoteCallError: HTTP 400: {"error":"Missing required fields"}';
  const other = 'RemoteCallError: HTTP 400: {"error":"Invalid payload"}';
  const rows = aggregate([
    ev('report_macro_metrics_failed', { error_message: old, time: T - 604800 + 10 }),
    ev('report_macro_metrics_failed', { error_message: renamed }),
    ev('report_macro_metrics_failed', { error_message: other }),
  ], OPTS);
  const keys = rows.map((r) => r.key.join(' || '));
  const sigs = new Set(rows.map((r) => r.key[1]));
  assert.strictEqual(sigs.size, 2, keys.join('\n'));
  const missing = rows.filter((r) => r.key[1].includes('Missing required fields'));
  assert.deepStrictEqual(missing.map((r) => r.key[0]).sort(), [0, 1]);
  assert.strictEqual(new Set(missing.map((r) => r.key[1])).size, 1);
  assert.ok(missing[0].key[1].includes('HTTP 400'), 'displayed signature stays readable');
});

test('the class prefix is stripped from event_label too, and a bare message is left alone', () => {
  const rows = aggregate([
    ev('x_failed', { event_label: 'TypeError: boom' }),
    ev('x_failed', { event_label: 'boom' }),
    ev('x_failed', { event_label: 'Failed to fetch: boom' }),
  ], OPTS);
  assert.deepStrictEqual(rows.map((r) => r.key[1]).sort(), ['x_failed | - | - | - | Failed to fetch: boom', 'x_failed | - | - | - | boom']);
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

test('only a page known to miss content before the release carries `repeat`, and only for that error', () => {
  const at = (event, page, macro, client, props) => ev(event, { http_status: 404, page_id: page, macro_uuid: macro, client_domain: client, ...props });
  const MISSING = 'load_custom_content_v2_missing';
  const before = { time: T - 86400 }; // in no window
  const rows = aggregate([
    // p1 is known; four reports of two diagrams after the release.
    at(MISSING, 'p1', 'd1', 'a.net'), at(MISSING, 'p1', 'd1', 'a.net'), at(MISSING, 'p1', 'd1', 'a.net'), at(MISSING, 'p1', 'd2', 'a.net'),
    at(MISSING, 'p1', 'd9', 'a.net', before), // history may arrive after the window's events
    // p2 repeats more, but fails only since the release.
    ...Array.from({ length: 6 }, () => at(MISSING, 'p2', 'd3', 'b.net')),
    // p1 also repeats another known error.
    at('save_failed', 'p1', 'd1', 'a.net', before), at('save_failed', 'p1', 'd1', 'a.net'), at('save_failed', 'p1', 'd1', 'a.net'),
  ], OPTS);
  assert.deepStrictEqual(byKey(rows), {
    [`0 || ${MISSING} | - | 404 | - | - || a.net`]: { sum: 4, count: 4, repeat: { sum: 2, count: 2 } },
    [`0 || ${MISSING} | - | 404 | - | - || b.net`]: { sum: 6, count: 6 },
    '0 || save_failed | - | 404 | - | - || a.net': { sum: 2, count: 2 },
  });
});
