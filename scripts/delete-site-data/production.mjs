/** Production D1, KV and R2 through Cloudflare's REST API, with the few binding methods that the tool uses. `onlyD1` leaves out KV and R2. */
import { join } from 'node:path';
import { unstable_readConfig } from 'wrangler';

export function productionEnv({ accountId, token, onlyD1 = false, fetch = globalThis.fetch }) {
  const config = unstable_readConfig({ config: join(import.meta.dirname, '../../wrangler-prod.toml'), env: 'production' }, { hideWarnings: true });

  const request = (method, path, body, type = 'application/json') => fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body,
  });

  async function call(method, path, body) {
    const response = await request(method, path, body && JSON.stringify(body));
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
          all: async () => {
            const { results, meta } = (await call('POST', `/d1/database/${database}/query`, { sql, params })).result[0];
            return { results, ...(meta && { meta }) };
          },
        }),
      }),
    },
  };
  if (onlyD1) return env;
  for (const { binding, id } of config.kv_namespaces) {
    const values = `/storage/kv/namespaces/${id}/values`;
    env[binding] = {
      ...store(`/storage/kv/namespaces/${id}/keys`, values),
      get: async (key) => {
        const response = await request('GET', `${values}/${encodeURIComponent(key)}`);
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`Cloudflare GET failed (HTTP ${response.status})`);
        return response.text();
      },
      put: async (key, value) => {
        const response = await request('PUT', `${values}/${encodeURIComponent(key)}`, value, 'text/plain');
        if (!response.ok) throw new Error(`Cloudflare PUT failed (HTTP ${response.status})`);
      },
    };
  }
  for (const { binding, bucket_name: name } of config.r2_buckets) env[binding] = store(`/r2/buckets/${name}/objects`, `/r2/buckets/${name}/objects`);
  return env;
}
