// Force one run of the deployed Worker and print its result: node run-now.mjs credentials|feedback
// The Actions log of this repository is public, so only names, statuses and HTTP codes are printed.
// Error details and record counts stay in the D1 database.
//
// With DEPLOY_NONCE set (the deploy workflow), it first pings until the Worker answers from the version that holds
// this deploy's secrets. `wrangler deploy` and `wrangler secret bulk` each make a version; a check sent right after the
// sync was once answered by the first one (new code, previous secrets) and reported a replaced Mixpanel account as 401.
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

// A new secret or a first workers.dev activation can take a while to reach the edge: about 2 minutes of attempts.
export async function runNow({ job, token, expectNonce, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), attempts = 12, log = console.error }) {
  const post = (j) => fetchImpl(`${URL_BASE}/run?job=${j}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(120_000) });
  const until = async (j, done, failure) => {
    let last = 'no attempt';
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const res = await post(j);
        last = `HTTP ${res.status}`;
        if (res.status === 200) {
          const body = await res.json();
          if (done(body)) return body;
          last = 'previous deploy answered';
        }
      } catch (cause) { last = cause instanceof Error ? cause.name : 'request failed'; }
      log(`attempt ${attempt} (${j}): ${last}`);
      if (attempt < attempts) await sleep(10_000);
    }
    throw new Error(`${failure}: ${last}`);
  };
  if (expectNonce) await until('ping', (b) => b.deployNonce === expectNonce, `deploy ${expectNonce} not live`);
  return until(job, () => true, 'run failed');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const job = process.argv[2];
  if (job !== 'credentials' && job !== 'feedback') throw new Error('usage: run-now.mjs credentials|feedback');
  let body;
  try {
    body = await runNow({ job, token: runToken(), expectNonce: process.env.DEPLOY_NONCE });
  } catch (err) { console.error(err instanceof Error ? err.message : 'run failed'); process.exit(1); }
  const text = `### ${job} run ${body.runId}\n\n${table(body)}\n`;
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}
