// Force one run of the deployed Worker and print its result: node run-now.mjs credentials|feedback
// The Actions log of this repository is public, so only names, statuses and HTTP codes are printed.
// Error details and record counts stay in the D1 database.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runToken } from './run-token.mjs';

const URL_BASE = process.env.COLLECTOR_URL ?? 'https://conf-followup-collector.zenuml.workers.dev';

export function table(body) {
  if (body.job === 'credentials') {
    return ['| credential | status | http |', '|---|---|---|',
      ...body.rows.map((r) => `| ${r.name} | ${r.status} | ${r.http_status ?? ''} |`)].join('\n');
  }
  return ['| source | status | pages | complete |', '|---|---|---|---|',
    ...Object.entries(body.sources).map(([name, s]) => `| ${name} | ${s.status} | ${s.pages_read} | ${s.complete ? 'yes' : 'no'} |`)].join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const job = process.argv[2];
  if (job !== 'credentials' && job !== 'feedback') throw new Error('usage: run-now.mjs credentials|feedback');
  // A new secret or a first workers.dev activation can take a while to reach the edge: retry for about 2 minutes.
  let res, last = 'no attempt';
  for (let attempt = 1; attempt <= 12; attempt++) {
    try {
      res = await fetch(`${URL_BASE}/run?job=${job}`, { method: 'POST', headers: { Authorization: `Bearer ${runToken()}` }, signal: AbortSignal.timeout(120_000) });
      last = `HTTP ${res.status}`;
      if (res.status === 200) break;
    } catch (cause) { res = undefined; last = cause instanceof Error ? cause.name : 'request failed'; }
    console.error(`attempt ${attempt}: ${last}`);
    await new Promise((r) => setTimeout(r, 10_000));
  }
  if (res?.status !== 200) { console.error(`run failed: ${last}`); process.exit(1); }
  const body = await res.json();
  const text = `### ${job} run ${body.runId}\n\n${table(body)}\n`;
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}
