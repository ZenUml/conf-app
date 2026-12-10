// Full's soak check: group Mixpanel Raw Export rows into the rows the old JQL
// query returned, {key: [window, signature, tenant], value: {sum, count}}.
//
// The error rule and the signature come from the error radar's signature.js,
// the only implementation of both. Filters match the radar's aggregate.js:
// exact error rule, internal-domain contains-match, $insert_id dedupe (Raw
// Export can deliver an event twice; the query APIs deduped).
//
// Usage: node soak_aggregate.js '{"variant":"lite","internal":[...],"windows":[[startMs,endMs],...]}' < export.ndjson

const path = require('node:path');
const { radarIsErrorEvent, radarSignature } = require(path.join(__dirname, '../../error-radar/scripts/signature.js'));

// Renaming an error class (Error -> RemoteCallError) changes the leading
// "<Class>Error: " of the message but not the failure. The radar keeps it in
// the signature (its report shows the class); the soak gate compares windows
// weeks apart, so it drops that one prefix before the signature is built.
// Baseline and current window both pass through here, so they stay comparable.
const ERROR_CLASS_PREFIX = /^(?:[A-Za-z_$][\w$]*)?Error:\s*/;

function soakSignature(name, props) {
  const field = props.error_message !== undefined ? 'error_message' : 'event_label';
  const msg = props[field];
  if (typeof msg !== 'string') return radarSignature(name, props);
  return radarSignature(name, Object.assign({}, props, { [field]: msg.replace(ERROR_CLASS_PREFIX, '') }));
}

function createAggregator({ variant, internal, windows }) {
  const rows = new Map();
  const seen = new Set();
  function windowOf(ms) {
    for (let i = 0; i < windows.length; i++) if (ms >= windows[i][0] && ms < windows[i][1]) return i;
    return -1;
  }
  function add(e) {
    const p = e.properties || {};
    if (p.product_type !== variant) return;
    const win = windowOf(Number(p.time) * 1000); // Export `time` is UTC seconds.
    if (win < 0) return;
    if (!radarIsErrorEvent(e.event, p)) return;
    const domain = p.client_domain || '(none)';
    if (internal.some((d) => domain.indexOf(d) !== -1)) return;
    if (p.$insert_id) {
      const id = `${e.event}\u0000${p.distinct_id}\u0000${p.$insert_id}`;
      if (seen.has(id)) return;
      seen.add(id);
    }
    const key = [win, soakSignature(e.event, p), domain];
    const k = JSON.stringify(key);
    const row = rows.get(k) || { key, value: { sum: 0, count: 0 } };
    row.value.sum += 1 / (Number(p.sample_rate) || 1);
    row.value.count += 1;
    rows.set(k, row);
  }
  return { add, result: () => [...rows.values()] };
}

function aggregate(events, opts) {
  const agg = createAggregator(opts);
  events.forEach(agg.add);
  return agg.result();
}

module.exports = { aggregate, createAggregator };

if (require.main === module) {
  const agg = createAggregator(JSON.parse(process.argv[2]));
  require('node:readline').createInterface({ input: process.stdin, crlfDelay: Infinity })
    .on('line', (line) => { if (line.trim()) agg.add(JSON.parse(line)); })
    .on('close', () => process.stdout.write(JSON.stringify(agg.result())));
}
