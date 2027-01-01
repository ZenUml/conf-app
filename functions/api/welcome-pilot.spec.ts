import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequestPost } from './welcome-pilot'
import { onRequestGet as lookup } from './targeted-survey'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite')

const LITE = '8ad26115-211f-4216-971b-0540f606303d'
const welcome = { arm: 'welcome', experiment: 'lite-welcome-v1', expires_at: '2099-09-01T00:00:00Z' }
let db: DatabaseSync
let kv: Map<string, string>
const fit = {
  cloudId: 'site-a', accountId: 'user-a', forgeAppId: LITE,
  invocationSource: 'frontend', siteUrl: 'https://example.atlassian.net',
}

function context(options: Partial<typeof fit> = {}, userToken = true) {
  return {
    request: new Request('https://test.example/api/welcome-pilot?client=untrusted', {
      method: 'POST', body: JSON.stringify({ attemptId: crypto.randomUUID() }),
      headers: userToken ? { 'x-forge-oauth-user': 'test-user-token' } : {},
    }),
    data: { forgeContext: { ...fit, ...options } },
    env: {
      KV_FEATURE_FLAGS: { get: async (key: string) => kv.get(key) },
      DB: {
        prepare: (sql: string) => ({
          bind: (...values: Array<string | number>) => ({
            run: async () => ({ success: true, meta: { changes: db.prepare(sql).run(...values).changes } }),
            first: async () => db.prepare(sql).get(...values),
            all: async () => ({ success: true, results: db.prepare(sql).all(...values) }),
          }),
        }),
      },
    },
  }
}

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  db.exec(readFileSync('functions/migrations/0047_lite_welcome_claim.sql', 'utf8'))
  db.exec(readFileSync('functions/migrations/0048_lite_welcome_attempt.sql', 'utf8'))
  db.exec(`CREATE TABLE CustomContent (
    contentId TEXT, appId INTEGER NOT NULL, cloudId TEXT NOT NULL,
    pageId TEXT, latestVersionNumber INTEGER NOT NULL DEFAULT 1, body TEXT
  )`)
  db.exec('CREATE INDEX idx_custom_content_cloud_id ON CustomContent (cloudId, appId)')
  db.exec('CREATE TABLE AtlassianInstance (cloudId TEXT PRIMARY KEY, clientDomain TEXT)')
  db.exec('CREATE TABLE ForgeInstallation (cloudId TEXT, appId TEXT, createdAt TEXT)')
  kv = new Map([
    ['PAYWALL_EXEMPTIONS', '{}'],
    ['welcome:pilot:v1:example', JSON.stringify(welcome)],
    ['insert-hint:site:example', JSON.stringify({ products: ['lite'], cloud_id: 'site-a', start: '2026-01-01', source: 'first-touch' })],
  ])
})
afterEach(() => db.close())

// The older contracts compare the body without the read duration, which has its own cases.
async function onRequestGet(ctx: never) {
  const response = await lookup(ctx)
  const { WELCOME_FULL_STATUS_MS: _, ...body } = await response.json() as Record<string, unknown>
  return new Response(JSON.stringify(body), response)
}

function mirrorDiagram(id: string, pageId: string, raw: unknown) {
  db.prepare('INSERT INTO CustomContent (contentId, appId, cloudId, pageId, body) VALUES (?, ?, ?, ?, ?)')
    .run(id, LITE, 'site-a', pageId, JSON.stringify({ raw: { value: JSON.stringify(raw), representation: 'raw' } }))
}

describe('Lite welcome pilot endpoint', () => {
  it('returns only the filtered assignment for a signed-in Lite installation', async () => {
    kv.set('welcome:pilot:v1:example', JSON.stringify({ ...welcome, extra: 'unrelated' }))
    const response = await onRequestGet(context() as never)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ survey: null, WELCOME_PILOT: welcome })
    expect(await (await onRequestGet(context({}, false) as never)).json()).toEqual({ survey: null })
    expect((await onRequestPost(context({}, false) as never)).status).toBe(403)
    expect(await (await onRequestGet(context({ forgeAppId: 'full' }) as never)).json()).toEqual({ survey: null })
  })

  // Status and business response fields are pinned to the pre-diagnostic endpoints.
  it.each([
    { name: 'missing', raw: undefined, claimStatus: 200, claimed: false },
    { name: 'empty', raw: '', claimStatus: 200, claimed: false },
    { name: 'malformed JSON', raw: '{', claimStatus: 503, claimed: false },
    { name: 'invalid structure', raw: JSON.stringify({ ...welcome, arm: 'invalid' }), claimStatus: 200, claimed: false },
    { name: 'expired', raw: JSON.stringify({ ...welcome, expires_at: '2000-01-01T00:00:00Z' }), claimStatus: 200, claimed: false },
    { name: 'active', raw: JSON.stringify(welcome), claimStatus: 200, claimed: true },
  ])('preserves base GET and POST responses for a $name assignment', async ({ raw, claimStatus, claimed }) => {
    const key = 'welcome:pilot:v1:example'
    if (raw === undefined) kv.delete(key)
    else kv.set(key, raw)

    const lookup = await onRequestGet(context() as never)
    const { WELCOME_SKIP, ...lookupBody } = await lookup.json()
    expect({ status: lookup.status, body: lookupBody }).toEqual({
      status: 200, body: claimed ? { survey: null, WELCOME_PILOT: welcome } : { survey: null },
    })
    const claim = await onRequestPost(context() as never)
    const { reason, ...claimBody } = await claim.json()
    expect({ status: claim.status, body: claimBody }).toEqual({ status: claimStatus, body: { claimed } })
  })

  it('makes one KV read with no assignment and never leaks an expired arm', async () => {
    const ctx = context()
    kv.delete('welcome:pilot:v1:example')
    const keys: string[] = []
    ctx.env.KV_FEATURE_FLAGS.get = async key => { keys.push(key); return kv.get(key) }
    const get = async () => (await onRequestGet(ctx as never)).json()
    expect(await get()).toEqual({ survey: null })
    expect(keys).toEqual(['welcome:pilot:v1:example'])
    kv.set(keys[0], JSON.stringify({ ...welcome, expires_at: '2000-01-01T00:00:00Z' }))
    expect(await get()).toEqual({ survey: null })
  })

  // Production KV read latency, 2026-12-22 14:58 to 2026-12-23 00:30 UTC. The survey key is
  // absent and stays hot at about 3 ms. The site assignment is hot (P75 6 ms) or cold (P50 84 ms, P99 340 ms).
  it.each([6, 84, 340])('offers the welcome when the assignment read takes %i ms and the survey read 3 ms', async assignmentMs => {
    vi.useFakeTimers()
    try {
      const after = <T>(ms: number, value: T) => new Promise<T>(resolve => setTimeout(() => resolve(value), ms))
      const ctx = context()
      const get = ctx.env.KV_FEATURE_FLAGS.get
      ctx.env.KV_FEATURE_FLAGS.get = key => key.startsWith('welcome:pilot:') ? after(assignmentMs, kv.get(key)) : get(key)
      Object.assign(ctx.env, { SPACE_LICENSE_KV: { get: () => after(3, null) } })
      const pending = onRequestGet(ctx as never)
      await vi.advanceTimersByTimeAsync(assignmentMs)
      expect(await (await pending).json()).toEqual({ survey: null, WELCOME_PILOT: welcome })
    } finally {
      vi.useRealTimers()
    }
  })

  it('skips an assignment later than 500 ms without claiming and tries again on the next page', async () => {
    const ctx = context()
    const get = vi.spyOn(ctx.env.KV_FEATURE_FLAGS, 'get')
    let finishRead!: (value: string) => void
    const lateAssignment = new Promise<string>(resolve => { finishRead = resolve })
    get.mockReturnValueOnce(lateAssignment)
    vi.useFakeTimers()
    try {
      const pending = onRequestGet(ctx as never)
      await vi.advanceTimersByTimeAsync(500)
      expect(await (await pending).json()).toEqual({ survey: null, WELCOME_SKIP: { reason: 'pilot_assignment_timeout' } })
    } finally {
      vi.useRealTimers()
    }
    finishRead(JSON.stringify(welcome))
    await lateAssignment
    expect(db.prepare('SELECT COUNT(*) AS n FROM LiteWelcomeClaim').get()?.n).toBe(0)
    expect(await (await onRequestGet(ctx as never)).json()).toMatchObject({ WELCOME_PILOT: welcome })
    expect(await (await onRequestPost(ctx as never)).json()).toEqual({ claimed: true })
  })

  it('distinguishes an invalid but parseable assignment from a real absence', async () => {
    kv.set('welcome:pilot:v1:example', JSON.stringify({ ...welcome, arm: 'invalid' }))
    expect(await (await onRequestGet(context() as never)).json()).toEqual({
      survey: null, WELCOME_SKIP: { reason: 'pilot_assignment_failed' },
    })
  })

  it('keeps assignment errors separate from normal lookup misses', async () => {
    const ctx = context()
    vi.spyOn(ctx.env.KV_FEATURE_FLAGS, 'get').mockRejectedValueOnce(new Error('offline'))
    expect(await (await onRequestGet(ctx as never)).json()).toEqual({
      survey: null, WELCOME_SKIP: { reason: 'pilot_assignment_failed' },
    })
  })

  it('ends a hung verification 1800 ms after the request starts and attests the existing assignment on timeout', async () => {
    vi.useFakeTimers()
    try {
      const ctx = context()
      const get = ctx.env.KV_FEATURE_FLAGS.get
      ctx.env.KV_FEATURE_FLAGS.get = key => key === 'PAYWALL_EXEMPTIONS' ? new Promise(() => {}) : get(key)
      const result = vi.fn()
      const pending = onRequestGet(ctx as never).then(result)
      await vi.advanceTimersByTimeAsync(1799)
      expect(result).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      await pending
      expect(await result.mock.calls[0][0].json()).toEqual({
        survey: null, WELCOME_SKIP: { assignment: welcome, reason: 'pilot_verification_timeout', pending: ['exemptions'] },
        WELCOME_READ_RETRIES: ['exemptions:none'],
      })
      expect(db.prepare('SELECT COUNT(*) AS n FROM LiteWelcomeClaim').get()?.n).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  describe('when a verification read is slow', () => {
    const after = <T>(ms: number, value: T) => new Promise<T>(resolve => setTimeout(() => resolve(value), ms))
    const reads = ['first_touch', 'exemptions', 'full_status'] as const

    /** Delay one verification read; `ms` of Infinity never settles. */
    function slow(read: typeof reads[number], ms: number) {
      const ctx = context()
      const wait = <T>(value: T) => ms === Infinity ? new Promise<T>(() => {}) : after(ms, value)
      const get = ctx.env.KV_FEATURE_FLAGS.get
      const key = read === 'first_touch' ? 'insert-hint:site:example' : 'PAYWALL_EXEMPTIONS'
      if (read !== 'full_status') ctx.env.KV_FEATURE_FLAGS.get = name => name === key ? wait(kv.get(name)) : get(name)
      else {
        const prepare = ctx.env.DB.prepare
        ctx.env.DB.prepare = sql => {
          const statement = prepare(sql)
          if (!sql.includes('FROM ForgeInstallation')) return statement
          return { bind: (...values) => ({ ...statement.bind(...values), first: async () => {
            await wait(undefined)
            return statement.bind(...values).first()
          } }) }
        }
      }
      return ctx
    }
    async function lookupAt(ctx: ReturnType<typeof context>) {
      const start = Date.now()
      let at: number | undefined
      const response = Promise.resolve(lookup(ctx as never)).then(value => { at = Date.now() - start; return value })
      await vi.advanceTimersByTimeAsync(5000)
      return { at, body: await (await response).json() }
    }
    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers() })

    describe('and only the first attempt hangs', () => {
      /** `hung` attempts never settle; later ones run normally. */
      function stuck(read: typeof reads[number], hung = 1) {
        const ctx = context()
        const attempts = vi.fn()
        const get = ctx.env.KV_FEATURE_FLAGS.get
        const key = read === 'first_touch' ? 'insert-hint:site:example' : 'PAYWALL_EXEMPTIONS'
        const take = <T>(run: () => Promise<T>) => {
          attempts()
          return attempts.mock.calls.length <= hung ? new Promise<T>(() => {}) : run()
        }
        if (read !== 'full_status') ctx.env.KV_FEATURE_FLAGS.get = name => name === key ? take(() => get(name)) : get(name)
        else {
          const prepare = ctx.env.DB.prepare
          ctx.env.DB.prepare = sql => {
            const statement = prepare(sql)
            if (!sql.includes('FROM ForgeInstallation') || sql.includes('INSERT')) return statement
            return { bind: (...values) => ({ ...statement.bind(...values), first: () => take(statement.bind(...values).first) }) }
          }
        }
        return { ctx, attempts }
      }
      async function claimAt(ctx: ReturnType<typeof context>) {
        const response = Promise.resolve(onRequestPost(ctx as never))
        await vi.advanceTimersByTimeAsync(5000)
        return (await response).json()
      }
      const claims = () => db.prepare('SELECT COUNT(*) AS n FROM LiteWelcomeClaim').get()?.n

      it.each(reads)('offers the welcome from the second %s read', async read => {
        const { ctx, attempts } = stuck(read)
        const { at, body } = await lookupAt(ctx)
        expect({ at, pilot: body.WELCOME_PILOT, retries: body.WELCOME_READ_RETRIES })
          .toEqual({ at: 600, pilot: welcome, retries: [`${read}:second`] })
        expect(attempts).toHaveBeenCalledTimes(2)
      })

      it.each(reads)('claims once from the second %s read', async read => {
        const { ctx, attempts } = stuck(read)
        const writes = vi.spyOn(ctx.env.DB, 'prepare')
        expect(await claimAt(ctx)).toEqual({ claimed: true, WELCOME_READ_RETRIES: [`${read}:second`] })
        expect(attempts).toHaveBeenCalledTimes(2)
        expect(writes.mock.calls.filter(([sql]) => sql.includes('INSERT'))).toHaveLength(1)
        expect(claims()).toBe(1)
      })

      it.each(reads)('never sends a third %s read and ends at the deadline', async read => {
        const { ctx, attempts } = stuck(read, 2)
        const { at, body } = await lookupAt(ctx)
        expect({ at, skip: body.WELCOME_SKIP, pilot: body.WELCOME_PILOT, retries: body.WELCOME_READ_RETRIES }).toEqual({
          at: 1800, skip: { assignment: welcome, reason: 'pilot_verification_timeout', pending: [read] },
          pilot: undefined, retries: [`${read}:none`],
        })
        expect(attempts).toHaveBeenCalledTimes(2)
      })

      it.each([welcome, { ...welcome, arm: 'control' }])('keeps a Full site out of the $arm group', async assignment => {
        kv.set('welcome:pilot:v1:example', JSON.stringify(assignment))
        db.prepare('INSERT INTO ForgeInstallation VALUES (?, ?, ?)').run('site-a', 'd9e4002b-120b-426b-834b-402a4a5adce7', '2020-01-01')
        const { body } = await lookupAt(stuck('full_status').ctx)
        expect(body).toMatchObject({ WELCOME_SKIP: { reason: 'pilot_full_installed' } })
        expect(body).not.toHaveProperty('WELCOME_PILOT')
        expect(await claimAt(stuck('full_status').ctx)).toMatchObject({ claimed: false, reason: 'pilot_full_installed' })
        expect(claims()).toBe(0)
      })

      it('waits for the other attempt when the first Full status read fails late', async () => {
        const ctx = context()
        const prepare = ctx.env.DB.prepare
        let attempt = 0
        ctx.env.DB.prepare = sql => {
          if (!sql.includes('FROM ForgeInstallation')) return prepare(sql)
          return { bind: () => ({ first: () => ++attempt === 1
            ? new Promise((_, reject) => setTimeout(() => reject(new Error('D1 unavailable')), 700))
            : after(300, null) }) } as never
        }
        const { at, body } = await lookupAt(ctx)
        expect({ at, pilot: body.WELCOME_PILOT, retries: body.WELCOME_READ_RETRIES })
          .toEqual({ at: 900, pilot: welcome, retries: ['full_status:second'] })
      })

      it('does not offer when both Full status attempts fail', async () => {
        const ctx = context()
        const prepare = ctx.env.DB.prepare
        ctx.env.DB.prepare = sql => sql.includes('FROM ForgeInstallation')
          ? { bind: () => ({ first: () => new Promise((_, reject) => setTimeout(() => reject(new Error('down')), 700)) }) } as never
          : prepare(sql)
        const { at, body } = await lookupAt(ctx)
        expect({ at, reason: body.WELCOME_SKIP?.reason, pilot: body.WELCOME_PILOT, retries: body.WELCOME_READ_RETRIES })
          .toEqual({ at: 1300, reason: 'pilot_verification_failed', pilot: undefined, retries: ['full_status:none'] })
      })
    })

    it.each(reads)('offers the welcome when the %s read takes 700 ms', async read => {
      expect(await lookupAt(slow(read, 700))).toMatchObject({ at: 700, body: { survey: null, WELCOME_PILOT: welcome } })
    })

    const control = { ...welcome, arm: 'control' }
    it.each([welcome, control])('returns the $arm result when the Full status read takes 1500 ms', async assignment => {
      kv.set('welcome:pilot:v1:example', JSON.stringify(assignment))
      expect(await lookupAt(slow('full_status', 1500))).toEqual({ at: 1500, body: {
        survey: null, WELCOME_PILOT: assignment, WELCOME_FULL_STATUS_MS: 1500, WELCOME_READ_RETRIES: ['full_status:first'],
      } })
    })

    it('records a slow Full installation under its own reason', async () => {
      db.prepare('INSERT INTO ForgeInstallation VALUES (?, ?, ?)').run('site-a', 'd9e4002b-120b-426b-834b-402a4a5adce7', '2020-01-01')
      expect(await lookupAt(slow('full_status', 1500))).toEqual({ at: 1500, body: {
        survey: null, WELCOME_SKIP: { assignment: welcome, reason: 'pilot_full_installed' }, WELCOME_FULL_STATUS_MS: 1500,
        WELCOME_READ_RETRIES: ['full_status:first'],
      } })
    })

    it('verifies while the survey reads run', async () => {
      const ctx = slow('full_status', 1500)
      Object.assign(ctx.env, { SPACE_LICENSE_KV: { get: () => after(600, null) } })
      expect(await lookupAt(ctx)).toMatchObject({ at: 1500, body: { survey: null, WELCOME_PILOT: welcome } })
    })

    it.each(reads)('ends inside the budget and names a %s read that never settles', async read => {
      const { at, body } = await lookupAt(slow(read, Infinity))
      expect({ at, skip: body.WELCOME_SKIP, pilot: body.WELCOME_PILOT }).toEqual({
        at: 1800, skip: { assignment: welcome, reason: 'pilot_verification_timeout', pending: [read] }, pilot: undefined,
      })
      // Only a finished read has a duration; a lower bound is never reported.
      expect('WELCOME_FULL_STATUS_MS' in body).toBe(read !== 'full_status')
    })

    // The survey read alone can pass 1000 ms (a finished survey costs several D1 reads).
    it.each([
      [2400, 2400, { WELCOME_PILOT: welcome }],
      [Infinity, 2500, { WELCOME_SKIP: { reason: 'pilot_verification_timeout' } }],
    ])('keeps 1000 ms for verification after a 1500 ms survey read (Full status at %i ms)', async (readMs, at, body) => {
      const ctx = slow('full_status', readMs)
      Object.assign(ctx.env, { SPACE_LICENSE_KV: { get: () => after(1500, null) } })
      expect(await lookupAt(ctx)).toMatchObject({ at, body })
    })

    it('neither shows nor hides a D1 error', async () => {
      const ctx = context()
      const prepare = ctx.env.DB.prepare
      ctx.env.DB.prepare = sql => sql.includes('FROM ForgeInstallation')
        ? { bind: () => ({ first: () => Promise.reject(new Error('D1 unavailable')) }) } as never : prepare(sql)
      const { body } = await lookupAt(ctx)
      expect(body).toMatchObject({ WELCOME_SKIP: { reason: 'pilot_verification_failed' } })
      expect(body).not.toHaveProperty('WELCOME_PILOT')
    })

    it('shares the budget with a slow assignment read', async () => {
      const ctx = slow('full_status', Infinity)
      const get = ctx.env.KV_FEATURE_FLAGS.get
      ctx.env.KV_FEATURE_FLAGS.get = key => key.startsWith('welcome:pilot:') ? after(400, kv.get(key)) : get(key)
      expect(await lookupAt(ctx)).toMatchObject({ at: 1800, body: { WELCOME_SKIP: { pending: ['full_status'] } } })
    })

    it('handles a read that rejects after the budget ended', async () => {
      const ctx = context()
      const get = ctx.env.KV_FEATURE_FLAGS.get
      ctx.env.KV_FEATURE_FLAGS.get = key => key === 'PAYWALL_EXEMPTIONS'
        ? new Promise((_, reject) => setTimeout(() => reject(new Error('late')), 2500)) : get(key)
      // Vitest fails the run on an unhandled rejection.
      expect(await lookupAt(ctx)).toMatchObject({ at: 1800, body: { WELCOME_SKIP: { reason: 'pilot_verification_timeout' } } })
    })

    it('never holds a matching survey for a hung or failing verification', async () => {
      for (const failure of [() => new Promise<string>(() => {}), () => Promise.reject(new Error('offline'))]) {
        const ctx = context()
        const get = ctx.env.KV_FEATURE_FLAGS.get
        ctx.env.KV_FEATURE_FLAGS.get = key => key === 'PAYWALL_EXEMPTIONS' ? failure() : get(key)
        const prepare = ctx.env.DB.prepare
        ctx.env.DB.prepare = sql => sql.includes('TargetedSurvey')
          ? { first: async () => null, bind: () => ({ first: async () => null }) } as never : prepare(sql)
        Object.assign(ctx.env, { SPACE_LICENSE_KV: { get: async () => JSON.stringify({
          uuid: '71861d63-dc0b-4a75-8a04-724711577d70', revision: 1, enabled: true, products: ['lite'],
          cloudId: fit.cloudId, accountId: fit.accountId, startsAt: '2020-01-01T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z',
          title: 'Fixture', question: 'Fixture?', options: [{ id: 'editing', label: 'Editing' }],
        }) } })
        const { at, body } = await lookupAt(ctx)
        expect({ at, keys: Object.keys(body), survey: !!body.survey }).toEqual({ at: 0, keys: ['survey'], survey: true })
      }
    })

    it('does no extra read and no extra wait without an assignment', async () => {
      kv.delete('welcome:pilot:v1:example')
      const ctx = context()
      const kvRead = vi.spyOn(ctx.env.KV_FEATURE_FLAGS, 'get')
      const dbRead = vi.spyOn(ctx.env.DB, 'prepare')
      expect(await lookupAt(ctx)).toEqual({ at: 0, body: { survey: null } })
      expect(kvRead.mock.calls).toEqual([['welcome:pilot:v1:example']])
      expect(dbRead).not.toHaveBeenCalled()
    })
  })

  it('uses the authenticated site, rejects expired assignments and requires new-install eligibility', async () => {
    const claim = (options?: Partial<typeof fit>) => onRequestPost(context(options) as never).then(r => r.json())
    expect(await claim({ siteUrl: 'https://example-tenant.atlassian.net' })).toEqual({ claimed: false, reason: 'claim_unassigned' })
    expect(await claim({ cloudId: 'site-b' })).toEqual({ claimed: false, reason: 'pilot_first_touch_ineligible' })
    kv.set('welcome:pilot:v1:example', JSON.stringify({ ...welcome, expires_at: '2000-01-01T00:00:00Z' }))
    expect(await claim()).toEqual({ claimed: false, reason: 'claim_unassigned' })
    kv.set('welcome:pilot:v1:example', JSON.stringify({ ...welcome, expires_at: '2099-02-30T00:00:00Z' }))
    expect(await claim()).toEqual({ claimed: false, reason: 'claim_failed' })
    kv.set('welcome:pilot:v1:example', JSON.stringify(welcome))
    kv.delete('insert-hint:site:example')
    expect(await claim()).toEqual({ claimed: false, reason: 'pilot_first_touch_missing' })
  })

  it('reports the existing first-touch waiting period without passing it', async () => {
    kv.set('insert-hint:site:example', JSON.stringify({
      products: ['lite'], cloud_id: fit.cloudId, start: new Date().toISOString().slice(0, 10), source: 'first-touch',
    }))
    expect(await (await onRequestGet(context() as never)).json()).toEqual({
      survey: null, WELCOME_SKIP: { assignment: welcome, reason: 'pilot_waiting_period' },
    })
    expect(await (await onRequestPost(context() as never)).json()).toEqual({ claimed: false, reason: 'pilot_waiting_period' })
  })

  describe('when the owner waived the first-touch record for one installation', () => {
    const key = 'insert-hint:site:example'
    const lookup = async (options?: Partial<typeof fit>) => (await onRequestGet(context(options) as never)).json()
    const claim = async (options?: Partial<typeof fit>) => (await onRequestPost(context(options) as never)).json()
    const refused = (reason: string) => ({
      lookup: { survey: null, WELCOME_SKIP: { assignment: welcome, reason } }, claim: { claimed: false, reason },
    })
    beforeEach(() => {
      kv.delete(key)
      kv.set('welcome:pilot:v1:example', JSON.stringify({ ...welcome, first_touch_waived_for: 'site-a' }))
    })

    it('admits each user once without a first-touch record and keeps the waiver on the server', async () => {
      expect(await lookup()).toEqual({ survey: null, WELCOME_PILOT: welcome })
      expect(await claim()).toEqual({ claimed: true })
      expect(await claim()).toEqual({ claimed: false })
    })

    it('refuses another installation at the same address', async () => {
      expect({ lookup: await lookup({ cloudId: 'site-b' }), claim: await claim({ cloudId: 'site-b' }) })
        .toEqual(refused('pilot_first_touch_missing'))
    })

    it.each([true, 'true', '', null, ['site-a']])('does not accept %j as a waiver', async waiver => {
      kv.set('welcome:pilot:v1:example', JSON.stringify({ ...welcome, first_touch_waived_for: waiver }))
      expect({ lookup: await lookup(), claim: await claim() }).toEqual(refused('pilot_first_touch_missing'))
    })

    // The waiver covers an absent record only. A stored record always decides.
    const record = { products: ['lite'], cloud_id: 'site-a', start: '2026-01-01', source: 'first-touch' }
    it.each([
      ['another cloud ID', { ...record, cloud_id: 'site-b' }, 'pilot_first_touch_ineligible'],
      ['another source', { ...record, source: 'manual' }, 'pilot_first_touch_ineligible'],
      ['an inactive Lite licence as the source', { ...record, source: 'uninstall-risk' }, 'pilot_first_touch_ineligible'],
      ['no Lite', { ...record, products: ['diagramly'] }, 'pilot_first_touch_ineligible'],
      ['no start date', { ...record, start: undefined }, 'pilot_first_touch_ineligible'],
      ['a start date inside the waiting period', { ...record, start: new Date().toISOString().slice(0, 10) }, 'pilot_waiting_period'],
    ])('still refuses a stored record with %s', async (_, stored, reason) => {
      kv.set(key, JSON.stringify(stored))
      expect({ lookup: await lookup(), claim: await claim() }).toEqual(refused(reason))
    })

    it('still refuses an unreadable stored record', async () => {
      kv.set(key, '{')
      expect(await lookup()).not.toHaveProperty('WELCOME_PILOT')
      expect(await claim()).toMatchObject({ claimed: false })
    })

    it('still refuses an exempt site, a Full installation and an expired assignment', async () => {
      kv.set('PAYWALL_EXEMPTIONS', '{"example":true}')
      expect({ lookup: await lookup(), claim: await claim() }).toEqual(refused('pilot_exempt'))
      kv.set('PAYWALL_EXEMPTIONS', '{}')
      db.prepare('INSERT INTO ForgeInstallation VALUES (?, ?, ?)').run('site-a', 'd9e4002b-120b-426b-834b-402a4a5adce7', '2020-01-01')
      expect({ lookup: await lookup(), claim: await claim() }).toEqual(refused('pilot_full_installed'))
      db.exec('DELETE FROM ForgeInstallation')
      kv.set('welcome:pilot:v1:example', JSON.stringify({ ...welcome, expires_at: '2000-01-01T00:00:00Z', first_touch_waived_for: 'site-a' }))
      expect(await lookup()).toEqual({ survey: null })
      expect(await claim()).toEqual({ claimed: false, reason: 'claim_unassigned' })
    })
  })

  it('does not query D1 or KV for a missing FIT site URL', async () => {
    const ctx = context({ siteUrl: undefined })
    const dbRead = vi.spyOn(ctx.env.DB, 'prepare')
    const kvRead = vi.spyOn(ctx.env.KV_FEATURE_FLAGS, 'get')
    expect(await (await onRequestGet(ctx as never)).json()).toEqual({ survey: null })
    expect(dbRead).not.toHaveBeenCalled()
    expect(kvRead).not.toHaveBeenCalled()
  })

  it.each(['trial', 'paid', 'exempt', 'unknown'])('suppresses a new Full %s both at lookup and claim', async state => {
    const lookup = async () => (await onRequestGet(context() as never)).json()
    expect(await lookup()).toMatchObject({ WELCOME_PILOT: welcome })
    if (state === 'exempt') kv.set('PAYWALL_EXEMPTIONS', '{"example":true}')
    else if (state === 'unknown') kv.delete('PAYWALL_EXEMPTIONS')
    else db.prepare('INSERT INTO ForgeInstallation VALUES (?, ?, ?)').run(fit.cloudId,
      'd9e4002b-120b-426b-834b-402a4a5adce7', state === 'trial' ? new Date().toISOString() : '2020-01-01')
    const claim = await (await onRequestPost(context() as never)).json()
    const reason = state === 'unknown' ? 'pilot_verification_failed' : state === 'exempt' ? 'pilot_exempt' : 'pilot_full_installed'
    expect({ lookup: await lookup(), claim }).toEqual({
      lookup: { survey: null, WELCOME_SKIP: { assignment: welcome, reason } },
      claim: { claimed: false, reason: state === 'unknown' ? 'claim_failed' : reason },
    })
    expect(db.prepare('SELECT COUNT(*) AS n FROM LiteWelcomeClaim').get()?.n).toBe(0)
  })

  for (const full of ['d9e4002b-120b-426b-834b-402a4a5adce7', 'ari:cloud:ecosystem::app/d9e4002b-120b-426b-834b-402a4a5adce7']) {
    it.each([false, true])(`rejects Full ${full} arriving immediately before INSERT (retry=%s)`, async retry => {
      const ctx = context()
      if (retry) {
        const first = { ...ctx, request: ctx.request.clone() }
        expect(await (await onRequestPost(first as never)).json()).toEqual({ claimed: true })
      }
      const prepare = ctx.env.DB.prepare
      ctx.env.DB.prepare = sql => {
        if (sql.includes('INSERT INTO LiteWelcomeClaim')) {
          db.prepare('INSERT INTO ForgeInstallation VALUES (?, ?, ?)').run(fit.cloudId, full, new Date().toISOString())
        }
        return prepare(sql)
      }
      const response = await onRequestPost(ctx as never)
      expect(response.status).toBe(200)
      expect(db.prepare('SELECT COUNT(*) AS n FROM ForgeInstallation').get()?.n).toBe(1)
      expect(await response.json()).toEqual({ claimed: false })
      expect(db.prepare('SELECT COUNT(*) AS n FROM LiteWelcomeClaim').get()?.n).toBe(Number(retry))
    })
  }

  it('admits at most one concurrent request per user even when the site has a saved diagram', async () => {
    mirrorDiagram('user-diagram', '41', { title: 'Fixture diagram' })
    const claim = (accountId: string) => onRequestPost(context({ accountId }) as never).then(r => r.json())
    const results = await Promise.all([claim('user-a'), claim('user-a'), claim('user-a')])
    expect(results.filter(r => r.claimed)).toHaveLength(1)
    expect(await claim('user-b')).toEqual({ claimed: true })
  })

  it.each(['', '{}', 'null', '{', '{"attemptId":"bad"}'])('requires an attempt UUID for POST %j', async body => {
    const ctx = context()
    ctx.request = new Request(ctx.request, { method: 'POST', body })
    expect((await onRequestPost(ctx as never)).status).toBe(400)
    expect(db.prepare('SELECT COUNT(*) AS n FROM LiteWelcomeClaim').get()?.n).toBe(0)
  })

  it('replays only the same pending attempt after a lost response, even if a diagram was saved in the meantime', async () => {
    const attemptId = crypto.randomUUID()
    const claim = async (id: string) => {
      const ctx = context()
      ctx.request = new Request(ctx.request, { method: 'POST', body: JSON.stringify({ attemptId: id }) })
      return (await onRequestPost(ctx as never)).json()
    }
    expect(await claim(attemptId)).toEqual({ claimed: true })
    expect(await claim(crypto.randomUUID())).toEqual({ claimed: false })
    expect(await claim(attemptId)).toEqual({ claimed: true })
    expect(db.prepare('SELECT COUNT(*) AS n FROM LiteWelcomeClaim').get()?.n).toBe(1)
    mirrorDiagram('new', '42', { title: 'Saved between loads' })
    expect(await claim(attemptId)).toEqual({ claimed: true })
    expect(await claim(crypto.randomUUID())).toEqual({ claimed: false })
  })

  it('returns the control assignment but never admits a control user', async () => {
    const control = { ...welcome, arm: 'control' }
    kv.set('welcome:pilot:v1:example', JSON.stringify(control))
    expect(await (await onRequestGet(context() as never)).json()).toEqual({ survey: null, WELCOME_PILOT: control })
    expect(await (await onRequestPost(context() as never)).json()).toEqual({ claimed: false, reason: 'claim_ineligible' })
  })
})
