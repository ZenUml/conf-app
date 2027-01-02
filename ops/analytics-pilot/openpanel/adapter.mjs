import {createHash, timingSafeEqual} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'

const fields = 'event_id event_name occurred_at tenant_key user_key diagram_key diagram_version diagram_format surface interaction visible_ms schema_version'.split(' ')
const hash = value => createHash('sha256').update(value).digest()
const key = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const zero = '0'.repeat(64)
const names = ['diagram_created','diagram_updated','diagram_rendered','diagram_visible','diagram_interacted']

export function valid(e) {
  if (!e || Object.keys(e).length !== fields.length || !fields.slice(0,10).every(k => typeof e[k] === 'string')) return false
  const index = names.indexOf(e.event_name)
  return e.schema_version === 1 && index >= 0 &&
    [e.tenant_key,e.user_key,e.diagram_key].every(key) &&
    (key(e.event_id) || (e.tenant_key === zero && /^[a-f0-9-]{36}$/.test(e.event_id))) &&
    Number.isFinite(Date.parse(e.occurred_at)) && new Date(e.occurred_at).toISOString() === e.occurred_at &&
    /^(?:[1-9][0-9]{0,15})?$/.test(e.diagram_version) &&
    ['','sequence','mermaid','plantuml','graph','markdown','openapi','asyncapi'].includes(e.diagram_format) &&
    e.surface === (index < 2 ? 'agent_link' : 'viewer') &&
    e.interaction === (index === 4 ? 'click' : '') &&
    Number.isSafeInteger(e.visible_ms) && (index === 3 ? e.visible_ms >= 1000 && e.visible_ms <= 86400000 : e.visible_ms === 0)
}

export function adapter({file,token,track,confirmed,windowStart}) {
  if (!token || token.length < 32) throw Error('Missing dedicated token')
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, digest TEXT, first_ms INTEGER,
      ack_ms INTEGER, retries INTEGER DEFAULT 0);`)
  const get = db.prepare('SELECT * FROM receipts WHERE id=?')
  const pending = new Set()
  async function accept(e) {
    if (!valid(e)) return 400
    const start = windowStart()
    const time = Date.parse(e.occurred_at)
    if (start === 'off') return 503
    if (start === 'synthetic' ? ![e.tenant_key,e.user_key,e.diagram_key].every(x => x===zero)
      : !Number.isSafeInteger(start) || e.tenant_key === zero || time < start || time >= start+1209600000 ||
        Date.now()<start || Date.now()>=start+1209600000) return 403
    const id = e.event_id
    const digest = hash(JSON.stringify(e,fields)).toString('hex')
    const old = get.get(id)
    if (old && old.digest !== digest) return 409
    if (old) db.prepare('UPDATE receipts SET retries=retries+1 WHERE id=?').run(id)
    if (old?.ack_ms) return 204
    if (pending.has(id)) return 503
    pending.add(id)
    try {
      // A timeout can mean OpenPanel accepted the request. Never blindly replay it.
      if (old) {
        if (!await confirmed(id)) return 503
      } else {
        db.prepare('INSERT INTO receipts(id,digest,first_ms) VALUES(?,?,?)').run(id,digest,Date.now())
        const result = await track({type:'track',payload:{name:e.event_name,profileId:e.user_key,
          properties:{...e,receiver_ms:String(Date.now()),__deviceId:e.user_key,__timestamp:e.occurred_at}}})
        await result.body?.cancel()
        if (!result.ok) {
          if ([400,401,403,429].includes(result.status)) db.prepare('DELETE FROM receipts WHERE id=?').run(id)
          return 503
        }
      }
      db.prepare('UPDATE receipts SET ack_ms=? WHERE id=?').run(Date.now(),id)
      return 204
    } finally { pending.delete(id) }
  }
  const handler = async (req,res) => {
    const finish = code => { res.writeHead(code); res.end() }
    if (req.method !== 'POST' || req.url !== '/v1/events') return finish(404)
    if (!timingSafeEqual(hash(req.headers.authorization || ''),hash('Bearer '+token))) return finish(401)
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') return finish(415)
    try {
      let size=0
      const body=[]
      for await (const chunk of req) {
        if ((size+=chunk.length)>4096) return finish(413)
        body.push(chunk)
      }
      let event
      try { event=JSON.parse(Buffer.concat(body).toString()) } catch { return finish(400) }
      finish(await accept(event))
    } catch { finish(503) }
  }
  return {handler,close:()=>db.close()}
}

if (import.meta.main) {
  const {TOKEN,CLIENT_ID,CLIENT_SECRET,PROJECT_ID} = process.env
  const service=adapter({
    file:'/data/ledger.db',token:TOKEN,
    windowStart() {
      const value=readFileSync('/data/window','utf8').trim()
      return /^\d{13}$/.test(value) ? Number(value) : value
    },
    track: body => fetch('http://op-api:3000/track',{method:'POST',redirect:'error',
      headers:{'content-type':'application/json','openpanel-client-id':CLIENT_ID,'openpanel-client-secret':CLIENT_SECRET},
      body:JSON.stringify(body),signal:AbortSignal.timeout(3500)}),
    async confirmed(id) {
      const query="SELECT count() FROM openpanel.events WHERE project_id={p:String} AND properties['event_id']={id:String}"
      const params=new URLSearchParams({query,param_p:PROJECT_ID,param_id:id,readonly:'1'})
      const result=await fetch('http://op-ch:8123/?'+params,{signal:AbortSignal.timeout(3000)})
      return result.ok && Number(await result.text())>0
    }
  })
  createServer({requestTimeout:5000},service.handler).listen(8080)
}
