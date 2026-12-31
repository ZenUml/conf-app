// The internal probe key our own MCP calls present (CI smoke, release
// verification, E2E). The servers mark a call `internal_probe: true`, source
// `key`, when the `x-zenuml-internal-probe` header equals their
// MCP_INTERNAL_PROBE_KEY secret (functions/agent-link/mcpAnalytics.ts). Never print the value.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const INTERNAL_PROBE_HEADER = 'x-zenuml-internal-probe';
export const PROBE_KEY_NAME = 'MCP_INTERNAL_PROBE_KEY';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The key from the environment, else from `.env.forge.local` at the repo root. */
export function mcpProbeKey({ env = process.env, envFile = join(REPO_ROOT, '.env.forge.local') } = {}) {
  if (env[PROBE_KEY_NAME]) return env[PROBE_KEY_NAME];
  if (!existsSync(envFile)) return undefined;
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?MCP_INTERNAL_PROBE_KEY\s*=\s*(.*)$/);
    if (match) return match[1].trim().replace(/^(['"])(.*)\1$/, '$2') || undefined;
  }
  return undefined;
}

/** The probe header to send. Throws when `required` and no key is configured. */
export function mcpProbeHeaders({ required = true, ...options } = {}) {
  const key = mcpProbeKey(options);
  if (key) return { [INTERNAL_PROBE_HEADER]: key };
  if (required) {
    throw new Error(`${PROBE_KEY_NAME} is not set. Export it or add it to .env.forge.local (for release verification, dispatch .github/workflows/mcp-release-verify.yml instead); without it this call is counted as customer traffic.`);
  }
  return {};
}
