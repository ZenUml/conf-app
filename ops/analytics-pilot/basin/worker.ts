import type { D1Database } from '@cloudflare/workers-types'

type Sink = 'basin' | 'openpanel'
interface Env {
  PILOT_DB: D1Database
  BASIN: { send(events: object[]): Promise<void> }
  OPENPANEL_PILOT_URL?: string
  OPENPANEL_PILOT_TOKEN?: string
}
type Row = { id: string; payload: string }

export async function deliver(env: Env, sink: Sink, rows: Row[]) {
  if (sink === 'basin') return env.BASIN.send(rows.map((row) => JSON.parse(row.payload)))
  if (!env.OPENPANEL_PILOT_TOKEN || !env.OPENPANEL_PILOT_URL?.startsWith('https://'))
    throw new Error('Missing endpoint')
  const result = await fetch(env.OPENPANEL_PILOT_URL, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.OPENPANEL_PILOT_TOKEN },
    body: rows[0].payload,
  })
  await result.body?.cancel()
  if (!result.ok) throw new Error('Rejected')
}

async function drain(env: Env, sink: Sink) {
  const db = env.PILOT_DB
  // Atomic lease. A crash after acceptance may deliver twice with the same event_id.
  const now = Date.now()
  const { results } = await db
    .prepare(
      `
    UPDATE events SET ${sink}_next=?1+min(3600000,120000 << min(${sink}_attempts,5)),
      ${sink}_attempts=${sink}_attempts+1
    WHERE id IN (SELECT id FROM events WHERE ${sink} IS NULL AND ${sink}_next<=?1
      AND EXISTS (SELECT 1 FROM control WHERE ${sink}=1 AND
        ((start_ms IS NULL AND events.id LIKE 'synthetic-%') OR
         (received>=start_ms AND ?1>=start_ms AND ?1<start_ms+1209600000)))
      ORDER BY ${sink}_next,received LIMIT 300)
    RETURNING id,payload`,
    )
    .bind(now)
    .all<Row>()
  if (!results.length) return
  const accepted: string[] = []
  async function attempt(rows: Row[]) {
    try {
      await deliver(env, sink, rows)
      accepted.push(...rows.map((row) => row.id))
    } catch {
      /* lease expires for this destination only */
    }
  }
  if (sink === 'basin') await attempt(results)
  else {
    const queue = [...results]
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        while (queue.length && Date.now() - now < 45000) await attempt([queue.pop()!])
      }),
    )
  }
  await db
    .prepare(`UPDATE events SET ${sink}=? WHERE id IN (SELECT value FROM json_each(?))`)
    .bind(Date.now(), JSON.stringify(accepted))
    .run()
  console.log({ sink, claimed: results.length, accepted: accepted.length, elapsedMs: Date.now() - now })
}

export default {
  async scheduled(_controller: unknown, env: Env) {
    await Promise.all([drain(env, 'basin'), drain(env, 'openpanel')])
  },
}
