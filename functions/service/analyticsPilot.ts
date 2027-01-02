import type { D1Database } from '@cloudflare/workers-types'

export interface PilotEnv {
  PILOT_DB?: D1Database
  PILOT_HMAC_KEY?: string
}

type Signal = {
  name: string
  id: string
  version?: unknown
  format?: unknown
  nonce: string
  at: number
  visibleMs?: number
}
const formats = new Set(['sequence', 'mermaid', 'plantuml', 'graph', 'markdown', 'openapi', 'asyncapi'])
const duration = 14 * 86400000

export async function enqueue(env: PilotEnv, site: string, user: string, signal: Signal) {
  if (!env.PILOT_DB || !env.PILOT_HMAC_KEY || !site || !user) return false
  const now = Date.now()
  const { name, id, version, format, nonce, at, visibleMs } = signal
  if (
    typeof id !== 'string' ||
    !/^\d{1,30}$/.test(id) ||
    typeof nonce !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(nonce) ||
    !Number.isSafeInteger(at) ||
    Math.abs(now - at) > 300000
  )
    return false
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(env.PILOT_HMAC_KEY),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  async function pseudonym(...parts: string[]) {
    const data = encoder.encode(JSON.stringify(['v1', site, ...parts]))
    const digest = await crypto.subtle.sign('HMAC', key, data)
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  }
  const [tenant_key, user_key, diagram_key, event_id] = await Promise.all([
    pseudonym('tenant'),
    pseudonym('user', user),
    pseudonym('diagram', id),
    pseudonym('event', user, nonce),
  ])
  const payload = {
    event_id,
    event_name: name,
    occurred_at: new Date(at).toISOString(),
    tenant_key,
    user_key,
    diagram_key,
    diagram_version:
      typeof version === 'number' && Number.isSafeInteger(version) && version > 0 ? String(version) : '',
    diagram_format: typeof format === 'string' && formats.has(format) ? format : '',
    surface: name === 'diagram_created' || name === 'diagram_updated' ? 'agent_link' : 'viewer',
    interaction: name === 'diagram_interacted' ? 'click' : '',
    visible_ms:
      name === 'diagram_visible' &&
      typeof visibleMs === 'number' &&
      Number.isSafeInteger(visibleMs) &&
      visibleMs >= 1000 &&
      visibleMs <= 86400000
        ? visibleMs
        : 0,
    schema_version: 1,
  }
  if (name === 'diagram_visible' && !payload.visible_ms) return false
  const result = await env.PILOT_DB.prepare(
    `
    INSERT INTO events(id,payload,received,basin,openpanel)
    SELECT ?1,?2,?3,CASE WHEN basin=0 THEN -1 END,CASE WHEN openpanel=0 THEN -1 END
    FROM control WHERE (basin=1 OR openpanel=1) AND ?3>=start_ms AND ?3<start_ms+?4
      AND ?5>=start_ms AND ?5<start_ms+?4
    ON CONFLICT(id) DO UPDATE SET duplicates=duplicates+1`,
  )
    .bind(event_id, JSON.stringify(payload), now, duration, at)
    .run()
  return result.meta.changes > 0
}

export async function captureWrite(
  env: PilotEnv,
  site: string | undefined,
  user: string,
  tool: string,
  value: unknown,
  format?: string,
) {
  const write = value as { result?: string; contentId?: string; version?: number } | null
  if (!site || !write?.contentId) return
  const created = tool === 'create_diagram' && write.result === 'added'
  if (!created && !(tool === 'update_diagram' && write.result === 'updated')) return
  await enqueue(env, site, user, {
    name: created ? 'diagram_created' : 'diagram_updated',
    id: write.contentId,
    version: write.version,
    format,
    nonce: crypto.randomUUID(),
    at: Date.now(),
  })
}

export async function captureViewer(env: PilotEnv, site: string, user: unknown, signal: unknown) {
  if (typeof user !== 'string' || !signal || typeof signal !== 'object') return false
  const input = signal as Signal
  if (!['diagram_rendered', 'diagram_visible', 'diagram_interacted'].includes(input.name)) return false
  return enqueue(env, site, user, input)
}
