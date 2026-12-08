// Run: node --test .claude/skills/error-radar/scripts/aggregate_test.js
const test = require('node:test');
const assert = require('node:assert');
const { aggregate } = require('./aggregate.js');

const INTERNAL = ['zenuml', 'lite-stg'];
// 2026-12-05T23:30:00Z and 2026-12-06T00:30:00Z
const LATE = 1796513400;
const EARLY = LATE + 3600;

function ev(event, props) {
  return { event, properties: Object.assign({ time: LATE, distinct_id: 'u1', client_domain: 'acme.atlassian.net', app_version: 'v1' }, props) };
}

function byKey(rows) {
  const out = {};
  for (const r of rows) out[r.key.join(' || ')] = r.value;
  return out;
}

test('counts error events by UTC day, signature, tenant and version, weighted by sample_rate', () => {
  const { counts } = aggregate([
    ev('save_failed', { error_message: 'boom 123', $insert_id: 'a' }),
    ev('save_failed', { error_message: 'boom 456', sample_rate: 0.1, $insert_id: 'b' }),
    ev('save_failed', { error_message: 'boom 789', time: EARLY, $insert_id: 'c' }),
  ], INTERNAL);
  const sig = 'save_failed | - | - | - | boom <n>';
  assert.deepStrictEqual(byKey(counts), {
    [`2026-12-05 || ${sig} || acme.atlassian.net || v1`]: { count: 2, sum: 11 },
    [`2026-12-06 || ${sig} || acme.atlassian.net || v1`]: { count: 1, sum: 1 },
  });
});

test('applies the exact error rule, not the substring prefilter of the export', () => {
  const { counts } = aggregate([
    ev('save_failed_diagnosed', { $insert_id: 'a' }),            // matched "_failed" in the export filter
    ev('save_failed', { product: 'docat', $insert_id: 'b' }),     // another product
    ev('create_attachment_failed', { $insert_id: 'c' }),          // duplicate of attachment_upload_failed
    ev('save_failed', { client_domain: 'lite-stg.atlassian.net', $insert_id: 'd' }), // internal site
    ev('legacy_thing', { event_category: 'error', event_label: 'x', $insert_id: 'e' }),
  ], INTERNAL);
  assert.deepStrictEqual(counts.map((r) => r.key[1]), ['legacy_thing | - | - | - | x']);
});

test('missing tenant and version get the same placeholders as before', () => {
  const { counts } = aggregate([ev('save_failed', { client_domain: undefined, app_version: undefined, $insert_id: 'a' })], INTERNAL);
  assert.deepStrictEqual(counts[0].key.slice(2), ['(none)', '-']);
});

test('drops duplicate deliveries of one event by $insert_id', () => {
  const { counts } = aggregate([
    ev('save_failed', { $insert_id: 'same' }),
    ev('save_failed', { $insert_id: 'same' }),
  ], INTERNAL);
  assert.strictEqual(counts[0].value.count, 1);
});

test('counts distinct users per UTC day and signature, unweighted', () => {
  const { users } = aggregate([
    ev('save_failed', { distinct_id: 'u1', sample_rate: 0.1, $insert_id: 'a' }),
    ev('save_failed', { distinct_id: 'u1', $insert_id: 'b' }),
    ev('save_failed', { distinct_id: 'u2', client_domain: 'other.atlassian.net', $insert_id: 'c' }),
    ev('save_failed', { distinct_id: 'u3', time: EARLY, $insert_id: 'd' }),
  ], INTERNAL);
  assert.deepStrictEqual(byKey(users), {
    '2026-12-05 || save_failed | - | - | - | -': 2,
    '2026-12-06 || save_failed | - | - | - | -': 1,
  });
});
