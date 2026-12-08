// Copies the secrets GitHub already holds into the Worker, plus the derived RUN_TOKEN.
// Values go from the job environment to `wrangler secret bulk` through a private temp file; only names are printed.
// Secrets GitHub does not hold (Gmail, Airtable) are set by a person in the Cloudflare dashboard and are not touched.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runToken } from './run-token.mjs';

export const SYNCED = [
  'FORGE_EMAIL', 'FORGE_API_TOKEN', 'MARKETPLACE_EMAIL', 'MARKETPLACE_TOKEN',
  'JSM_EMAIL', 'JSM_API_TOKEN', 'MIXPANEL_SA_USER', 'MIXPANEL_SA_SECRET',
];

export function collect(env = process.env) {
  const out = { RUN_TOKEN: runToken(env) };
  for (const name of SYNCED) if (env[name]) out[name] = env[name];
  // Not a secret: lets run-now.mjs tell the version holding these secrets from the one `wrangler deploy` made just before.
  if (env.DEPLOY_NONCE) out.DEPLOY_NONCE = env.DEPLOY_NONCE;
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const secrets = collect();
  const dir = mkdtempSync(join(tmpdir(), 'collector-secrets-'));
  const file = join(dir, 'secrets.json');
  try {
    writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
    execFileSync('pnpm', ['exec', 'wrangler', 'secret', 'bulk', file, '--config', 'workers/followup-collector/wrangler.toml'], { stdio: ['ignore', 'ignore', 'inherit'] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`synced: ${Object.keys(secrets).sort().join(', ')}`);
  const absent = SYNCED.filter((n) => !(n in secrets));
  if (absent.length) console.log(`not in GitHub, left as they are: ${absent.join(', ')}`);
}
