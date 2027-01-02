import { readFileSync } from 'node:fs'
const account = '8d5fc7ce04adc5096f52485cce7d7b3d'
const bucket = 'conf-analytics-pilot-v1'
const [report, start, end] = process.argv.slice(2)
if (!['author', 'reconcile', 'ids'].includes(report) || !(Date.parse(start) < Date.parse(end))) {
  throw new Error('Usage: node query.mjs author|reconcile|ids <start ISO> <exclusive end ISO>')
}
const query = readFileSync(new URL(report + '.sql', import.meta.url), 'utf8')
  .replaceAll('__OP__', process.argv[5]==='synthetic'?'=':'<>')
  .replaceAll('__START__', new Date(start).toISOString())
  .replaceAll('__END__', new Date(end).toISOString())
const token = process.env.WRANGLER_BASIN_SQL_AUTH_TOKEN
if (!token) {
  // SQL Studio can use a managed token. Wrangler OAuth cannot read Parquet.
  console.log(query)
  process.exit(0)
}
const response = await fetch(
  `https://api.sql.cloudflarestorage.com/api/v1/accounts/${account}/basin-sql/query/${bucket}`,
  {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ warehouse: account + '_' + bucket, query }),
  },
)
const data = await response.json()
console.log(JSON.stringify(data, null, 2))
if (!response.ok || !data.success) process.exitCode = 1
