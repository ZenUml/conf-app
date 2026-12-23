// Local only: fake KV, fake signing secret, stubbed tenant_info. Nothing leaves this machine.
import { createHmac } from 'node:crypto'
const [ref, realKey] = process.argv.slice(2)
const SECRET = 'whsec_local_fake', CLOUD = 'local-cloud-id'
globalThis.fetch = async (u) => { if (!String(u).endsWith('/_edge/tenant_info')) throw new Error('blocked ' + u); return Response.json({ cloudId: CLOUD }) }
console.log = ((log) => (...a) => { if (!String(a[0]).startsWith('Space license')) log(...a) })(console.log)
console.log(`client_reference_id : ${ref}\nreal space key      : ${realKey}`)
for (const [name, sha] of [['before', 'c38990abc main'], ['after', 'f6d3a1188 PR #1691']]) {
  const { onRequest, licenseKey } = await import(`./webhook-${name}.mjs`)
  const store = new Map(), kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v) }
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_local_fake', customer_email: null, metadata: {}, client_reference_id: ref } } })
  const t = Math.floor(Date.now() / 1000), v1 = createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex')
  const res = await onRequest({ env: { STRIPE_WEBHOOK_SECRET: SECRET, SPACE_LICENSE_KV: kv }, request: new Request('http://localhost/api/stripe-webhook', { method: 'POST', body, headers: { 'stripe-signature': `t=${t},v1=${v1}` } }) })
  const reads = licenseKey(CLOUD, realKey)
  console.log(`\n${name.toUpperCase()} (${sha})\n  webhook response  : ${res.status} ${await res.text()}`)
  console.log(`  key written       : ${[...store.keys()].filter((k) => k.startsWith('license:')).join(', ')}`)
  console.log(`  key Lite reads    : ${reads}\n  licence found     : ${store.has(reads) ? 'YES, limit lifted' : 'NO, limit stays'}`)
}
