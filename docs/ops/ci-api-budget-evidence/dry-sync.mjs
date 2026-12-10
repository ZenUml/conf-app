import { githubApi, readContext, findDecision, syncAndPublish, draftIfUnresolved } from '../../../scripts/test-selection/pr-decision.mjs';
const real = githubApi('ZenUml/conf-app');
let n = 0, writes = [];
const api = async (path, method = 'GET', body) => { n++; if (method !== 'GET') { writes.push(method + ' ' + path); return {}; } return real(path, method, body); };
const [cmd, pr] = process.argv.slice(2);
if (cmd === 'sync') {
  const ctx = await readContext(api, pr); const r = await findDecision(api, ctx);
  await syncAndPublish(api, ctx, r, { deferDraft: true, publishCheck: true });
} else { await draftIfUnresolved(api, pr); }
console.log(JSON.stringify({ cmd, pr, calls: n, writes }));
