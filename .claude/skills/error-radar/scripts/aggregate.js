// Error radar aggregation over Mixpanel Raw Export rows.
//
// radar.py pipes the export (one JSON event per line) to this script and reads
// back {"counts": [...], "users": [...]}, the row shape the JQL query used to
// return, so Data, --save-data and --input files are unchanged. The export's
// server-side filter is a substring superset; the exact rule is
// radarIsErrorEvent in signature.js, applied here.
//
// Usage: node aggregate.js '<internal domains JSON>' < export.ndjson

const { radarIsErrorEvent, radarSignature } = require('./signature.js');

function createAggregator(internalDomains) {
  const counts = new Map();
  const users = new Map();
  const seen = new Set();
  function add(e) {
    const p = e.properties || {};
    if (!radarIsErrorEvent(e.event, p)) return;
    const domain = p.client_domain || '(none)';
    if (internalDomains.some((d) => domain.indexOf(d) !== -1)) return;
    // Raw Export can deliver one event twice; Mixpanel's query APIs dedupe on $insert_id.
    if (p.$insert_id) {
      const id = `${e.event}\u0000${p.distinct_id}\u0000${p.$insert_id}`;
      if (seen.has(id)) return;
      seen.add(id);
    }
    const day = new Date(Number(p.time) * 1000).toISOString().slice(0, 10);
    const sig = radarSignature(e.event, p);
    const key = [day, sig, domain, p.app_version || '-'];
    const k = JSON.stringify(key);
    const row = counts.get(k) || { key, value: { count: 0, sum: 0 } };
    row.value.count += 1;
    row.value.sum += 1 / (Number(p.sample_rate) || 1);
    counts.set(k, row);
    const uk = JSON.stringify([day, sig]);
    if (!users.has(uk)) users.set(uk, new Set());
    users.get(uk).add(p.distinct_id);
  }
  function result() {
    return {
      counts: [...counts.values()],
      users: [...users.entries()].map(([k, ids]) => ({ key: JSON.parse(k), value: ids.size })),
    };
  }
  return { add, result };
}

function aggregate(events, internalDomains) {
  const agg = createAggregator(internalDomains);
  events.forEach(agg.add);
  return agg.result();
}

module.exports = { aggregate, createAggregator };

if (require.main === module) {
  const internal = JSON.parse(process.argv[2] || '[]');
  const readline = require('node:readline');
  const agg = createAggregator(internal);
  readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
    .on('line', (line) => { if (line.trim()) agg.add(JSON.parse(line)); })
    .on('close', () => process.stdout.write(JSON.stringify(agg.result())));
}
