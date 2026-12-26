import { bytesToHex } from '../../src/lib/sha256Hex'
import { json } from '../OkResponse';
import { captureError } from '../utils/sentry'
import { licenseKey, type SpaceLicenseRecord } from './space-license'

interface Env {
  SPACE_LICENSE_KV: KVNamespace
  STRIPE_WEBHOOK_SECRET: string
}

interface StripeCheckoutSession {
  id: string
  customer_email: string | null
  customer_details?: { email?: string }
  metadata: Record<string, string>
  client_reference_id?: string | null
  subscription?: string | null
}

// Fields as the account's API version (2018-11-08) sends them. Versions from
// 2025-03-31 move `subscription` and the line `type` under `parent`, and remove `plan`.
interface StripeInvoice {
  id: string
  billing_reason: string | null
  subscription: string | null
  customer_email?: string | null
  lines: { data: Array<{ type: string; plan: { product: string } | null; period: { end: number } }> }
}

type StripeEvent =
  | { type: 'checkout.session.completed'; data: { object: StripeCheckoutSession } }
  | { type: 'invoice.paid'; data: { object: StripeInvoice } }

// The products sold as ZenUML Enterprise Bundle. The Stripe account also renews
// subscriptions to other products, and sends those invoices here too.
const BUNDLE_PRODUCTS = ['prod_TDjzue6phNbdFn', 'prod_TWKQKxY0dAwFWG']

const DAY_MS = 24 * 60 * 60 * 1000
// Stripe charges a renewal about an hour after the new year starts, or up to
// three days later when a webhook endpoint is failing. The licence stays open
// over that gap, and over the extra day of a leap year.
const RENEWAL_GRACE_MS = 3 * DAY_MS

async function verifyStripeSignature(
  payload: string,
  signature: string,
  secret: string
): Promise<boolean> {
  const parts = Object.fromEntries(
    signature.split(',').map((p) => {
      const idx = p.indexOf('=')
      return [p.slice(0, idx), p.slice(idx + 1)]
    })
  )
  const timestamp = parts['t']
  const expectedHash = parts['v1']
  if (!timestamp || !expectedHash) return false

  const signed = `${timestamp}.${payload}`
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signed))
  const computed = bytesToHex(mac)

  if (computed.length !== expectedHash.length) return false
  let diff = 0
  for (let i = 0; i < computed.length; i++) {
    diff |= computed.charCodeAt(i) ^ expectedHash.charCodeAt(i)
  }
  return diff === 0
}

/**
 * Opens or extends a space licence. An active licence never gets shorter, so a
 * repeated or late event is harmless and a date extended by hand stays.
 */
async function activateLicense(
  kv: KVNamespace,
  cloudId: string,
  spaceKey: string,
  paymentReference: string,
  activatedBy: string,
  paidUntilMs: number
): Promise<void> {
  const key = licenseKey(cloudId, spaceKey)
  const now = new Date().toISOString()

  const raw = await kv.get(key)
  const existing = raw ? (JSON.parse(raw) as SpaceLicenseRecord) : null
  const currentMs = existing?.status === 'active' ? Date.parse(existing.expiresAt) : 0
  const record: SpaceLicenseRecord = {
    ...existing,
    cloudId,
    spaceKey,
    status: 'active',
    activatedBy,
    paymentReference,
    expiresAt: new Date(Math.max(currentMs, paidUntilMs + RENEWAL_GRACE_MS)).toISOString(),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }

  await kv.put(key, JSON.stringify(record))

  const indexRaw = await kv.get('license-index')
  const index: Array<{ cloudId: string; spaceKey: string }> = indexRaw
    ? JSON.parse(indexRaw)
    : []
  if (!index.some((e) => e.cloudId === cloudId && e.spaceKey === spaceKey)) {
    index.push({ cloudId, spaceKey })
    await kv.put('license-index', JSON.stringify(index))
  }
}

/** The space licence a subscription paid for. Its id is the licence's `paymentReference`. */
async function findSubscriptionLicense(
  kv: KVNamespace,
  subscriptionId: string
): Promise<SpaceLicenseRecord | null> {
  let cursor: string | undefined
  do {
    const page = await kv.list({ prefix: 'license:', cursor })
    for (const { name } of page.keys) {
      if (name.split(':').length > 3) continue // a grant for one user, never bought
      const raw = await kv.get(name)
      const record = raw ? (JSON.parse(raw) as SpaceLicenseRecord) : null
      if (record?.paymentReference === subscriptionId) return record
    }
    cursor = page.list_complete ? undefined : page.cursor
  } while (cursor)
  return null
}

/** Extends the licence to the end of the year this renewal invoice paid for. */
async function renewLicense(kv: KVNamespace, invoice: StripeInvoice): Promise<Response> {
  const license = invoice.subscription
    ? await findSubscriptionLicense(kv, invoice.subscription)
    : null
  if (!license) {
    // Sending it again cannot help, so accept it and leave a report for a person.
    captureError(new Error(`Stripe renewal ${invoice.id}: no space licence for ${invoice.subscription}`))
    return json({ received: true, action: 'no_matching_license' }, { status: 200 })
  }
  // Not `invoice.period_end`: on a renewal that is the start of the paid year.
  const paidUntil = Math.max(
    ...invoice.lines.data.filter((line) => line.type === 'subscription').map((line) => line.period.end)
  )
  const { cloudId, spaceKey } = license
  await activateLicense(
    kv, cloudId, spaceKey, invoice.subscription as string,
    invoice.customer_email ?? license.activatedBy, paidUntil * 1000
  )
  console.log(`Space license renewed: ${cloudId}/${spaceKey} via Stripe invoice ${invoice.id}`)
  return json({ received: true, cloudId, spaceKey }, { status: 200 })
}

/**
 * The Payment Link stamps `client_reference_id=<domain>__<spaceKey>` (see
 * useCustomerSuccessService.enterpriseBundleUrl). A Confluence subdomain can
 * only contain [a-z0-9-] (DNS), so the FIRST `__` unambiguously splits domain
 * from spaceKey even though a sanitised spaceKey may itself contain `_`.
 * Stripe does not accept `~`, so a personal space `~abc` is stamped `_abc`.
 * Confluence space keys never start with `_`, so a leading `_` is that `~`.
 * A personal key with other replaced characters (`.`, `@`) cannot be restored
 * here. A server-created session restores it (realSpaceKey); after a Payment
 * Link purchase it still needs manual activation.
 */
export function parseClientReference(
  ref: string | null | undefined
): { domain: string; spaceKey: string } | null {
  if (!ref) return null
  const idx = ref.indexOf('__')
  if (idx <= 0) return null
  const domain = ref.slice(0, idx)
  const spaceKey = ref.slice(idx + 2).replace(/^_/, '~')
  if (!spaceKey) return null
  if (!/^[a-z0-9-]+$/.test(domain)) return null
  return { domain, spaceKey }
}

/**
 * A server-created Checkout Session (functions/service/bundleCheckoutSession.ts)
 * also stamps the unsanitised key as `metadata.bundleSpaceKey`, so a personal
 * space whose key has other replaced characters (`~a.b@c`, stamped as `_a_b_c`)
 * activates under its real KV key. It is used only when it sanitises to the
 * same key as client_reference_id. A link without the `space` parameter stamps
 * the sanitised key here, so a leading `_` is read as `~`, as in
 * parseClientReference.
 */
export function realSpaceKey(refSpaceKey: string, bundleSpaceKey: string | undefined): string {
  if (!bundleSpaceKey) return refSpaceKey
  const sanitise = (key: string) => key.replace(/[^A-Za-z0-9_-]/g, '_')
  const realKey = bundleSpaceKey.replace(/^_/, '~')
  return sanitise(realKey) === sanitise(refSpaceKey) ? realKey : refSpaceKey
}

async function resolveCloudId(domain: string): Promise<string | null> {
  const res = await fetch(`https://${domain}.atlassian.net/_edge/tenant_info`)
  if (!res.ok) return null
  const body = (await res.json()) as { cloudId?: string }
  return body.cloudId ?? null
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context

  if (request.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, { status: 405 })
  }

  if (!env.STRIPE_WEBHOOK_SECRET || !env.SPACE_LICENSE_KV) {
    console.error('Missing STRIPE_WEBHOOK_SECRET or SPACE_LICENSE_KV binding')
    return json({ error: 'server_configuration' }, { status: 500 })
  }

  const signature = request.headers.get('stripe-signature')
  if (!signature) {
    return json({ error: 'missing_signature' }, { status: 400 })
  }

  const payload = await request.text()
  const valid = await verifyStripeSignature(payload, signature, env.STRIPE_WEBHOOK_SECRET)
  if (!valid) {
    return json({ error: 'invalid_signature' }, { status: 400 })
  }

  let event: StripeEvent
  try {
    event = JSON.parse(payload) as StripeEvent
  } catch {
    return json({ error: 'invalid_json' }, { status: 400 })
  }

  // The first invoice (`subscription_create`) is left to checkout.session.completed,
  // which knows the site and the space.
  if (
    event.type === 'invoice.paid' &&
    event.data.object.billing_reason === 'subscription_cycle' &&
    event.data.object.lines.data.some((line) => line.plan && BUNDLE_PRODUCTS.includes(line.plan.product))
  ) {
    try {
      return await renewLicense(env.SPACE_LICENSE_KV, event.data.object)
    } catch (error) {
      console.error('Failed to renew license:', error)
      return json({ error: 'renewal_failed' }, { status: 500 })
    }
  }

  if (event.type !== 'checkout.session.completed') {
    return json({ received: true, action: 'ignored' }, { status: 200 })
  }

  const session = event.data.object
  let { cloudId, spaceKey } = session.metadata ?? {}

  // Payment Links can't set metadata; the purchase surface stamps
  // client_reference_id instead. Fall back to it when metadata is absent.
  if (!cloudId || !spaceKey) {
    const parsed = parseClientReference(session.client_reference_id)
    if (parsed) {
      spaceKey = realSpaceKey(parsed.spaceKey, session.metadata?.bundleSpaceKey)
      const resolved = await resolveCloudId(parsed.domain).catch(() => null)
      if (!resolved) {
        // Transient tenant_info failure must NOT ack the event — a 500 makes
        // Stripe retry, so a real payment can't silently fail to activate.
        console.error(
          `Stripe session ${session.id}: could not resolve cloudId for domain "${parsed.domain}"`
        )
        return json({
          error: 'cloud_id_resolution_failed',
          message: `Could not resolve cloudId for ${parsed.domain}`,
        }, { status: 500 })
      }
      cloudId = resolved
    }
  }

  if (!cloudId || !spaceKey) {
    console.error(
      'Stripe session missing cloudId/spaceKey in metadata AND no parseable client_reference_id',
      session.id
    )
    return json({
      error: 'missing_metadata',
      message:
        'Checkout session must carry cloudId+spaceKey metadata or a <domain>__<spaceKey> client_reference_id',
    }, { status: 400 })
  }

  const activatedBy =
    session.customer_details?.email ?? session.customer_email ?? 'stripe-webhook'

  try {
    // The subscription id lets a renewal invoice, which names no space, find this licence.
    await activateLicense(
      env.SPACE_LICENSE_KV, cloudId, spaceKey, session.subscription ?? session.id,
      activatedBy, Date.now() + 365 * DAY_MS
    )
    console.log(`Space license activated: ${cloudId}/${spaceKey} via Stripe session ${session.id}`)
    return json({ received: true, cloudId, spaceKey }, { status: 200 })
  } catch (error) {
    console.error('Failed to activate license:', error)
    return json({ error: 'activation_failed' }, { status: 500 })
  }
}
