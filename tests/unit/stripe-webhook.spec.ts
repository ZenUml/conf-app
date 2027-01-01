import { describe, it, expect, vi, afterEach } from 'vitest'
import { onRequest, parseClientReference, realSpaceKey } from '../../functions/api/stripe-webhook'
import { licenseKey } from '../../functions/api/space-license'
import { enterpriseBundleCheckout } from '../../src/utils/paywall/enterpriseBundleCheckout'

// The Payment Link purchase surface (useCustomerSuccessService.enterpriseBundleUrl)
// stamps client_reference_id="<domain>__<spaceKey>" because Payment Links cannot
// set metadata (unlike a Checkout Session created via the API). Before this fix
// the webhook read ONLY session.metadata, so every Payment Link purchase 400'd
// with "missing_metadata" and no space license was ever activated.
describe('parseClientReference', () => {
  it('splits a normal reference at the first "__"', () => {
    expect(parseClientReference('example-tenant__ENG')).toEqual({
      domain: 'example-tenant',
      spaceKey: 'ENG',
    })
  })

  it('keeps a spaceKey that itself contains "_" intact (splits at the FIRST "__" only)', () => {
    expect(parseClientReference('example-tenant__MY_SPACE')).toEqual({
      domain: 'example-tenant',
      spaceKey: 'MY_SPACE',
    })
  })

  it('returns null when the reference has no "__" delimiter', () => {
    expect(parseClientReference('example-tenant-ENG')).toBeNull()
  })

  it('returns null when the domain part is empty', () => {
    expect(parseClientReference('__ENG')).toBeNull()
  })

  it('returns null when the spaceKey part is empty', () => {
    expect(parseClientReference('example-tenant__')).toBeNull()
  })

  it('returns null for an uppercase domain (invalid Confluence subdomain char)', () => {
    expect(parseClientReference('Example-Tenant__ENG')).toBeNull()
  })

  it('returns null for a domain containing an invalid character (e.g. "_")', () => {
    expect(parseClientReference('example_tenant__ENG')).toBeNull()
  })

  it('returns null for null/undefined input', () => {
    expect(parseClientReference(null)).toBeNull()
    expect(parseClientReference(undefined)).toBeNull()
    expect(parseClientReference('')).toBeNull()
  })
})

describe('onRequest — client_reference_id activation fallback (flow)', () => {
  const SECRET = 'whsec_test_secret'

  // Reproduces verifyStripeSignature's own HMAC so these flow tests can
  // present a signature the handler actually accepts, proving the fallback
  // is reachable end-to-end and not just unit-testable in isolation.
  async function signPayload(payload: string, secret: string): Promise<string> {
    const timestamp = Math.floor(Date.now() / 1000).toString()
    const signed = `${timestamp}.${payload}`
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    )
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signed))
    const hex = Array.from(new Uint8Array(mac))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
    return `t=${timestamp},v1=${hex}`
  }

  function makeKV() {
    const store: Record<string, string> = {}
    return {
      store,
      get: vi.fn(async (k: string) => store[k] ?? null),
      put: vi.fn(async (k: string, v: string) => {
        store[k] = v
      }),
    }
  }

  async function makeRequest(session: Record<string, unknown>) {
    const payload = JSON.stringify({
      type: 'checkout.session.completed',
      data: { object: session },
    })
    const signature = await signPayload(payload, SECRET)
    return new Request('https://example.com/api/stripe-webhook', {
      method: 'POST',
      headers: { 'stripe-signature': signature },
      body: payload,
    })
  }

  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('activates via client_reference_id when metadata has no cloudId/spaceKey (fetch resolves cloudId)', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ cloudId: 'cloud-resolved' }), { status: 200 })
    ) as unknown as typeof fetch

    const kv = makeKV()
    const request = await makeRequest({
      id: 'cs_test_ref_1',
      customer_email: 'buyer@example.com',
      metadata: {},
      client_reference_id: 'example-tenant__ENG',
    })

    const response = await onRequest({
      request,
      env: { STRIPE_WEBHOOK_SECRET: SECRET, SPACE_LICENSE_KV: kv as unknown as KVNamespace },
    } as any)

    expect(response.status).toBe(200)
    const body = await response.json() as Record<string, unknown>
    expect(body.cloudId).toBe('cloud-resolved')
    expect(body.spaceKey).toBe('ENG')
    expect(global.fetch).toHaveBeenCalledWith('https://example-tenant.atlassian.net/_edge/tenant_info')
    expect(JSON.parse(kv.store['license:cloud-resolved:ENG'])).toMatchObject({ status: 'active' })
  })

  it('activates a personal space under the key /api/space-status reads', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ cloudId: 'cloud-resolved' }), { status: 200 })
    ) as unknown as typeof fetch

    const kv = makeKV()
    const { clientReferenceId } = enterpriseBundleCheckout('example-tenant', '~712020abc', { surface: 'plan_usage' })
    const request = await makeRequest({
      id: 'cs_test_personal',
      customer_email: 'buyer@example.com',
      metadata: {},
      client_reference_id: clientReferenceId,
    })

    const response = await onRequest({
      request,
      env: { STRIPE_WEBHOOK_SECRET: SECRET, SPACE_LICENSE_KV: kv as unknown as KVNamespace },
    } as any)

    expect(response.status).toBe(200)
    expect(Object.keys(kv.store)).toContain(licenseKey('cloud-resolved', '~712020abc'))
  })

  it('activates a personal space with "." and "@" in its key from a server-created session', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ cloudId: 'cloud-resolved' }), { status: 200 })
    ) as unknown as typeof fetch

    const kv = makeKV()
    const spaceKey = '~first.last@example.com'
    const { clientReferenceId } = enterpriseBundleCheckout('example-tenant', spaceKey, { surface: 'plan_usage' })
    const request = await makeRequest({
      id: 'cs_test_personal_session',
      customer_email: 'buyer@example.com',
      metadata: { clientDomain: 'example-tenant', bundleSpaceKey: spaceKey, source: 'bundle_checkout_session' },
      client_reference_id: clientReferenceId,
    })

    const response = await onRequest({
      request,
      env: { STRIPE_WEBHOOK_SECRET: SECRET, SPACE_LICENSE_KV: kv as unknown as KVNamespace },
    } as any)

    expect(response.status).toBe(200)
    expect(Object.keys(kv.store)).toContain(licenseKey('cloud-resolved', spaceKey))
  })

  it('returns 500 (not 400) when tenant_info resolution fails, so Stripe retries the event', async () => {
    global.fetch = vi.fn().mockResolvedValue(new Response('not found', { status: 404 })) as unknown as typeof fetch

    const kv = makeKV()
    const request = await makeRequest({
      id: 'cs_test_ref_2',
      customer_email: 'buyer@example.com',
      metadata: {},
      client_reference_id: 'example-tenant__ENG',
    })

    const response = await onRequest({
      request,
      env: { STRIPE_WEBHOOK_SECRET: SECRET, SPACE_LICENSE_KV: kv as unknown as KVNamespace },
    } as any)

    expect(response.status).toBe(500)
    expect(kv.put).not.toHaveBeenCalled()
  })

  it('returns 400 when metadata is empty AND client_reference_id is unparseable (no fetch attempted)', async () => {
    global.fetch = vi.fn() as unknown as typeof fetch

    const kv = makeKV()
    const request = await makeRequest({
      id: 'cs_test_ref_3',
      customer_email: 'buyer@example.com',
      metadata: {},
      client_reference_id: 'not-a-valid-reference',
    })

    const response = await onRequest({
      request,
      env: { STRIPE_WEBHOOK_SECRET: SECRET, SPACE_LICENSE_KV: kv as unknown as KVNamespace },
    } as any)

    expect(response.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('still activates from metadata directly when metadata carries cloudId/spaceKey (client_reference_id ignored)', async () => {
    global.fetch = vi.fn() as unknown as typeof fetch

    const kv = makeKV()
    const request = await makeRequest({
      id: 'cs_test_ref_4',
      customer_email: 'buyer@example.com',
      metadata: { cloudId: 'cloud-from-metadata', spaceKey: 'ENG' },
      client_reference_id: 'example-tenant__ENG',
    })

    const response = await onRequest({
      request,
      env: { STRIPE_WEBHOOK_SECRET: SECRET, SPACE_LICENSE_KV: kv as unknown as KVNamespace },
    } as any)

    expect(response.status).toBe(200)
    const body = await response.json() as Record<string, unknown>
    expect(body.cloudId).toBe('cloud-from-metadata')
    expect(global.fetch).not.toHaveBeenCalled()
  })
})

describe('realSpaceKey (server-created Checkout Session)', () => {
  // The first argument is what parseClientReference returns.
  const refKey = (spaceKey: string) =>
    parseClientReference(enterpriseBundleCheckout('example-tenant', spaceKey, { surface: 'plan_usage' }).clientReferenceId)!.spaceKey

  it.each(['~abc123', '~first.last@example.com', 'ENG'])('uses the real key %s when it matches the ref', (key) => {
    expect(realSpaceKey(refKey(key), key)).toBe(key)
  })

  it('reads a leading "_" as "~" when the session has only the sanitised key', () => {
    expect(realSpaceKey(refKey('~abc123'), '_abc123')).toBe('~abc123')
  })

  it('keeps the ref key when metadata is absent', () => {
    expect(realSpaceKey('ENG', undefined)).toBe('ENG')
  })

  it('ignores metadata that does not match the ref', () => {
    expect(realSpaceKey('ENG', 'OTHER')).toBe('ENG')
  })
})
