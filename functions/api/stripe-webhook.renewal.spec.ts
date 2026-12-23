// @vitest-environment node
import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequest } from './stripe-webhook'

vi.mock('../utils/sentry', () => ({ captureError: vi.fn() }))

const SECRET = 'whsec_test_secret'
const SUB = 'sub_bundle1'
const KEY = 'license:cloud-1:ENG'
const BUNDLE_PRODUCT = 'prod_TDjzue6phNbdFn'
const DAY = 24 * 60 * 60 * 1000
const seconds = (iso: string) => Date.parse(iso) / 1000

function makeKV(records: Record<string, unknown> = {}) {
  const store = new Map(Object.entries(records).map(([k, v]) => [k, JSON.stringify(v)]))
  return {
    store,
    read: (key: string) => JSON.parse(store.get(key) as string),
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => { store.set(key, value) }),
    // Two keys a page, so the lookup has to follow the cursor.
    list: vi.fn(async ({ prefix, cursor }: { prefix: string; cursor?: string }) => {
      const names = [...store.keys()].filter((k) => k.startsWith(prefix)).sort()
      const from = Number(cursor ?? 0)
      const done = from + 2 >= names.length
      return {
        keys: names.slice(from, from + 2).map((name) => ({ name })),
        list_complete: done,
        ...(done ? {} : { cursor: String(from + 2) }),
      }
    }),
  }
}

async function deliver(kv: ReturnType<typeof makeKV>, type: string, object: unknown) {
  const payload = JSON.stringify({ type, data: { object } })
  const t = Math.floor(Date.now() / 1000)
  const v1 = createHmac('sha256', SECRET).update(`${t}.${payload}`).digest('hex')
  const request = new Request('https://example.com/api/stripe-webhook', {
    method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${v1}` }, body: payload,
  })
  return onRequest({ request, env: { STRIPE_WEBHOOK_SECRET: SECRET, SPACE_LICENSE_KV: kv } } as any)
}

// Invoice as API version 2018-11-08 sends it. `period_end` on the invoice looks
// back one period; the paid year is on the subscription line.
function renewalInvoice(paidFrom: string, paidTo: string, overrides: Record<string, unknown> = {}, product = BUNDLE_PRODUCT) {
  return {
    id: 'in_1',
    object: 'invoice',
    billing_reason: 'subscription_cycle',
    subscription: SUB,
    customer_email: 'buyer@example.com',
    paid: true,
    period_end: seconds(paidFrom),
    lines: {
      data: [
        { type: 'invoiceitem', plan: null, period: { start: seconds(paidFrom), end: seconds(paidFrom) } },
        { type: 'subscription', plan: { product }, period: { start: seconds(paidFrom), end: seconds(paidTo) } },
      ],
    },
    ...overrides,
  }
}

const licence = (overrides: Record<string, unknown> = {}) => ({
  cloudId: 'cloud-1', spaceKey: 'ENG', status: 'active', activatedBy: 'buyer@example.com',
  paymentReference: SUB, expiresAt: '2027-12-26T00:00:00.000Z',
  createdAt: '2026-12-23T00:00:00.000Z', updatedAt: '2026-12-23T00:00:00.000Z', ...overrides,
})

const firstPurchase = {
  id: 'cs_1', customer_email: 'buyer@example.com', metadata: {},
  client_reference_id: 'example-tenant__ENG', subscription: SUB,
}

describe('stripe-webhook: yearly Bundle renewal', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-23T00:00:00Z') })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ cloudId: 'cloud-1' }))))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('extends the licence bought through the Payment Link by the paid year', async () => {
    const kv = makeKV()
    await deliver(kv, 'checkout.session.completed', firstPurchase)
    expect(kv.read(KEY)).toMatchObject({ paymentReference: SUB, expiresAt: '2027-12-26T00:00:00.000Z' })

    vi.setSystemTime(Date.parse('2027-12-23T01:00:00Z'))
    const res = await deliver(kv, 'invoice.paid', renewalInvoice('2027-12-23T00:00:00Z', '2028-12-23T00:00:00Z'))

    expect(res.status).toBe(200)
    expect(kv.read(KEY)).toMatchObject({
      status: 'active', paymentReference: SUB, expiresAt: '2028-12-26T00:00:00.000Z', createdAt: '2026-12-23T00:00:00.000Z',
    })
    expect(kv.read('license-index')).toEqual([{ cloudId: 'cloud-1', spaceKey: 'ENG' }])
  })

  it('keeps the first year open past the renewal charge, also in a leap year', async () => {
    vi.setSystemTime(Date.parse('2027-12-23T00:00:00Z'))
    const kv = makeKV()
    await deliver(kv, 'checkout.session.completed', firstPurchase)
    // 2028 has 366 days, and Stripe charges about an hour after the period starts.
    expect(Date.parse(kv.read(KEY).expiresAt)).toBeGreaterThan(Date.parse('2028-12-23T01:00:00Z') + DAY)
  })

  it('gives the same date when the renewal is delivered twice', async () => {
    const kv = makeKV({ [KEY]: licence() })
    const invoice = renewalInvoice('2027-12-23T00:00:00Z', '2028-12-23T00:00:00Z')
    await deliver(kv, 'invoice.paid', invoice)
    vi.setSystemTime(Date.now() + 3 * DAY)
    await deliver(kv, 'invoice.paid', invoice)
    expect(kv.read(KEY).expiresAt).toBe('2028-12-26T00:00:00.000Z')
  })

  it('does not shorten the licence when an older renewal arrives late', async () => {
    const kv = makeKV({ [KEY]: licence() })
    await deliver(kv, 'invoice.paid', renewalInvoice('2028-12-23T00:00:00Z', '2029-12-23T00:00:00Z'))
    await deliver(kv, 'invoice.paid', renewalInvoice('2027-12-23T00:00:00Z', '2028-12-23T00:00:00Z'))
    expect(kv.read(KEY).expiresAt).toBe('2029-12-26T00:00:00.000Z')
  })

  it.each([
    ['a renewal', 'invoice.paid', renewalInvoice('2026-11-26T00:00:00Z', '2027-11-26T00:00:00Z')],
    ['a repeated first purchase', 'checkout.session.completed', firstPurchase],
  ])('does not shorten a date extended by hand: %s', async (_name, type, object) => {
    const kv = makeKV({ [KEY]: licence({ expiresAt: '2028-06-30T23:59:59.000Z' }) })
    await deliver(kv, type, object)
    expect(kv.read(KEY).expiresAt).toBe('2028-06-30T23:59:59.000Z')
  })

  it('reopens an expired licence when a retried charge succeeds', async () => {
    vi.setSystemTime(Date.parse('2028-01-10T00:00:00Z'))
    const kv = makeKV({ [KEY]: licence() })
    await deliver(kv, 'invoice.paid', renewalInvoice('2027-12-23T00:00:00Z', '2028-12-23T00:00:00Z'))
    expect(kv.read(KEY).expiresAt).toBe('2028-12-26T00:00:00.000Z')
  })

  it('starts a switched-off licence from the new payment, not from its old date', async () => {
    const kv = makeKV({ [KEY]: licence({ status: 'inactive', expiresAt: '2031-01-01T00:00:00.000Z' }) })
    await deliver(kv, 'checkout.session.completed', firstPurchase)
    expect(kv.read(KEY)).toMatchObject({ status: 'active', expiresAt: '2027-12-26T00:00:00.000Z' })
  })

  it('finds the space among other licences and leaves those alone', async () => {
    const others = {
      'license:cloud-0:AAA': licence({ cloudId: 'cloud-0', spaceKey: 'AAA', paymentReference: 'sub_other' }),
      'license:cloud-0:BBB': licence({ cloudId: 'cloud-0', spaceKey: 'BBB', paymentReference: undefined }),
      'license:cloud-0:CCC:user-1': licence({ cloudId: 'cloud-0', spaceKey: 'CCC', userAccountId: 'user-1', paymentReference: undefined }),
    }
    const kv = makeKV({ ...others, [KEY]: licence() })
    await deliver(kv, 'invoice.paid', renewalInvoice('2027-12-23T00:00:00Z', '2028-12-23T00:00:00Z'))
    expect(kv.read(KEY).expiresAt).toBe('2028-12-26T00:00:00.000Z')
    for (const [key, value] of Object.entries(others)) expect(kv.read(key)).toEqual(JSON.parse(JSON.stringify(value)))
  })

  it.each([
    ['the first invoice of a subscription', 'invoice.paid', { billing_reason: 'subscription_create' }],
    ['a plan change', 'invoice.paid', { billing_reason: 'subscription_update' }],
    ['a failed charge', 'invoice.payment_failed', { paid: false }],
  ])('ignores %s', async (_name, type, overrides) => {
    const kv = makeKV({ [KEY]: licence() })
    const res = await deliver(kv, type, renewalInvoice('2027-12-23T00:00:00Z', '2028-12-23T00:00:00Z', overrides))
    expect(await res.json()).toEqual({ received: true, action: 'ignored' })
    expect(kv.put).not.toHaveBeenCalled()
  })

  it('renews a licence bought as the second Bundle product', async () => {
    const kv = makeKV({ [KEY]: licence() })
    await deliver(kv, 'invoice.paid', renewalInvoice('2027-12-23T00:00:00Z', '2028-12-23T00:00:00Z', {}, 'prod_TWKQKxY0dAwFWG'))
    expect(kv.read(KEY).expiresAt).toBe('2028-12-26T00:00:00.000Z')
  })

  it('ignores a renewal of another product without reading the licences or reporting it', async () => {
    const { captureError } = await import('../utils/sentry')
    const kv = makeKV({ [KEY]: licence() })
    const res = await deliver(kv, 'invoice.paid',
      renewalInvoice('2027-12-23T00:00:00Z', '2028-12-23T00:00:00Z', { subscription: 'sub_other' }, 'prod_other'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ received: true, action: 'ignored' })
    expect(kv.list).not.toHaveBeenCalled()
    expect(captureError).not.toHaveBeenCalled()
  })

  it('accepts a renewal of a subscription that has no licence, writes nothing and reports it', async () => {
    const { captureError } = await import('../utils/sentry')
    const kv = makeKV({ [KEY]: licence() })
    const res = await deliver(kv, 'invoice.paid',
      renewalInvoice('2027-12-23T00:00:00Z', '2028-12-23T00:00:00Z', { subscription: 'sub_unrelated' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ received: true, action: 'no_matching_license' })
    expect(kv.put).not.toHaveBeenCalled()
    expect(captureError).toHaveBeenCalled()
  })

  it('answers 500 when the licence store fails, so Stripe sends the renewal again', async () => {
    const kv = makeKV({ [KEY]: licence() })
    kv.put.mockRejectedValue(new Error('KV down'))
    const res = await deliver(kv, 'invoice.paid', renewalInvoice('2027-12-23T00:00:00Z', '2028-12-23T00:00:00Z'))
    expect(res.status).toBe(500)
  })
})
