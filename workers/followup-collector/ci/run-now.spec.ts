// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { collect } from './sync-secrets.mjs';
import { runNow } from './run-now.mjs';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const noSleep = async () => {};

// 2026-12-06 22:46:53: the check ran one second after `wrangler secret bulk` and was answered by the
// version from `wrangler deploy` (new code, previous secrets): Forge ok, Mixpanel 401 with the replaced account.
describe('runNow waits for the version that holds this deploy', () => {
  it('pings until the Worker reports this deploy, then runs the job once', async () => {
    const calls: string[] = [];
    const nonces = ['old', 'old', 'run-7-1'];
    const fetchImpl = vi.fn(async (url: string) => {
      const job = new URL(url).searchParams.get('job')!;
      calls.push(job);
      if (job === 'ping') return json({ job, deployNonce: nonces.shift() });
      return json({ job, runId: 'r', rows: [] });
    });
    const body = await runNow({ job: 'credentials', token: 't', expectNonce: 'run-7-1', fetchImpl, sleep: noSleep });
    expect(calls).toEqual(['ping', 'ping', 'ping', 'credentials']);
    expect(body.job).toBe('credentials');
  });

  it('gives up without running the job when this deploy never answers', async () => {
    const fetchImpl = vi.fn(async () => json({ job: 'ping', deployNonce: 'old' }));
    await expect(runNow({ job: 'credentials', token: 't', expectNonce: 'new', fetchImpl, sleep: noSleep, attempts: 3 }))
      .rejects.toThrow(/deploy new not live/);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('runs at once when no deploy is expected (the run-now workflow)', async () => {
    const fetchImpl = vi.fn(async () => json({ job: 'feedback', runId: 'r', sources: {} }));
    await runNow({ job: 'feedback', token: 't', fetchImpl, sleep: noSleep });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('sync-secrets', () => {
  it('sends the deploy nonce with the secrets so the new version can be told apart', () => {
    expect(collect({ CLOUDFLARE_API_TOKEN: 'k', DEPLOY_NONCE: 'run-7-1' }).DEPLOY_NONCE).toBe('run-7-1');
  });
});
