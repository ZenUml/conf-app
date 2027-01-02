// @vitest-environment node
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { captureViewer, captureWrite } from './analyticsPilot'
import worker from '../../ops/analytics-pilot/basin/worker'

function fixture() {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync('ops/analytics-pilot/basin/init.sql', 'utf8'))
  const env = {
    PILOT_HMAC_KEY: 'fake',
    PILOT_DB: {
      prepare(sql: string) {
        const statement = db.prepare(sql)
        return {
          bind(...values: any[]) {
            const args = sql.includes('?1')
              ? [Object.fromEntries(values.map((v, i) => ['?' + (i + 1), v]))]
              : values
            return {
              run: () => ({ meta: statement.run(...args) }),
              all: () => ({ results: statement.all(...args) }),
            }
          },
        }
      },
    } as any,
    OPENPANEL_PILOT_URL: 'https://example.invalid/receive',
    OPENPANEL_PILOT_TOKEN: 'fake',
    BASIN: { send: vi.fn(async (_events: object[]) => {}) },
  }
  const activate = () => db.exec('UPDATE control SET start_ms=' + (Date.now() - 1000) + ',basin=1,openpanel=1')
  const rows = () => db.prepare('SELECT * FROM events ORDER BY rowid').all() as any[]
  const view = {
    name: 'diagram_visible',
    visibleMs: 1000,
    nonce: crypto.randomUUID(),
    id: '32456789',
    version: 3,
    at: Date.now(),
    format: 'mermaid',
  }
  return { db, env, activate, rows, view }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('excludes synthetic-only mode, expired windows, anonymous viewers and fake client writes', async () => {
  const { db, env, activate, rows, view } = fixture()
  db.exec('UPDATE control SET basin=1')
  await captureViewer(env, 'site', 'author', view)
  activate()
  await captureViewer(env, 'site', undefined, view)
  await captureViewer(env, 'site', 'author', { ...view, name: 'diagram_created' })
  await captureWrite(env, 'site', 'author', 'create_diagram', { result: 'conflict', contentId: view.id })
  db.exec('UPDATE control SET start_ms=start_ms-1209600000')
  await captureViewer(env, 'site', 'author', view)
  expect(rows()).toHaveLength(0)
})

it('joins the same author and diagram only within a site, strips content, counts retries and preserves unknown versions', async () => {
  const { env, activate, rows, view } = fixture()
  activate()
  for (const site of ['site-one', 'site-one', 'site-two'])
    await captureViewer(env, site, 'author', { ...view, dsl: 'PRIVATE' })
  await captureWrite(env, 'site-one', 'author', 'create_diagram', {
    result: 'added',
    contentId: view.id,
    version: 3,
    dsl: 'PRIVATE',
  })
  await captureWrite(env, 'site-one', 'author', 'update_diagram', { result: 'updated', contentId: view.id })
  expect(rows()[0].duplicates).toBe(1)
  expect(JSON.stringify(rows())).not.toMatch(/PRIVATE|site-one|author|32456789/)
  const [a, b, c, d] = rows().map((r) => JSON.parse(r.payload))
  for (const key of ['tenant_key', 'user_key', 'diagram_key']) {
    expect(a[key]).toEqual(c[key])
    expect(a[key]).not.toEqual(b[key])
  }
  expect(c.diagram_version).toBe('3')
  expect(d.diagram_version).toBe('')
})

it('retries one failed HTTP destination with identical body and bearer without replaying Basin', async () => {
  vi.useFakeTimers()
  const { env, activate, rows, view } = fixture()
  activate()
  const post = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', post)
  await captureViewer(env, 'site', 'author', view)
  await worker.scheduled(null, env)
  expect(rows()[0].basin).toBeGreaterThan(0)
  expect(rows()[0].openpanel).toBeNull()
  vi.advanceTimersByTime(121000)
  await worker.scheduled(null, env)
  expect(post).toHaveBeenCalledTimes(2)
  expect(post.mock.calls[0][1].redirect).toBe('manual')
  expect(post.mock.calls[0][1].headers.Authorization).toBe('Bearer fake')
  expect(post.mock.calls[0][1].body).toBe(post.mock.calls[1][1].body)
  expect(JSON.parse(post.mock.calls[1][1].body)).toEqual(env.BASIN.send.mock.calls[0][0][0])
  expect(env.BASIN.send).toHaveBeenCalledTimes(1)
  expect(rows()[0].openpanel).toBeGreaterThan(0)
})
