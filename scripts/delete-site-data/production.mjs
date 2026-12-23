/** Production D1, KV and R2 through Cloudflare's REST API, with the few binding methods that the tool uses. */
import { join } from 'node:path';
import { unstable_readConfig } from 'wrangler';

export function productionEnv({ accountId, token, fetch = globalThis.fetch }) {
  const config = unstable_readConfig({ config: join(import.meta.dirname, '../../wrangler-prod.toml'), env: 'production' }, { hideWarnings: true });

  async function call(method, path, body) {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
    });
    const answer = await response.json();
    if (!answer.success) throw new Error(`Cloudflare ${method} failed (HTTP ${response.status}): ${answer.errors?.map(({ message }) => message).join('; ')}`);
    return answer;
  }

  const store = (listPath, itemPath) => ({
    async list({ prefix, cursor }) {
      const query = new URLSearchParams({ prefix, ...(cursor ? { cursor } : {}) });
      const { result, result_info: info } = await call('GET', `${listPath}?${query}`);
      return { keys: result.map((item) => ({ name: item.name ?? item.key })), cursor: info?.cursor };
    },
    delete: (key) => call('DELETE', `${itemPath}/${encodeURIComponent(key)}`),
  });

  const database = config.d1_databases.find(({ binding }) => binding === 'DB').database_id;
  const env = {
    DB: {
      prepare: (sql) => ({
        bind: (...params) => ({
          all: async () => ({ results: (await call('POST', `/d1/database/${database}/query`, { sql, params })).result[0].results }),
        }),
      }),
    },
  };
  for (const { binding, id } of config.kv_namespaces) env[binding] = store(`/storage/kv/namespaces/${id}/keys`, `/storage/kv/namespaces/${id}/values`);
  for (const { binding, bucket_name: name } of config.r2_buckets) env[binding] = store(`/r2/buckets/${name}/objects`, `/r2/buckets/${name}/objects`);
  return env;
}
