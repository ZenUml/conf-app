// The run token for POST /run. Derived, never stored: HMAC-SHA256 of a fixed label, keyed with the CI
// deploy token. The deploy workflow sets it as the Worker secret RUN_TOKEN; the run workflow derives it again.
import { createHmac } from 'node:crypto';

export function runToken(env = process.env) {
  const key = env.CLOUDFLARE_API_TOKEN;
  if (!key) throw new Error('CLOUDFLARE_API_TOKEN is required');
  return createHmac('sha256', key).update('conf-followup-collector/run').digest('hex');
}
