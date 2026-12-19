import { bytesToHex } from '../../src/lib/sha256Hex'
import { json } from '../OkResponse';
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
}

interface StripeEvent {
  type: string
  data: { object: StripeCheckoutSession }
}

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

async function activateLicense(
  kv: KVNamespace,
  cloudId: string,
  spaceKey: string,
  stripeSessionId: string,
  activatedBy: string
): Promise<void> {
  const key = licenseKey(cloudId, spaceKey)
  const now = new Date().toISOString()
  const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()

  const existing = await kv.get(key)
  let record: SpaceLicenseRecord

  if (existing) {
    const parsed = JSON.parse(existing) as SpaceLicenseRecord
    record = {
      ...parsed,
      status: 'active',
      activatedBy,
      expiresAt,
      paymentReference: stripeSessionId,
      updatedAt: now,
    }
  } else {
    record = {
      cloudId,
      spaceKey,
      status: 'active',
      activatedBy,
      paymentReference: stripeSessionId,
      expiresAt,
      createdAt: now,
      updatedAt: now,
    }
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

/**
 * The Payment Link stamps `client_reference_id=<domain>__<spaceKey>` (see
 * useCustomerSuccessService.enterpriseBundleUrl). A Confluence subdomain can
 * only contain [a-z0-9-] (DNS), so the FIRST `__` unambiguously splits domain
 * from spaceKey even though a sanitised spaceKey may itself contain `_`
 * (personal-space `~` is replaced with `_` before stamping — those keys will
 * not match the real KV key and still need manual activation).
 */
export function parseClientReference(
  ref: string | null | undefined
): { domain: string; spaceKey: string } | null {
  if (!ref) return null
  const idx = ref.indexOf('__')
  if (idx <= 0) return null
  const domain = ref.slice(0, idx)
  const spaceKey = ref.slice(idx + 2)
  if (!spaceKey) return null
  if (!/^[a-z0-9-]+$/.test(domain)) return null
  return { domain, spaceKey }
}

/**
 * A server-created Checkout Session (functions/service/bundleCheckoutSession.ts)
 * also stamps the unsanitised key as `metadata.bundleSpaceKey`, so a personal
 * space (`~abc`, stamped as `_abc`) activates under its real KV key. It is used
 * only when it sanitises to the same key as client_reference_id.
 */
export function realSpaceKey(refSpaceKey: string, bundleSpaceKey: string | undefined): string {
  if (!bundleSpaceKey) return refSpaceKey
  const sanitised = bundleSpaceKey.replace(/[^A-Za-z0-9_-]/g, '_')
  return sanitised === refSpaceKey ? bundleSpaceKey : refSpaceKey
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
    await activateLicense(env.SPACE_LICENSE_KV, cloudId, spaceKey, session.id, activatedBy)
    console.log(`Space license activated: ${cloudId}/${spaceKey} via Stripe session ${session.id}`)
    return json({ received: true, cloudId, spaceKey }, { status: 200 })
  } catch (error) {
    console.error('Failed to activate license:', error)
    return json({ error: 'activation_failed' }, { status: 500 })
  }
}
