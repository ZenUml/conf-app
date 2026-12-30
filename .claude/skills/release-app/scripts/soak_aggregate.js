// Full's soak check: group Mixpanel Raw Export rows into the rows the old JQL
// query returned, {key: [window, signature, tenant], value: {sum, count}}.
//
// The error rule and the signature come from the error radar's signature.js,
// the only implementation of both. Filters match the radar's aggregate.js:
// exact error rule, internal-domain contains-match, $insert_id dedupe (Raw
// Export can deliver an event twice; the query APIs deduped).
//
// Repeat opens: a page with missing diagrams reports each of them again every
// time it is opened. Only missing content (404) counts here, and only on a page
// of a real tenant that already reported it in the 28 days before window 0: a
// page that starts to fail after the release is what the check must catch. For
// the one such page with the most repeats in window 0, its row also carries
// `repeat: {sum, count}`: the reports of a diagram (macro_uuid) that page had
// already reported in that window. decide() uses it for its second look.
//
// Usage: node soak_aggregate.js '{"variant":"lite","internal":[...],"noTenant":[...],"windows":[[startMs,endMs],...]}' < export.ndjson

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

const KNOWN_PAGE_MS = 28 * 24 * 3600 * 1000;

function isMissingContent(name, props) {
  return name === 'load_custom_content_v2_missing' && Number(props.http_status) === 404;
}

function createAggregator({ variant, internal, windows, noTenant = [] }) {
  const rows = new Map();
  const reported = new Set();
  const pages = new Map(); // tenant + page + signature -> { now: repeats in window 0, rows: Map(row key -> {sum, count}) }
  const knownPages = new Set(); // the same keys, reported in the 28 days before window 0
  const seen = new Set();
  function windowOf(ms) {
    for (let i = 0; i < windows.length; i++) if (ms >= windows[i][0] && ms < windows[i][1]) return i;
    return -1;
  }
  function add(e) {
    const p = e.properties || {};
    if (p.product_type !== variant) return;
    const ms = Number(p.time) * 1000; // Export `time` is UTC seconds.
    const win = windowOf(ms);
    const release = windows[0][0];
    const beforeRelease = ms >= release - KNOWN_PAGE_MS && ms < release;
    if (win < 0 && !beforeRelease) return;
    if (!radarIsErrorEvent(e.event, p)) return;
    const domain = p.client_domain || '(none)';
    if (internal.some((d) => domain.indexOf(d) !== -1)) return;
    if (p.$insert_id) {
      const id = `${e.event}\u0000${p.distinct_id}\u0000${p.$insert_id}`;
      if (seen.has(id)) return;
      seen.add(id);
    }
    const signature = soakSignature(e.event, p);
    const onRealPage = p.page_id && domain !== '(none)' && !noTenant.includes(domain);
    const pageKey = onRealPage && isMissingContent(e.event, p) ? JSON.stringify([domain, String(p.page_id), signature]) : null;
    if (pageKey && beforeRelease) knownPages.add(pageKey);
    if (win < 0) return;
    const key = [win, signature, domain];
    const k = JSON.stringify(key);
    const row = rows.get(k) || { key, value: { sum: 0, count: 0 } };
    const weight = 1 / (Number(p.sample_rate) || 1);
    row.value.sum += weight;
    row.value.count += 1;
    rows.set(k, row);
    if (pageKey && p.macro_uuid) {
      const diagram = JSON.stringify([k, pageKey, p.macro_uuid]);
      if (reported.has(diagram)) addRepeat(pageKey, win, k, weight);
      reported.add(diagram);
    }
  }
  function addRepeat(pageKey, win, k, weight) {
    const page = pages.get(pageKey) || { now: 0, rows: new Map() };
    if (win === 0) page.now += weight;
    const repeat = page.rows.get(k) || { sum: 0, count: 0 };
    repeat.sum += weight;
    repeat.count += 1;
    page.rows.set(k, repeat);
    pages.set(pageKey, page);
  }
  function result() {
    let top = { now: 0, rows: new Map() };
    for (const [pageKey, page] of pages) if (knownPages.has(pageKey) && page.now > top.now) top = page;
    return [...rows].map(([k, row]) => (top.rows.has(k) ? { key: row.key, value: { ...row.value, repeat: top.rows.get(k) } } : row));
  }
  return { add, result };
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
