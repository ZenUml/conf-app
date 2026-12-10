import { execFileSync } from 'node:child_process';
const token = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
const url = `https://api.github.com/repos/ZenUml/conf-app/commits/${process.argv[2]}/check-runs?check_name=${encodeURIComponent('PR test decision')}&filter=latest`;
const h = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' };
const rl = async () => (await (await fetch('https://api.github.com/rate_limit', { headers: h })).json()).resources.core.used;
const u0 = await rl();
const r1 = await fetch(url, { headers: h }); const etag = r1.headers.get('etag'); const b = await r1.json();
console.log('first', r1.status, etag, b.total_count, b.check_runs?.map(c => [c.id, c.conclusion, c.app?.slug]));
for (let i = 0; i < 10; i++) { const r = await fetch(url, { headers: { ...h, 'if-none-match': etag } }); if (i === 0) console.log('cond', r.status, r.headers.get('x-ratelimit-used')); }
const u1 = await rl();
console.log('used delta (incl 1 counted GET, rate_limit calls free)', u1 - u0);
